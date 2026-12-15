import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { HttpError } from '@/server/http';
import { listAccounts } from '@/server/services/money';
import { settlementStatement } from '@/server/services/settlements';
import { todayKL } from '@/server/time';
import { eq } from 'drizzle-orm';
import { users } from '@/server/db/schema';
import { money } from '@/components/fmt';
import { PrintButton } from '@/components/PrintButton';
import { PayOutstanding, StatusButtons } from '@/components/SettlementActions';

export const dynamic = 'force-dynamic';

export default async function StatementPage({ searchParams }: { searchParams: Promise<{ type?: string; partyId?: string; period?: string }> }) {
  const user = await requirePageUser(['boss', 'finance']);
  const sp = await searchParams;
  const db = getDb();
  const s = await settlementStatement(db, user, { type: sp.type ?? '', partyId: Number(sp.partyId), period: sp.period ?? '' }).catch((e) => {
    if (e instanceof HttpError || (e as Error).name === 'ZodError') notFound();
    throw e;
  });
  const isBoss = user.role === 'boss';
  const accounts = isBoss ? (await listAccounts(db)).filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency })) : [];
  const agreedBy = s.stored?.agreedBy ? (await db.select({ name: users.name, role: users.role }).from(users).where(eq(users.id, s.stored.agreedBy)).limit(1))[0] : undefined;
  const overall = s.totals.find((t) => t.status === 'open') ? 'open' : s.totals.find((t) => t.status === 'agreed') ? 'agreed' : s.totals[0]?.status ?? 'open';
  return (
    <>
      <p className="noprint"><Link href={`/settlements?type=${s.type}`}>← 结算 Settlements</Link> · <PrintButton /></p>
      <div className="card">
        <h1>{s.type === 'agent' ? '代理分成结算单 Agent share statement' : '供应商结算单 Supplier statement'}</h1>
        <p><b>{s.party.name}</b> · {s.period}{s.stored?.agreedAt && agreedBy && <span className="badge green" style={{ marginLeft: 8 }}>{agreedBy.role === 'agent' ? '代理本人已确认 Agreed by the agent' : `已对账 Agreed by ${agreedBy.name}`} · {s.stored.agreedAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })}</span>}</p>
        <div className="grid">
          {s.totals.map((t) => (
            <div className="stat" key={t.currency}>
              <div className="label">{t.currency} 应付 Owed {money(t.currency, t.owed)} · 已付 Paid {money(t.currency, t.paid)}</div>
              <div className="value warn">未付 {money(t.currency, t.outstanding)}</div>
              <div className="label">{t.status === 'settled_outside' ? '系统外已结清 Settled outside the app' : t.status === 'paid' ? '已付清 Paid' : t.status === 'agreed' ? '已对账 Agreed' : '未结 Open'}</div>
              {isBoss && Number(t.outstanding) > 0 && <PayOutstanding type={s.type} partyId={s.party.id} period={s.period} currency={t.currency} amount={t.outstanding} accounts={accounts} today={todayKL()} />}
            </div>
          ))}
        </div>
        {isBoss && <p><StatusButtons type={s.type} partyId={s.party.id} period={s.period} status={overall} /></p>}
      </div>
      <h2>订单 Orders ({s.orders.length})</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>订单</th><th>日期</th><th>客户</th><th>产品</th><th className="num">订单总额</th><th className="num">{s.type === 'agent' ? '分成 Share' : '成本 Cost'}</th></tr></thead>
        <tbody>{s.orders.map((o) => (
          <tr key={o.id}><td className="nowrap"><Link href={`/orders/${o.id}`}>{o.order_no}</Link></td><td className="nowrap">{o.order_date}</td><td>{o.customer}</td><td>{o.product ?? '—'}</td><td className="num">{money(o.currency, o.total)}</td><td className="num">{money(o.currency, o.amount)}</td></tr>
        ))}</tbody>
      </table></div>
      <h2>已付 Payments made</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>日期</th><th className="num">金额</th><th>参考</th><th>备注</th></tr></thead>
        <tbody>
          {s.payouts.map((p) => <tr key={p.id}><td>{p.paid_on}</td><td className="num">{money(p.currency, p.amount)}</td><td>{p.reference ?? ''}</td><td>{p.note ?? ''}</td></tr>)}
          {s.payouts.length === 0 && <tr><td colSpan={4} className="muted">还没有付款 None yet</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}
