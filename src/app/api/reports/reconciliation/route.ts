import { api } from '@/server/auth/api';
import { csvResponse } from '@/server/csv';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { REASON_LABELS, type Reconciliation } from '@/server/import/reconcile';
import { latestImportRun } from '@/server/services/reports';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => {
  const run = await latestImportRun(getDb(), user);
  if (!run?.reconciliation) return json({ run: null });
  const recon = run.reconciliation as Reconciliation;
  const format = new URL(req.url).searchParams.get('format');
  if (format === 'csv') {
    return csvResponse('reconciliation.csv', ['source', 'month', 'currency', 'cases', 'cancelled', 'sheet_sell', 'app_sell', 'app_total', 'sheet_cost', 'app_cost', 'sheet_profit', 'app_profit', 'profit_diff', 'app_received', 'app_owed'], recon.lines.map((l) => [l.source, l.month, l.currency, l.cases, l.cancelled, l.sheetSell, l.appSell, l.appTotal, l.sheetCost, l.appCost, l.sheetProfit, l.appProfit, l.profitDiff, l.appReceived, l.appOwed]));
  }
  if (format === 'differences') {
    return csvResponse('reconciliation_differences.csv', ['source', 'sheet', 'row', 'import_key', 'currency', 'sheet_profit', 'app_profit', 'diff', 'reasons'], recon.diffs.map((x) => [x.source, x.sheet, x.row, x.importKey, x.currency, x.sheetProfit, x.appProfit, x.diff, x.reasons.map((r) => REASON_LABELS[r] ?? r).join(' | ')]));
  }
  return json({ run: { id: run.id, startedAt: run.startedAt, finishedAt: run.finishedAt, stats: run.stats }, lines: recon.lines, totals: recon.totals, reasonCounts: recon.reasonCounts, reasonLabels: REASON_LABELS, countCheck: recon.countCheck });
});
