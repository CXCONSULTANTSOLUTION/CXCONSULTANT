import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { profitAndLoss, type PnlLine } from '@/server/services/pnl';
import { todayKL } from '@/server/time';
import { money, num } from '@/components/fmt';

export const dynamic = 'force-dynamic';

const ROWS: [keyof PnlLine, string, string?][] = [
  ['orders', '单数 Orders'],
  ['revenue', '收入 Revenue (售价 + 额外)'],
  ['cost', '− 成本 Cost of sales'],
  ['agentShare', '− 代理分成 Agent share'],
  ['grossProfit', '= 毛利 Gross profit', 'b'],
  ['expenses', '− 开销 Expenses'],
  ['bonus', '− 奖金 Bonus paid'],
  ['netProfit', '= 净利 Net profit', 'b'],
  ['ownerDrawings', '老板提取 Owner drawings (not an expense)', 'muted'],
  ['margin', '毛利率 Gross margin %'],
];

export default async function PnlPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await requirePageUser(['boss', 'finance']);
  const sp = await searchParams;
  const year = todayKL().slice(0, 4);
  const from = sp.from || `${year}-01`;
  const to = sp.to || todayKL().slice(0, 7);
  const p = await profitAndLoss(getDb(), user, { from, to });
  const cell = (c: 'RM' | 'RMB', k: keyof PnlLine, v: PnlLine) => (k === 'orders' ? v.orders : k === 'margin' ? (v.margin ? `${v.margin}%` : '—') : num(v[k] as string));
  return (
    <>
      <h1>损益表 Profit and loss</h1>
      <p className="muted">RM 和 RMB 分开，不换算。收入和成本按开单月份，开销按付款日期。RM and RMB are kept apart, never converted. Sales by order month; expenses by date paid.</p>
      <form className="inline">
        <label>从 From<input type="month" name="from" defaultValue={from} /></label>
        <label>到 To<input type="month" name="to" defaultValue={to} /></label>
        <button className="secondary">查看 Show</button>
        <a className="btn secondary" href={`/api/exports/pnl?from=${from}-01&to=${to}-31`}>导出 Excel</a>
      </form>
      <div className="grid">
        {(['RM', 'RMB'] as const).map((c) => (
          <div className="card stat" key={c}>
            <div className="label">{c} · {from} → {to} · {p.total[c].orders} 单</div>
            <div className="value">毛利 {money(c, p.total[c].grossProfit)}</div>
            <div className={`value ${Number(p.total[c].netProfit) < 0 ? 'out' : 'in'}`}>净利 {money(c, p.total[c].netProfit)}</div>
            <div className="label">收入 {money(c, p.total[c].revenue)} · 开销 {money(c, p.total[c].expenses)} · 毛利率 {p.total[c].margin ?? '—'}%</div>
          </div>
        ))}
      </div>

      {(['RM', 'RMB'] as const).map((c) => (
        <div key={c}>
          <h2>{c} 每月 By month</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>{c}</th>{p.months.map((m) => <th key={m.month} className="num">{m.month}</th>)}<th className="num">合计 Total</th></tr></thead>
            <tbody>{ROWS.map(([k, label, cls]) => (
              <tr key={k} className={cls === 'muted' ? 'muted' : ''}>
                <td className="nowrap">{cls === 'b' ? <b>{label}</b> : label}</td>
                {p.months.map((m) => <td key={m.month} className={`num ${(k === 'netProfit' || k === 'grossProfit') && Number(m[c][k]) < 0 ? 'out' : ''}`}>{cls === 'b' ? <b>{cell(c, k, m[c])}</b> : cell(c, k, m[c])}</td>)}
                <td className="num"><b>{cell(c, k, p.total[c])}</b></td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      ))}

      <h2>开销明细 Expenses by category</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>类别 Category</th><th className="num">RM</th><th className="num">RMB</th></tr></thead>
        <tbody>
          {p.expenses.map((e) => <tr key={e.category}><td>{e.category}</td><td className="num">{num(e.RM)}</td><td className="num">{num(e.RMB)}</td></tr>)}
          {p.expenses.length === 0 && <tr><td colSpan={3} className="muted">还没有记录开销。在「资金流水」记录支出。No expenses recorded yet — record them on the Money page.</td></tr>}
        </tbody>
      </table></div>

      <h2>员工业绩与奖金池 Staff results and bonus pool ({p.bonusPercent}% of gross profit, per currency)</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>跟进 Staff</th><th className="num">RM 单数</th><th className="num">RM 收入</th><th className="num">RM 毛利</th><th className="num">RM 奖金池</th><th className="num">RMB 单数</th><th className="num">RMB 收入</th><th className="num">RMB 毛利</th><th className="num">RMB 奖金池</th></tr></thead>
        <tbody>{p.byStaff.map((s) => (
          <tr key={s.staff}>
            <td>{s.staff}</td>
            <td className="num">{s.RM.orders}</td><td className="num">{num(s.RM.revenue)}</td><td className="num">{num(s.RM.grossProfit)}</td><td className="num"><b>{num(s.RM.bonusPool)}</b></td>
            <td className="num">{s.RMB.orders}</td><td className="num">{num(s.RMB.revenue)}</td><td className="num">{num(s.RMB.grossProfit)}</td><td className="num"><b>{num(s.RMB.bonusPool)}</b></td>
          </tr>
        ))}</tbody>
      </table></div>

      <h2>产品毛利 Gross profit by product (top 30)</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>产品 Product</th><th>币种</th><th className="num">单数</th><th className="num">收入 Revenue</th><th className="num">毛利 Gross profit</th></tr></thead>
        <tbody>{p.byProduct.slice(0, 30).map((r) => (
          <tr key={`${r.product}-${r.currency}`}><td>{r.product}</td><td>{r.currency}</td><td className="num">{r.orders}</td><td className="num">{num(r.revenue)}</td><td className={`num ${Number(r.grossProfit) < 0 ? 'out' : ''}`}>{num(r.grossProfit)}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
