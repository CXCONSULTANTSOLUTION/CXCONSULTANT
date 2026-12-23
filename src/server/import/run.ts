/**
 * Full import: knowledge base + CX_2026.xlsx (Feb–Jun) + the current system's export(s) (Jul onwards).
 * Writes data/name_map.csv, data/reconciliation.csv, data/reconciliation_differences.csv and records an import run.
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DB } from '../db/client';
import { importRuns, products } from '../db/schema';
import { parseCsv } from '../services/reminderHubImport';
import { countImported, loadAll, type LoadStats } from './loader';
import { NameMap, toCsv } from './namemap';
import { nameKey, nullsToEmpty } from './normalize';
import { readHtmlTable, readXlsx } from './readers';
import { REASON_LABELS, reconcile, type Reconciliation } from './reconcile';
import { parseCx2026, parseExport, parseKnowledgeBase, parseProjectTab, type SourceOrder } from './sources';

export interface ImportOptions {
  dataDir: string;
  cxFile?: string;
  kbFile?: string;
  exportFiles?: string[];
  csvExportFiles?: string[];
  runBy?: string;
  importAnyway?: ReadonlySet<string>;
  log?: (msg: string) => void;
}

export function findInputs(dataDir: string) {
  const files = existsSync(dataDir) ? readdirSync(dataDir) : [];
  const pick = (re: RegExp) => files.filter((f) => re.test(f)).map((f) => path.join(dataDir, f));
  return {
    cxFile: pick(/^CX_2026\.xlsx$/i)[0],
    kbFile: pick(/知识库.*\.xlsx$/)[0],
    exportFiles: pick(/^客户数据.*\.xls$/).sort(),
    // the same table exported from the current system's Supabase (Table Editor → Export as CSV)
    csvExportFiles: pick(/^customers.*\.csv$/i).sort(),
  };
}

export async function runImport(db: DB, opts: ImportOptions): Promise<{ stats: LoadStats; recon: Reconciliation; nameMapAdded: number; warnings: string[] }> {
  const log = opts.log ?? (() => {});
  const found = findInputs(opts.dataDir);
  const cxFile = opts.cxFile ?? found.cxFile;
  const kbFile = opts.kbFile ?? found.kbFile;
  const exportFiles = opts.exportFiles ?? found.exportFiles;
  const csvExportFiles = opts.csvExportFiles ?? found.csvExportFiles;
  const warnings: string[] = [];

  const sourceOrders: SourceOrder[] = [];
  let project: ReturnType<typeof parseProjectTab> = [];
  if (cxFile) {
    log(`reading ${path.basename(cxFile)}`);
    const sheets = await readXlsx(cxFile);
    const { orders, headerReport } = parseCx2026(sheets);
    for (const [tab, missing] of Object.entries(headerReport)) {
      const important = missing.filter((m) => ['customer', 'product', 'date', 'sell', 'currency', 'cost'].includes(m));
      if (important.length) warnings.push(`${tab}: missing columns ${important.join(', ')}`);
    }
    sourceOrders.push(...orders);
    project = parseProjectTab(sheets.get('项目'));
    log(`  ${orders.length} orders, ${project.length} price-list rows`);
  } else warnings.push('CX_2026.xlsx not found');

  // later exports win when the same NO appears in several files
  const byKey = new Map<string, SourceOrder>();
  for (const f of exportFiles) {
    log(`reading ${path.basename(f)}`);
    const { orders, missingHeaders } = parseExport(await readHtmlTable(f), path.basename(f));
    if (missingHeaders.length) warnings.push(`${path.basename(f)}: missing columns ${missingHeaders.join(', ')}`);
    for (const o of orders) byKey.set(o.importKey, o);
    log(`  ${orders.length} orders`);
  }
  // Supabase CSV last: it is the newest copy of the same rows
  for (const f of csvExportFiles) {
    log(`reading ${path.basename(f)}`);
    const { orders, missingHeaders } = parseExport(nullsToEmpty(parseCsv(await readFile(f, 'utf8'))), path.basename(f));
    if (missingHeaders.length) warnings.push(`${path.basename(f)}: missing columns ${missingHeaders.join(', ')}`);
    for (const o of orders) byKey.set(o.importKey, o);
    log(`  ${orders.length} orders`);
  }
  sourceOrders.push(...byKey.values());

  let kb: ReturnType<typeof parseKnowledgeBase> = { products: [], details: [], prices: [], qa: [], rules: [], sheets: [] };
  if (kbFile) {
    log(`reading ${path.basename(kbFile)}`);
    kb = parseKnowledgeBase(await readXlsx(kbFile));
    log(`  ${kb.products.length} products, ${kb.qa.length} Q&A, ${kb.rules.length} AI rules`);
  } else warnings.push('knowledge base file not found');

  // spellings: products already in the app, then the knowledge base list (which wins)
  const existingProducts = await db.select({ name: products.name }).from(products);
  const canonical = new Map(existingProducts.map((p) => [nameKey(p.name), p.name]));
  for (const p of kb.products) canonical.set(nameKey(p.name), p.name);
  const mapPath = path.join(opts.dataDir, 'name_map.csv');
  const nameMap = await NameMap.load(mapPath);
  const [run] = await db.insert(importRuns).values({ kind: 'full', runBy: opts.runBy ?? 'cli' }).returning({ id: importRuns.id });
  const runTag = `import-run-${run!.id}`;

  log('loading into the database');
  const { stats } = await loadAll(db, { orders: sourceOrders, kb01: kb.products, project, details: kb.details, prices: kb.prices, qa: kb.qa, rules: kb.rules, sheets: kb.sheets }, nameMap, canonical, runTag, opts.importAnyway);
  if (stats.orders.possibleDuplicates.length) warnings.push(`${stats.orders.possibleDuplicates.length} 张单可能已经在系统里，没有导入 orders look like ones already in the app and were left out: NO ${stats.orders.possibleDuplicates.slice(0, 20).map((x) => x.no).join(', ')}`);
  if (stats.payments.toCheck.length) warnings.push(`${stats.payments.toCheck.length} 张单的已收款和系统不一样，请核对 orders where money received differs, please check (file ≠ app): ${stats.payments.toCheck.slice(0, 20).join(' · ')}`);
  await nameMap.save(mapPath);

  const recon = reconcile(sourceOrders, await countImported(db));
  await writeFile(
    path.join(opts.dataDir, 'reconciliation.csv'),
    toCsv(
      ['source', 'month', 'currency', 'cases', 'cancelled', 'sheet_sell', 'app_sell', 'app_total_incl_extra', 'sheet_cost', 'app_cost', 'sheet_profit', 'app_profit', 'profit_diff', 'app_received', 'app_owed'],
      recon.lines.map((l) => [l.source, l.month, l.currency, l.cases, l.cancelled, l.sheetSell, l.appSell, l.appTotal, l.sheetCost, l.appCost, l.sheetProfit, l.appProfit, l.profitDiff, l.appReceived, l.appOwed]),
    ),
  );
  await writeFile(
    path.join(opts.dataDir, 'reconciliation_differences.csv'),
    toCsv(
      ['source', 'sheet', 'row', 'import_key', 'currency', 'sheet_profit', 'app_profit', 'diff', 'reasons'],
      recon.diffs.map((x) => [x.source, x.sheet, x.row, x.importKey, x.currency, x.sheetProfit, x.appProfit, x.diff, x.reasons.map((r) => REASON_LABELS[r] ?? r).join(' | ')]),
    ),
  );
  const { eq } = await import('drizzle-orm');
  await db
    .update(importRuns)
    .set({
      finishedAt: new Date(),
      stats: { ...stats, warnings, nameMapAdded: nameMap.added } as unknown as object,
      reconciliation: { lines: recon.lines, totals: recon.totals, reasonCounts: recon.reasonCounts, countCheck: recon.countCheck, diffs: recon.diffs } as unknown as object,
    })
    .where(eq(importRuns.id, run!.id));
  return { stats, recon, nameMapAdded: nameMap.added, warnings };
}
