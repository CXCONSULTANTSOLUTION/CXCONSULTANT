import { requirePageUser } from '@/server/auth/page';
import { EXPORT_KINDS } from '@/server/services/exports';
import { todayKL } from '@/server/time';

export const dynamic = 'force-dynamic';

export default async function ExportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const sp = await searchParams;
  const today = todayKL();
  const from = sp.from || `${today.slice(0, 7)}-01`;
  const to = sp.to || today;
  const kinds = (Object.entries(EXPORT_KINDS) as [string, string][]).filter(([k]) => user.role !== 'staff' || k === 'orders');
  const qs = `from=${from}&to=${to}`;
  return (
    <>
      <h1>导出 Export</h1>
      {user.role === 'staff' && <p className="muted">员工只能导出自己的订单（不含成本和利润）。Staff can export their own orders only, without cost or profit.</p>}
      <form className="inline">
        <label>从 From<input type="date" name="from" defaultValue={from} /></label>
        <label>到 To<input type="date" name="to" defaultValue={to} /></label>
        <button className="secondary">设定日期 Set dates</button>
      </form>
      <div className="tablewrap"><table>
        <thead><tr><th>内容 What</th><th>Excel</th><th>CSV</th></tr></thead>
        <tbody>{kinds.map(([k, label]) => (
          <tr key={k}><td>{label}</td><td><a href={`/api/exports/${k}?${qs}`}>下载 .xlsx</a></td><td><a href={`/api/exports/${k}?${qs}&format=csv`}>下载 .csv</a></td></tr>
        ))}</tbody>
      </table></div>
      <p className="muted">每次导出都会记在审计日志里。Every export is recorded in the audit log.</p>
    </>
  );
}
