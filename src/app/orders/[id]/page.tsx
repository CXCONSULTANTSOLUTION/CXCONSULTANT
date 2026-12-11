import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { HttpError } from '@/server/http';
import { getOrder } from '@/server/services/orders';
import { listPaymentsForOrder } from '@/server/services/payments';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = getDb();
  const o = await getOrder(db, user, id).catch((e) => { if (e instanceof HttpError && e.status === 404) notFound(); throw e; });
  const v = orderView(o, user.role);
  const pays = await listPaymentsForOrder(db, id);
  const seesCost = 'profit' in v;
  return (
    <>
      <h1>{o.orderNo} · {o.customerName}{o.passportLast4 ? <span className="muted"> (护照尾号 …{o.passportLast4})</span> : null}</h1>
      <div className="grid">
        <div className="card">
          <div>产品 Product: <b>{o.productName ?? '—'}</b></div>
          <div>跟进 Staff: {o.staffName ?? '—'} · 代理 Agent: {o.agentName ?? '—'}</div>
          <div>阶段 Stage: {v.stageLabel}</div>
          <div>开单 Opened: {o.orderDate} · 跟进日 Follow-up: {o.followUpDate ?? '—'} · 尾款到期 Balance due: {o.balanceDueDate ?? '—'}</div>
          {o.notes && <div className="muted">{o.notes}</div>}
        </div>
        <div className="card stat">
          <div className="label">售价 Price {money(o.currency, o.sellPrice)} + 额外 Extra {money(o.currency, o.extraFee)}</div>
          <div className="value">总额 {money(o.currency, o.total)}</div>
          <div>已收 Received {money(o.currency, o.received)} · <b className={Number(o.balance) > 0 ? 'warn' : 'ok'}>还欠 Owed {money(o.currency, o.balance)}</b></div>
          {seesCost && <div className="muted">成本 Cost {money(o.currency, o.cost)} · 分成 Share {money(o.currency, o.profitShare)} · 利润 <b className={Number(o.profit) < 0 ? 'out' : ''}>{money(o.currency, o.profit)}</b></div>}
        </div>
      </div>
      <h2>收款记录 Payments</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>收据 Receipt</th><th>日期 Date</th><th>类型 Kind</th><th>方式 Method</th><th className="num">金额 Amount</th><th /></tr></thead>
        <tbody>
          {pays.map((p) => (
            <tr key={p.id}><td>{p.receiptNo}</td><td>{p.paidOn}</td><td>{p.kind}</td><td>{p.method ?? ''}</td><td className="num">{money(o.currency, p.amount)}</td><td>{p.reversedByPaymentId ? <span className="badge grey">已冲销 Reversed</span> : ''}</td></tr>
          ))}
          {pays.length === 0 && <tr><td colSpan={6} className="muted">还没有收款 No payments yet</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}
