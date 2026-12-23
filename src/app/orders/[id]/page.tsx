import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { HttpError } from '@/server/http';
import { getOrder } from '@/server/services/orders';
import { listPaymentsForOrder } from '@/server/services/payments';
import { money } from '@/components/fmt';
import { CustomerDocsForm, EditOrderForm, FulfilmentForm, PaymentForm, ReverseButton } from '@/components/OrderActions';
import { customers } from '@/server/db/schema';
import { eq } from 'drizzle-orm';
import { EscalateForm } from '@/components/EscalationActions';
import { DocumentChecklist } from '@/components/DocumentChecklist';
import { listDocuments } from '@/server/services/documents';
import { listAccounts } from '@/server/services/money';
import { todayKL } from '@/server/time';
import Link from 'next/link';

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
  const isBoss = user.role === 'boss';
  const canEdit = user.role === 'boss' || user.role === 'staff';
  const accounts = (await listAccounts(db)).filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency }));
  const formOrder = { id: o.id, currency: o.currency, sellPrice: o.sellPrice, extraFee: o.extraFee, stage: o.stage, followUpDate: o.followUpDate, balanceDueDate: o.balanceDueDate, submitBy: o.submitBy, applicationNo: o.applicationNo, notes: o.notes, balance: o.balance, cancelled: o.cancelled, ...(isBoss ? { cost: o.cost, profitShare: o.profitShare } : {}) };
  const [docs] = await db.select({ nationality: customers.nationality, age: customers.age, ageNotedOn: customers.ageNotedOn, location: customers.location, passExpiry: customers.passExpiry, passportExpiry: customers.passportExpiry, currentPass: customers.currentPass }).from(customers).where(eq(customers.id, o.customerId)).limit(1);
  const docList = await listDocuments(db, user, o.id);
  const submitText = o.submitBy ? new Date(Date.parse(o.submitBy) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : null;
  const klDay = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 10) : null);
  const deliveredText = klDay(o.deliveredAt);
  const paymentConfirmedText = klDay(o.paymentConfirmedAt);
  return (
    <>
      <h1>{o.orderNo} · {o.customerName}{o.passportLast4 ? <span className="muted"> (护照尾号 …{o.passportLast4})</span> : null}</h1>
      <div className="grid">
        <div className="card">
          <div>产品 Product: <b>{o.productName ?? '—'}</b></div>
          <div>跟进 Staff: {o.staffName ?? '—'} · 代理 Agent: {o.agentName ?? '—'}</div>
          <div>阶段 Stage: {v.stageLabel}</div>
          <div>开单 Opened: {o.orderDate} · 跟进日 Follow-up: {o.followUpDate ?? '—'} · 尾款到期 Balance due: {o.balanceDueDate ?? '—'}</div>
          <div>递交时间 Submit by: <b>{submitText ?? '—'}</b> · 签证到期 Visa: {docs?.passExpiry ?? '—'} · 护照到期 Passport: {docs?.passportExpiry ?? '—'}</div>
          <div>申请号 Application no.: <b>{o.applicationNo ?? '—'}</b> · 国籍: {docs?.nationality ?? '—'} · 年龄 Age: {docs?.age ?? '—'}{docs?.ageNotedOn ? <span className="muted"> ({docs.ageNotedOn} 记录)</span> : null} · 所在地 Location: {docs?.location ?? '—'}</div>
          <div>交付 Delivery: {deliveredText ? <b className="ok">已交付 Delivered {deliveredText}</b> : o.expectedDeliveryDate ? <>预计 Expected {o.expectedDeliveryDate}</> : '—'} · 收款确认 Payment: {paymentConfirmedText ? <b className="ok">已确认 Confirmed {paymentConfirmedText}</b> : '—'}{o.paymentRef ? <span className="muted"> · 水单 Slip {o.paymentRef}</span> : null}</div>
          {o.notes && <div className="muted">{o.notes}</div>}
        </div>
        <div className="card stat">
          <div className="label">售价 Price {money(o.currency, o.sellPrice)} + 额外 Extra {money(o.currency, o.extraFee)}</div>
          <div className="value">总额 {money(o.currency, o.total)}</div>
          <div>已收 Received {money(o.currency, o.received)} · <b className={Number(o.balance) > 0 ? 'warn' : 'ok'}>还欠 Owed {money(o.currency, o.balance)}</b></div>
          {seesCost && <div className="muted">成本 Cost {money(o.currency, o.cost)} · 分成 Share {money(o.currency, o.profitShare)} · 利润 <b className={Number(o.profit) < 0 ? 'out' : ''}>{money(o.currency, o.profit)}</b></div>}
        </div>
      </div>
      {canEdit && <p><Link className="btn" href={`/assistant?order=${o.id}`}>💬 AI 帮我回这个客户 AI reply for this customer</Link></p>}
      {canEdit && <><h2>更新订单 Update order</h2><div className="card"><EditOrderForm order={formOrder} isBoss={isBoss} /></div></>}
      <h2>资料清单 Documents</h2>
      <div className="card"><DocumentChecklist orderId={o.id} initial={docList} canEdit={canEdit} stage={o.stage} warnMissing={o.source === 'app'} /></div>
      {canEdit && <><h2>客户资料和证件 Customer details and documents</h2><div className="card"><CustomerDocsForm customerId={o.customerId} nationality={docs?.nationality ?? null} age={docs?.age ?? null} location={docs?.location ?? null} passExpiry={docs?.passExpiry ?? null} passportExpiry={docs?.passportExpiry ?? null} currentPass={docs?.currentPass ?? null} /></div></>}
      {canEdit && <><h2>收款 Record a payment</h2><div className="card"><PaymentForm order={formOrder} accounts={accounts} isBoss={isBoss} today={todayKL()} /></div></>}
      {canEdit && <><h2>交付与收款确认 Delivery &amp; payment confirmation</h2><div className="card"><FulfilmentForm order={{ id: o.id, expectedDeliveryDate: o.expectedDeliveryDate, deliveredAt: o.deliveredAt, paymentConfirmedAt: o.paymentConfirmedAt, paymentRef: o.paymentRef, cancelled: o.cancelled }} /></div></>}
      {canEdit && <><h2>上报老板 Ask the Boss</h2><div className="card"><EscalateForm orderId={o.id} currency={o.currency} /></div></>}
      <h2>收款记录 Payments</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>收据 Receipt</th><th>日期 Date</th><th>类型 Kind</th><th>方式 Method</th><th className="num">金额 Amount</th><th /></tr></thead>
        <tbody>
          {pays.map((p) => (
            <tr key={p.id}><td><Link href={`/receipts/${p.id}`}>{p.receiptNo}</Link></td><td>{p.paidOn}</td><td>{p.kind}</td><td>{p.method ?? ''}</td><td className="num">{money(o.currency, p.amount)}</td><td>{p.reversedByPaymentId ? <span className="badge grey">已冲销 Reversed</span> : p.kind !== 'reversal' && isBoss ? <ReverseButton paymentId={p.id} /> : ''}</td></tr>
          ))}
          {pays.length === 0 && <tr><td colSpan={6} className="muted">还没有收款 No payments yet</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}
