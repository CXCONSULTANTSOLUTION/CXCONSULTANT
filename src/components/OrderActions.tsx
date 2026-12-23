'use client';
import { useState } from 'react';
import { send } from './client';
import { STAGE_OPTIONS } from './stageOptions';

type Account = { id: number; name: string; currency: 'RM' | 'RMB' };
type O = { id: number; currency: 'RM' | 'RMB'; sellPrice: string; extraFee: string; stage: number; followUpDate: string | null; balanceDueDate: string | null; submitBy?: string | null; applicationNo?: string | null; notes: string | null; balance: string; cancelled: boolean; cost?: string; profitShare?: string };

function useMsg() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<string>, reload = true) => {
    try { setMsg({ ok: true, text: await fn() }); if (reload) setTimeout(() => location.reload(), 700); } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
  };
  return { msg, run, view: msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span> };
}

export function PaymentForm({ order, accounts, isBoss, today }: { order: O; accounts: Account[]; isBoss: boolean; today: string }) {
  const [kind, setKind] = useState('balance');
  const [full, setFull] = useState(true);
  const m = useMsg();
  if (order.cancelled && !isBoss) return null;
  return (
    <form className="inline" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); m.run(async () => {
      const amount = kind === 'balance' && full ? undefined : f.get('amount');
      const r = await send<{ receiptNo: string; id: number }>(`/api/orders/${order.id}/payments`, { kind, amount, accountId: f.get('accountId') ? Number(f.get('accountId')) : null, method: f.get('method') || null, reference: f.get('reference') || null, paidOn: f.get('paidOn') || undefined });
      window.open(`/receipts/${r.id}`, '_blank');
      return `已记录，收据 Recorded, receipt ${r.receiptNo}`;
    }); }}>
      <label>类型 Kind<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="balance">尾款 Balance</option><option value="deposit">押金 Deposit</option>{isBoss && <option value="refund">退款 Refund</option>}</select></label>
      {kind === 'balance' && <label>全部尾款 Full balance<select value={full ? '1' : '0'} onChange={(e) => setFull(e.target.value === '1')}><option value="1">是 {order.currency} {Number(order.balance).toLocaleString()}</option><option value="0">部分 Part</option></select></label>}
      {!(kind === 'balance' && full) && <label>金额 {order.currency}<input name="amount" inputMode="decimal" size={10} required /></label>}
      <label>账户 Account<select name="accountId"><option value="">—</option>{accounts.filter((a) => a.currency === order.currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>方式 Method<input name="method" list="methods" size={10} /><datalist id="methods"><option value="银行转账" /><option value="支付宝" /><option value="微信" /><option value="现金" /></datalist></label>
      <label>参考号 Reference<input name="reference" size={12} /></label>
      <label>日期 Date<input name="paidOn" type="date" defaultValue={today} /></label>
      <button>记录收款 Record payment</button>
      {m.view}
    </form>
  );
}

export function EditOrderForm({ order, isBoss }: { order: O; isBoss: boolean }) {
  const m = useMsg();
  return (
    <form className="inline" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); m.run(async () => {
      const body: Record<string, unknown> = { stage: Number(f.get('stage')), followUpDate: f.get('followUpDate') || null, balanceDueDate: f.get('balanceDueDate') || null, submitBy: f.get('submitBy') || null, applicationNo: f.get('applicationNo') || null, notes: f.get('notes') || null, sellPrice: f.get('sellPrice'), extraFee: f.get('extraFee') };
      if (isBoss) Object.assign(body, { cost: f.get('cost'), profitShare: f.get('profitShare'), cancelled: f.get('cancelled') === '1' });
      await send(`/api/orders/${order.id}`, body, 'PATCH');
      return '已保存 Saved';
    }); }}>
      <label>阶段 Stage<select name="stage" defaultValue={order.stage}>{STAGE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>跟进日 Follow-up<input name="followUpDate" type="date" defaultValue={order.followUpDate ?? ''} /></label>
      <label>尾款到期 Balance due<input name="balanceDueDate" type="date" defaultValue={order.balanceDueDate ?? ''} /></label>
      <label>递交时间 Submit by<input name="submitBy" type="datetime-local" defaultValue={order.submitBy ? new Date(Date.parse(order.submitBy) + 8 * 3600_000).toISOString().slice(0, 16) : ''} /></label>
      <label>申请号 Application no.<input name="applicationNo" maxLength={60} size={14} defaultValue={order.applicationNo ?? ''} /></label>
      <label>售价 Price<input name="sellPrice" defaultValue={Number(order.sellPrice)} size={8} /></label>
      <label>额外 Extra<input name="extraFee" defaultValue={Number(order.extraFee)} size={7} /></label>
      {isBoss && <label>成本 Cost<input name="cost" defaultValue={Number(order.cost ?? 0)} size={8} /></label>}
      {isBoss && <label>分成 Share<input name="profitShare" defaultValue={Number(order.profitShare ?? 0)} size={7} /></label>}
      {isBoss && <label>状态<select name="cancelled" defaultValue={order.cancelled ? '1' : '0'}><option value="0">有效 Active</option><option value="1">取消 Cancelled</option></select></label>}
      <label style={{ flex: 1, minWidth: 200 }}>备注 Notes<input name="notes" defaultValue={order.notes ?? ''} /></label>
      <button className="secondary">保存 Save</button>
      {m.view}
    </form>
  );
}

