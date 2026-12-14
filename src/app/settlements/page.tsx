import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { settlementSummary } from '@/server/services/settlements';
import { todayKL } from '@/server/time';
import { money, num } from '@/components/fmt';
import { CloseBefore } from '@/components/SettlementActions';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, [string, string]> = {
  open: ['未结 Open', 'badge'],
  agreed: ['已对账 Agreed', 'badge'],
  paid: ['已付 Paid', 'badge green'],
  settled_outside: ['系统外已结 Settled outside', 'badge grey'],
};

export default async function SettlementsPage({ searchParams }: { searchParams: Promise<{ type?: string; period?: string; all?: string }> }) {
  const user = await requirePageUser(['boss', 'finance']);
  const sp = await searchParams;
  const type = sp.type === 'supplier' ? 'supplier' : 'agent';
  const s = await settlementSummary(getDb(), user, { type, period: sp.period || undefined, onlyOutstanding: sp.all !== '1' });
  const thisMonth = todayKL().slice(0, 7);
  const q = (o: Record<string, string>) => `/settlements?${new URLSearchParams({ type, ...(sp.period ? { period: sp.period } : {}), ...(sp.all ? { all: sp.all } : {}), ...o })}`;
  return (
    <>
      <h1>结算 Settlements · {type === 'agent' ? '代理分成 Agent shares' : '供应商成本 Supplier costs'}</h1>
      <p>
        <Link href="/settlements?type=agent">代理 Agents</Link> · <Link href="/settlements?type=supplier">供应商 Suppliers</Link> ·{' '}
        {sp.all === '1' ? <Link href={q({ all: '' })}>只看未付 Outstanding only</Link> : <Link href={q({ all: '1' })}>看全部（含已付）Show all</Link>} ·{' '}
        <a href={`/api/exports/settlements_${type}`}>导出 Excel</a>
      </p>
      <form className="inline">
        <input type="hidden" name="type" value={type} />
        <label>月份 Month<input type="month" name="period" defaultValue={sp.period} /></label>
        {sp.all === '1' && <input type="hidden" name="all" value="1" />}
        <button className="secondary">查看 Show</button>
      </form>
      <div className="grid">
        {(['RM', 'RMB'] as const).map((c) => <div className="card stat" key={c}><div className="label">{c} 未付 Outstanding</div><div className="value warn">{money(c, s.outstanding[c])}</div></div>)}
      </div>
      {user.role === 'boss' && (
        <div className="card">
          <p className="muted">旧数据里没有付代理/供应商的记录，所以以前的月份都显示未付。如果那些已经在系统外付清，可以一次标记。The old sheets have no record of paying agents or suppliers, so past months show as owed. If those were already paid outside the app, close them in one step:</p>
          <CloseBefore type={type} defaultMonth={thisMonth} />
        </div>
      )}
      <div className="tablewrap"><table>
        <thead><tr><th>月份 Month</th><th>{type === 'agent' ? '代理 Agent' : '供应商 Supplier'}</th><th>币种</th><th className="num">单数</th><th className="num">应付 Owed</th><th className="num">已付 Paid</th><th className="num">未付 Outstanding</th><th>状态 Status</th></tr></thead>
        <tbody>
          {s.lines.slice(0, 500).map((l) => (
            <tr key={`${l.period}-${l.partyId}-${l.currency}`}>
              <td className="nowrap">{l.period}</td>
              <td><Link href={`/settlements/statement?type=${type}&partyId=${l.partyId}&period=${l.period}`}>{l.name}</Link></td>
              <td>{l.currency}</td><td className="num">{l.orders}</td>
              <td className="num">{num(l.owed)}</td><td className="num">{num(l.paid)}</td>
              <td className={`num ${Number(l.outstanding) > 0 ? 'warn' : ''}`}><b>{num(l.outstanding)}</b></td>
              <td><span className={STATUS[l.status]![1]}>{STATUS[l.status]![0]}</span></td>
            </tr>
          ))}
          {s.lines.length === 0 && <tr><td colSpan={8} className="muted">没有未付的 Nothing outstanding</td></tr>}
        </tbody>
      </table></div>
      {s.lines.length > 500 && <p className="muted">只显示前 500 行，请选月份或导出 Excel。Showing the first 500 — pick a month or export.</p>}
    </>
  );
}
