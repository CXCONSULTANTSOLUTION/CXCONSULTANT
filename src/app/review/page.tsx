import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { REASON_LABELS, type Reconciliation } from '@/server/import/reconcile';
import { latestImportRun, reviewCounts } from '@/server/services/reports';
import { num } from '@/components/fmt';

export const dynamic = 'force-dynamic';

export default async function ReviewPage() {
  const user = await requirePageUser(['boss', 'finance']);
  const db = getDb();
  const [counts, run] = await Promise.all([reviewCounts(db, user), latestImportRun(db, user)]);
  const recon = run?.reconciliation as Reconciliation | null | undefined;
  return (
    <>
      <h1>导入核对 Import review</h1>
      {user.role === 'boss' && <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Link className="btn" href="/import/excel">导入 Excel Import spreadsheets →</Link><Link className="btn secondary" href="/import/supabase">从小叮当系统导入 Import from Supabase →</Link><Link className="btn secondary" href="/import/reminder-hub">从 Reminder Hub 导入 Import from Reminder Hub →</Link></p>}
      {run ? <p className="muted">最近导入 Last import #{run.id}: {run.finishedAt?.toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' }) ?? '进行中 running'}</p> : <p>还没有导入 No import yet.</p>}
      <h2>要核对的订单 Orders to check</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>清单 List</th><th className="num">RM</th><th className="num">RMB</th><th className="num">合计</th><th>CSV</th></tr></thead>
        <tbody>{counts.map((r) => (
          <tr key={r.key}>
            <td><Link href={r.key === 'negative_profit' ? '/orders?negativeProfit=1' : `/review/${r.key}`}>{r.label}</Link></td>
            <td className="num">{r.byCurrency.RM ?? 0}</td><td className="num">{r.byCurrency.RMB ?? 0}</td><td className="num">{r.total}</td>
            <td><a href={`/api/reports/review/${r.key}?format=csv`}>下载 Download</a></td>
          </tr>
        ))}</tbody>
      </table></div>
      {recon && (
        <>
          <h2>对账 Reconciliation: 表格利润 vs 系统利润 sheet profit vs app profit</h2>
          <p><a href="/api/reports/reconciliation?format=csv">下载对账 CSV</a> · <a href="/api/reports/reconciliation?format=differences">下载差异明细 Differences CSV</a></p>
          <div className="tablewrap"><table>
            <thead><tr><th>来源 Source</th><th>月份 Month</th><th>币种</th><th className="num">单数 Cases</th><th className="num">表格利润 Sheet profit</th><th className="num">系统利润 App profit</th><th className="num">差额 Diff</th><th className="num">已收 Received</th><th className="num">还欠 Owed</th></tr></thead>
            <tbody>{recon.lines.map((l) => (
              <tr key={`${l.source}-${l.month}-${l.currency}`}>
                <td>{l.source}</td><td>{l.month}</td><td>{l.currency}</td><td className="num">{l.cases}</td>
                <td className="num">{num(l.sheetProfit)}</td><td className="num">{num(l.appProfit)}</td><td className="num">{num(l.profitDiff)}</td>
                <td className="num">{num(l.appReceived)}</td><td className="num">{num(l.appOwed)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <h2>差额原因 Why the numbers differ</h2>
          <ul>{Object.entries(recon.reasonCounts).map(([k, n]) => <li key={k}>{REASON_LABELS[k as keyof typeof REASON_LABELS] ?? k}: {String(n)}</li>)}</ul>
        </>
      )}
    </>
  );
}