/** 交付与收款确认 Delivery & final-payment confirmation, with a bank-slip reference. */
export function FulfilmentForm({ order }: { order: { id: number; expectedDeliveryDate: string | null; deliveredAt: string | null; paymentConfirmedAt: string | null; paymentRef: string | null; cancelled: boolean } }) {
  const m = useMsg();
  const patch = (body: Record<string, unknown>) => send(`/api/orders/${order.id}/fulfilment`, body, 'PATCH');
  const day = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 10);
  const fields = (ev: { currentTarget: HTMLButtonElement }) => {
    const f = new FormData(ev.currentTarget.form!);
    return { expectedDeliveryDate: f.get('expectedDeliveryDate') || null, paymentRef: f.get('paymentRef') || null };
  };
  if (order.cancelled) return <span className="muted">订单已取消 Order cancelled</span>;
  return (
    <form className="inline" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); m.run(async () => {
      await patch({ expectedDeliveryDate: f.get('expectedDeliveryDate') || null, paymentRef: f.get('paymentRef') || null });
      return '已保存 Saved';
    }); }}>
      <label>预计交付 Expected delivery<input name="expectedDeliveryDate" type="date" defaultValue={order.expectedDeliveryDate ?? ''} /></label>
      <label>银行水单号 Bank slip ref<input name="paymentRef" defaultValue={order.paymentRef ?? ''} size={16} /></label>
      <button className="secondary">保存 Save</button>
      {order.deliveredAt
        ? <span className="ok">✓ 已交付 Delivered {day(order.deliveredAt)} <button type="button" className="secondary" style={{ padding: '2px 8px' }} onClick={() => m.run(async () => { await patch({ delivered: false }); return '已撤销 Undone'; })}>撤销 Undo</button></span>
        : <button type="button" onClick={(ev) => m.run(async () => { await patch({ ...fields(ev), delivered: true }); return '已标记交付 Marked delivered'; })}>标记已交付 Mark delivered</button>}
      {order.paymentConfirmedAt
        ? <span className="ok">✓ 收款已确认 Payment confirmed {day(order.paymentConfirmedAt)} <button type="button" className="secondary" style={{ padding: '2px 8px' }} onClick={() => m.run(async () => { await patch({ paymentConfirmed: false }); return '已撤销 Undone'; })}>撤销 Undo</button></span>
        : <button type="button" onClick={(ev) => m.run(async () => { await patch({ ...fields(ev), paymentConfirmed: true }); return '收款已确认 Confirmed'; })}>确认收款 Confirm payment</button>}
      {m.view}
    </form>
  );
}

export function ReverseButton({ paymentId }: { paymentId: number }) {
  const m = useMsg();
  return (
    <>
      <button className="secondary" style={{ padding: '2px 8px' }} onClick={() => {
        const reason = prompt('冲销原因 Reason for reversing this payment:');
        if (reason) m.run(async () => { const r = await send<{ receiptNo: string }>(`/api/payments/${paymentId}/reverse`, { reason }); return `已冲销 Reversed (${r.receiptNo})`; });
      }}>冲销 Reverse</button>
      {m.view}
    </>
  );
}

/** Boss: an old-sheet order the customer already paid — record the balance in one click. */
export function ConfirmPaidButton({ orderId, label }: { orderId: number; label: string }) {
  const m = useMsg();
  return (
    <>
      <button className="secondary" style={{ padding: '2px 8px' }} onClick={() => {
        if (confirm(`确认这单已付清？ Confirm ${label} was paid in full? A balance payment will be recorded.`))
          m.run(async () => { const r = await send<{ receiptNo: string }>(`/api/orders/${orderId}/payments`, { kind: 'balance', method: '旧表确认 Confirmed from old sheet' }); return r.receiptNo; });
      }}>确认已付 Mark paid</button>
      {m.view}
    </>
  );
}

/** The customer's visa and passport expiry dates (they drive the 3-month and 6-month reminders). */
export function CustomerDocsForm({ customerId, nationality, age, location: place, passExpiry, passportExpiry, currentPass }: { customerId: number; nationality: string | null; age: number | null; location: string | null; passExpiry: string | null; passportExpiry: string | null; currentPass: string | null }) {
  const m = useMsg();
  return (
    <form className="inline" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); m.run(async () => {
      await send(`/api/customers/${customerId}`, { nationality: f.get('nationality') || null, age: f.get('age') ? Number(f.get('age')) : null, location: f.get('location') || null, currentPass: f.get('currentPass') || null, passExpiry: f.get('passExpiry') || null, passportExpiry: f.get('passportExpiry') || null }, 'PATCH');
      return '已保存 Saved';
    }); }}>
      <label>国籍 Nationality<input name="nationality" defaultValue={nationality ?? ''} size={10} /></label>
      <label>年龄 Age<input name="age" type="number" min={0} max={120} defaultValue={age ?? ''} style={{ width: 80 }} /></label>
      <label>所在地 Location now<input name="location" defaultValue={place ?? ''} size={14} /></label>
      <label>现在的签证 Current visa/pass<input name="currentPass" defaultValue={currentPass ?? ''} size={14} /></label>
      <label>签证到期 Visa expiry<input name="passExpiry" type="date" defaultValue={passExpiry ?? ''} /></label>
      <label>护照有效期 Passport expiry<input name="passportExpiry" type="date" defaultValue={passportExpiry ?? ''} /></label>
      <button className="secondary">保存 Save</button>
      {m.view}
    </form>
  );
}
