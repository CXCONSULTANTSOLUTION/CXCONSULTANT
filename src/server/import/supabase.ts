/**
 * 导入小叮当系统 (Supabase) — the team's current system (xdd-crm), exported from Supabase's
 * Table Editor as CSV. Preview first, then import. Nothing is ever created twice:
 *  - customers.csv: each row is an order; customer_no = the NO already imported from the
 *    客户数据 export, so existing orders are updated (unless the Boss edited them in the app) and
 *    only new numbers are added. Deleted rows are skipped. Only passport last 4 is kept.
 *  - projects.csv: price list → products (cost as reference cost; a negative cost means RMB).
 *  - finance.csv: paid expenses → money out (expense), unpaid ones → reminders. Rows that look
 *    like agent shares or supplier payments are NOT imported (they are already counted in order
 *    profit); they are listed for the Boss to record in Settlements if needed.
 *  - claims.csv: staff reimbursements → money out (expense, category 报销 Claims).
 * Each finance/claims row is tagged with reference "sb:<table>:<id>" so re-importing adds nothing.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq, inArray, like } from 'drizzle-orm';
import type { DB, DbOrTx } from '../db/client';
import { customers, orders, payouts, products, reminders } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { forbidden, HttpError } from '../http';
import { parseCsv } from '../services/reminderHubImport';
import { writeAudit } from '../services/audit';
import { nameKey, nullsToEmpty, parseDate } from './normalize';
import { parseExport } from './sources';
import { runImport } from './run';
import { findPossibleDuplicates, type PossibleDuplicate } from './duplicates';
import { defaultMapping } from './namemap';
import { todayKL } from '../time';

type Table = 'customers' | 'projects' | 'finance' | 'claims';
export interface SbFile { name: string; text: string }

function tableOf(name: string): Table | null {
  const n = path.basename(name).toLowerCase();
  for (const t of ['customers', 'projects', 'finance', 'claims'] as const) if (n.startsWith(t) && n.endsWith('.csv')) return t;
  return null;
}

/** CSV → objects keyed by the header row (Supabase exports use the column names). */
export function csvObjects(text: string): Record<string, string>[] {
  const rows = nullsToEmpty(parseCsv(text));
  const head = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** A CSV cell by column name ('' when the column is missing). */
const v = (r: Record<string, string>, k: string): string => r[k] ?? '';
const money = (x: string) => {
  const n = Number(String(x).replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
// agent shares and supplier costs are already inside order profit: never import them as expenses
const PROFIT_SIDE = /分成|代理|佣金|agent|commission|供应商|本钱|成本|supplier|cost of/i;
const PAID = /^(已付款|已付|已支付|paid|已完成)$/i;

interface Plan {
  customers?: { rows: number; deleted: number; updates: number; news: number; nameMismatch: number; sampleMismatch: string[]; missingColumns: string[]; possibleDuplicates: PossibleDuplicate[] };
  projects?: { rows: number; deleted: number; matched: number; news: number; rmb: number };
  finance?: { rows: number; deleted: number; expenses: number; unpaid: number; skippedProfitSide: number; skippedOther: number; already: number; byCategory: Record<string, number>; skippedList: string[] };
  claims?: { rows: number; deleted: number; claims: number; already: number; skipped: number };
}

async function refsExisting(db: DbOrTx, table: 'finance' | 'claims') {
  const rows = await db.select({ r: payouts.reference }).from(payouts).where(like(payouts.reference, `sb:${table}:%`));
  const rem = await db.select({ r: reminders.note }).from(reminders).where(like(reminders.note, `%[sb:${table}:%`));
  return new Set([...rows.map((x) => x.r!), ...rem.map((x) => /\[(sb:[a-z]+:[^\]]+)\]/.exec(x.r ?? '')?.[1] ?? '')]);
}

export async function importSupabase(db: DB, user: SessionUser, files: SbFile[], apply: boolean, requestId?: string, importAnyway: ReadonlySet<string> = new Set()) {
  if (user.role !== 'boss') throw forbidden();
  if (!files.length) throw new HttpError(400, '请选择文件 Choose the files');
  const byTable = new Map<Table, SbFile>();
  for (const f of files) {
    const t = tableOf(f.name);
    if (!t) throw new HttpError(400, `不认识这个文件：${f.name}。只能是 customers.csv、projects.csv、finance.csv、claims.csv`);
    if (f.text.length > 30_000_000) throw new HttpError(413, `${f.name} 太大 too large`);
    byTable.set(t, f);
  }
  const plan: Plan = {};
  const warnings: string[] = [];
  const today = todayKL();

  // one spelling per service: the same rules as for the orders, so a price-list row never makes a second product
  const canonicalProducts = async () => new Map((await db.select({ name: products.name }).from(products)).map((p) => [nameKey(p.name), p.name]));

  /* ---------- customers (orders) ---------- */
  const cf = byTable.get('customers');
  let customersResult: { created?: number; updated?: number; linkedCustomers?: number; paymentsAdded?: number; seconds?: number } = {};
  if (cf) {
    const rows = nullsToEmpty(parseCsv(cf.text));
    const head = (rows[0] ?? []).map((h) => h.trim());
    if (!head.includes('customer_no') || !head.includes('name')) throw new HttpError(400, 'customers.csv 缺少 customer_no 或 name 栏 Missing columns');
    const delIdx = head.indexOf('deleted_at');
    const deleted = delIdx >= 0 ? rows.slice(1).filter((r) => (r[delIdx] ?? '').trim()).length : 0;
    const { orders: parsed, missingHeaders } = parseExport(rows, path.basename(cf.name));
    const keys = parsed.map((o) => o.importKey);
    const existing = keys.length
      ? await db.select({ import_key: orders.importKey, name: customers.name }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(inArray(orders.importKey, keys))
      : [];
    const existingMap = new Map(existing.map((e) => [e.import_key!, e.name]));
    // the same NO must be the same customer; otherwise NO ≠ customer_no and importing would be wrong
    const mismatches = parsed.filter((o) => existingMap.has(o.importKey) && nameKey(existingMap.get(o.importKey)!) !== nameKey(o.customerName));
    const canonical = await canonicalProducts();
    const possibleDuplicates = await findPossibleDuplicates(db, parsed, (o) => defaultMapping('product', o.productRaw, canonical).mapsTo);
    plan.customers = {
      rows: rows.length - 1,
      deleted,
      updates: parsed.filter((o) => existingMap.has(o.importKey)).length,
      news: parsed.filter((o) => !existingMap.has(o.importKey)).length,
      nameMismatch: mismatches.length,
      sampleMismatch: mismatches.slice(0, 5).map((o) => `NO ${o.importKey.slice(7)}: 系统 ${existingMap.get(o.importKey)} ≠ Supabase ${o.customerName}`),
      missingColumns: missingHeaders,
      possibleDuplicates,
    };
    const matchedCount = plan.customers.updates;
    if (matchedCount > 0 && mismatches.length / matchedCount > 0.05) {
      warnings.push(`customers.csv：${mismatches.length} 个号码对应的客户名字不一样，所以没有导入订单（号码可能不是同一套）。Order numbers don't match the same customers, so orders were not imported.`);
    } else if (apply) {
      const dir = await mkdtemp(path.join(os.tmpdir(), `cx-sb-${randomBytes(4).toString('hex')}-`));
      try {
        const file = path.join(dir, 'customers.csv');
        await writeFile(file, cf.text, { mode: 0o600 });
        const t0 = Date.now();
        const r = await runImport(db, { dataDir: dir, cxFile: undefined, kbFile: undefined, exportFiles: [], csvExportFiles: [file], runBy: `supabase:${user.username}`, importAnyway });
        customersResult = { created: r.stats.orders.created, updated: r.stats.orders.updated, linkedCustomers: r.stats.customers.linked, paymentsAdded: r.stats.payments.addedLater, seconds: Math.round((Date.now() - t0) / 1000) };
        warnings.push(...r.warnings.filter((w) => !/CX_2026\.xlsx not found|knowledge base file not found/.test(w)));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }

  /* ---------- projects → products ---------- */
  const pf = byTable.get('projects');
  if (pf) {
    const rows = csvObjects(pf.text);
    const live = rows.filter((r) => v(r, 'name') && !v(r, 'deleted_at'));
    const all = await db.select({ id: products.id, name: products.name }).from(products);
    const byKey = new Map(all.map((p) => [nameKey(p.name), p]));
    const canonical = await canonicalProducts();
    plan.projects = { rows: rows.length, deleted: rows.length - live.length, matched: 0, news: 0, rmb: 0 };
    for (const r of live) {
      const c = money(v(r, 'cost'));
      const currency = c < 0 ? 'RMB' : 'RM';
      if (c < 0) plan.projects.rmb++;
      const name = defaultMapping('product', v(r, 'name'), canonical).mapsTo || v(r, 'name').trim();
      const hit = byKey.get(nameKey(name));
      if (hit) plan.projects.matched++;
      else plan.projects.news++;
      if (!apply) continue;
      const cost = Number.isFinite(c) && c !== 0 ? Math.abs(c).toFixed(2) : null;
      const off = v(r, 'status') && !/启用|active/i.test(v(r, 'status'));
      if (hit) {
        await db.update(products).set({ referenceCost: cost, ...(cost ? { currency } : {}), updatedAt: new Date(), updatedBy: user.id }).where(eq(products.id, hit.id));
      } else {
        const [p] = await db.insert(products).values({ name, currency, referenceCost: cost, status: off ? 'not_offered' : 'active', notes: '从小叮当系统导入 Imported from the current system', updatedBy: user.id }).onConflictDoNothing().returning({ id: products.id });
        if (p) byKey.set(nameKey(name), { id: p.id, name });
      }
    }
    if (apply) await writeAudit(db, { userId: user.id, entity: 'import', action: 'supabase_projects', after: plan.projects, requestId });
  }

  /* ---------- finance → expenses / reminders ---------- */
  const ff = byTable.get('finance');
  if (ff) {
    const rows = csvObjects(ff.text);
    const live = rows.filter((r) => !v(r, 'deleted_at'));
    const done = await refsExisting(db, 'finance');
    const f = { rows: rows.length, deleted: rows.length - live.length, expenses: 0, unpaid: 0, skippedProfitSide: 0, skippedOther: 0, already: 0, byCategory: {} as Record<string, number>, skippedList: [] as string[] };
    for (const r of live) {
      const ref = `sb:finance:${v(r, 'id')}`;
      const amt = money(v(r, 'amount'));
      const date = parseDate(v(r, 'date')) ?? today;
      const label = `${v(r, 'date')} ${v(r, 'category')} ${v(r, 'description')} ${v(r, 'amount')}`.trim();
      if (done.has(ref)) { f.already++; continue; }
      if (PROFIT_SIDE.test(`${v(r, 'category')} ${v(r, 'description')}`)) { f.skippedProfitSide++; f.skippedList.push(`分成/成本 ${label}`); continue; }
      if (!Number.isFinite(amt) || amt <= 0) { f.skippedOther++; f.skippedList.push(`金额不对 ${label}`); continue; }
      const note = [v(r, 'description'), v(r, 'person') && `经手 ${v(r, 'person')}`, v(r, 'payment') && `支付 ${v(r, 'payment')}`, v(r, 'note')].filter(Boolean).join(' · ');
      if (v(r, 'status') && !PAID.test(v(r, 'status'))) {
        f.unpaid++;
        if (apply) await db.insert(reminders).values({ kind: 'custom', dueOn: date < today ? today : date, currency: 'RM', amount: amt.toFixed(2), note: `待付 ${v(r, 'category')}：${note} [${ref}]`.slice(0, 500), createdBy: user.id });
        continue;
      }
      f.expenses++;
      f.byCategory[v(r, 'category') || '其他'] = (f.byCategory[v(r, 'category') || '其他'] ?? 0) + amt;
      if (apply) await db.insert(payouts).values({ kind: 'expense', currency: 'RM', amount: amt.toFixed(2), paidOn: date, category: v(r, 'category') || '其他 Other', reference: ref, note: note.slice(0, 500) || null, createdBy: user.id });
    }
    f.skippedList = f.skippedList.slice(0, 50);
    plan.finance = f;
    if (apply) await writeAudit(db, { userId: user.id, entity: 'import', action: 'supabase_finance', after: { ...f, skippedList: undefined }, requestId });
  }

  /* ---------- claims → expenses (报销) ---------- */
  const clf = byTable.get('claims');
  if (clf) {
    const rows = csvObjects(clf.text);
    const live = rows.filter((r) => !v(r, 'deleted_at'));
    const done = await refsExisting(db, 'claims');
    const c = { rows: rows.length, deleted: rows.length - live.length, claims: 0, already: 0, skipped: 0 };
    for (const r of live) {
      const ref = `sb:claims:${v(r, 'id')}`;
      const amt = money(v(r, 'amount'));
      if (done.has(ref)) { c.already++; continue; }
      if (!Number.isFinite(amt) || amt <= 0) { c.skipped++; continue; }
      c.claims++;
      if (apply) {
        const note = [v(r, 'person') && `报销人 ${v(r, 'person')}`, v(r, 'category'), v(r, 'description'), v(r, 'note')].filter(Boolean).join(' · ');
        await db.insert(payouts).values({ kind: 'expense', currency: 'RM', amount: amt.toFixed(2), paidOn: parseDate(v(r, 'date')) ?? today, category: '报销 Claims', reference: ref, note: note.slice(0, 500) || null, createdBy: user.id });
      }
    }
    plan.claims = c;
    if (apply) await writeAudit(db, { userId: user.id, entity: 'import', action: 'supabase_claims', after: c, requestId });
  }

  return { apply, plan, customers: customersResult, warnings, files: [...byTable.keys()] };
}

