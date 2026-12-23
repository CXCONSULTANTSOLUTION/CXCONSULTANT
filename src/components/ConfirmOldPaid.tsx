'use client';
import { useState } from 'react';
import { send } from './client';

type Row = { id: number; orderNo: string; orderDate: string; customer: string; product: string; staff: string; currency: 'RM' | 'RMB'; total: string; balance: string };
const fmt = (cur: string, n: number) => `${cur} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Boss: tick the completed old orders that were really paid. Nothing is ticked to start with. */
export function ConfirmOldPaid({ rows }: { rows: Row[] }) {
  const [on, setOn] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const picked = rows.filter((r) => on.has(r.id));
  // RM and RMB are never added together
  const sums = (['RM', 'RMB'] as const).map((c) => ({ c, n: picked.filter((r) => r.currency === c).reduce((s, r) => s + Number(r.balance), 0) })).filter((x) => x.n > 0).map((x) => fmt(x.c, x.n)).join(' + ');
  const toggle = (id: number) => { const s = new Set(on); if (!s.delete(id)) s.add(id); setOn(s); };
  const save = async () => {
    if (!confirm(`确定这 ${picked.length} 张单都已经收齐？会补记 ${sums}。Were these ${picked.length} orders really paid in full?`)) return;
    setBusy(true); setMsg('');
    try {
      await send('/api/payments/confirm-old', { orderIds: picked.map((r) => r.id) });
      location.assign(location.pathname);
    } catch (x) { setMsg((x as Error).message); setBusy(false); }
  };
  return (
    <>
      <div className="card">
        <p style={{ marginTop: 0 }}>先按「全选这一页」，再把<b>还没收齐</b>的取消打勾，然后确认。Select all on this page, untick the ones still owed, then confirm.</p>
        <p className="muted">真正的付款日期不知道，所以用订单日期。记错了可以在订单里冲销。The real payment date is not known, so the order date is used. A mistake can be reversed on the order.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="secondary" disabled={busy} onClick={() => setOn(new Set(on.size === rows.length ? [] : rows.map((r) => r.id)))}>{on.size === rows.length && rows.length > 0 ? '全部取消 Clear' : `全选这一页 Select all (${rows.length})`}</button>
          <button type="button" disabled={busy || !picked.length} onClick={() => void save()}>{busy ? '…' : `确认已收齐 Confirm paid (${picked.length})`}</button>
          {sums && <b>{sums}</b>}
          {msg && <span className="error">{msg}</span>}
        </div>
      </div>
      <div className="tablewrap"><table>
        <thead><tr><th>已收齐 Paid</th><th>订单</th><th>日期</th><th>客户</th><th>产品</th><th>跟进</th><th className="num">总额</th><th className="num">还欠</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td><input type="checkbox" aria-label={`已收齐 Paid ${r.orderNo}`} checked={on.has(r.id)} disabled={busy} onChange={() => toggle(r.id)} /></td>
            <td><a href={`/orders/${r.id}`}>{r.orderNo}</a></td><td>{r.orderDate}</td><td>{r.customer}</td><td>{r.product}</td><td>{r.staff}</td>
            <td className="num">{fmt(r.currency, Number(r.total))}</td><td className="num">{fmt(r.currency, Number(r.balance))}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
