import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listEscalations, STATUS_LABELS } from '@/server/services/escalations';
import { money } from '@/components/fmt';
import { DecideForm, EscalateForm } from '@/components/EscalationActions';

export const dynamic = 'force-dynamic';

export default async function EscalationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requirePageUser(['boss', 'staff']);
  const sp = await searchParams;
  const status = sp.status === 'decided' ? 'decided' : 'open';
  const items = await listEscalations(getDb(), user, { status });
  const isBoss = user.role === 'boss';
  return (
    <>
      <h1>{isBoss ? '待你决定 Decisions' : '我的上报 My questions to the Boss'}</h1>
      <p>
        <Link href="/escalations" className={status === 'open' ? 'badge' : ''}>待决定 Open</Link> ·{' '}
        <Link href="/escalations?status=decided" className={status === 'decided' ? 'badge' : ''}>已决定 Decided</Link>
        {isBoss && status === 'open' && <span className="muted"> · 最老的在上面，红色是超时 Oldest first; red = overdue</span>}
      </p>
      {!isBoss && <div className="card"><EscalateForm orderId={null} /><div className="muted">要上报某个订单（或申请退款），请在订单页面上报。To ask about an order or request a refund, use the order page.</div></div>}
      {items.length === 0 && <div className="card muted">没有 Nothing here.</div>}
      {items.map((e) => (
        <div className="card" key={e.id} id={`e${e.id}`} style={e.overdue ? { borderColor: 'var(--out)', borderWidth: 2 } : undefined}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <b>#{e.id}</b>
            <span className={`badge ${e.kind === 'complaint' || e.kind === 'sensitive' || e.kind === 'refund' ? 'red' : ''}`}>{e.kindLabel}</span>
            {e.overdue && <span className="badge red">超时 Overdue · {e.ageHours}h</span>}
            {e.status !== 'open' && <span className={`badge ${e.status === 'rejected' ? 'red' : 'green'}`}>{STATUS_LABELS[e.status]}</span>}
            {e.orderId ? <Link href={`/orders/${e.orderId}`}>{e.orderNo} · {e.customerName} · {e.productName ?? ''}</Link> : <span className="muted">没有订单 No order</span>}
            {e.sellPrice && <span className="muted">售价 {money(e.currency ?? 'RM', e.sellPrice)}</span>}
            <span className="spacer" style={{ flex: 1 }} />
            <span className="muted">{e.createdByName ?? '系统 System'} · {new Date(e.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })}</span>
          </div>
          <div style={{ marginTop: 6 }}>原因 Reason：{e.reason}</div>
          {e.note && <div className="muted" style={{ whiteSpace: 'pre-wrap' }}>{e.note}</div>}
          {e.amount && <div>金额 Amount：<b>{money(e.currency ?? 'RM', e.amount)}</b></div>}
          {e.ask && e.status === 'open' && <div><b>要决定 Decide：</b>{e.ask}</div>}
          {e.status !== 'open' && (e.decisionText || e.decidedValue) && <div className="ok">老板 Boss：{e.decidedValue ? money(e.currency ?? 'RM', e.decidedValue) + ' ' : ''}{e.decisionText ?? ''}</div>}
          {isBoss && e.status === 'open' && <div style={{ marginTop: 8 }}><DecideForm id={e.id} kind={e.kind} currency={e.currency} /></div>}
        </div>
      ))}
    </>
  );
}
