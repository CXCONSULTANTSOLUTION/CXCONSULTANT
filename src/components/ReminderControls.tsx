'use client';
import { useState } from 'react';
import { send } from './client';

type Opt = { id: number; name: string };

export function ReminderButtons({ id }: { id: number }) {
  const act = async (body: object) => { await send(`/api/reminders/${id}`, body, 'PATCH').catch((e: Error) => alert(e.message)); location.reload(); };
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      <button className="secondary" style={{ padding: '2px 8px' }} onClick={() => act({ done: true })}>完成 Done</button>{' '}
      <button className="secondary" style={{ padding: '2px 8px' }} onClick={() => act({ snoozeDays: 3 })}>延后 3 天</button>
    </span>
  );
}

export function NewReminderForm({ canMoney, suppliers, agents, today }: { canMoney: boolean; suppliers: Opt[]; agents: Opt[]; today: string }) {
  const [kind, setKind] = useState('custom');
  const [err, setErr] = useState('');
  const num = (v: FormDataEntryValue | null) => (v ? Number(v) : null);
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault(); const f = new FormData(e.currentTarget);
      try {
        await send('/api/reminders', { kind, dueOn: f.get('dueOn'), note: f.get('note'), supplierId: num(f.get('supplierId')), agentId: num(f.get('agentId')), currency: f.get('amount') ? f.get('currency') : null, amount: f.get('amount') || null });
        location.reload();
      } catch (x) { setErr((x as Error).message); }
    }}>
      <label>类型 Kind<select value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="custom">一般 General</option>
        {canMoney && <option value="supplier_payment">付供应商 Pay supplier</option>}
        {canMoney && <option value="agent_payout">付代理分成 Pay agent share</option>}
      </select></label>
      {kind === 'supplier_payment' && <label>供应商<select name="supplierId" required><option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      {kind === 'agent_payout' && <label>代理<select name="agentId" required><option value="">—</option>{agents.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      <label>日期 Due<input name="dueOn" type="date" defaultValue={today} required /></label>
      {kind !== 'custom' && <><label>币种<select name="currency"><option>RM</option><option>RMB</option></select></label><label>金额 Amount<input name="amount" inputMode="decimal" size={9} /></label></>}
      <label style={{ flex: 1, minWidth: 220 }}>内容 What<input name="note" required /></label>
      <button className="secondary">添加提醒 Add reminder</button>
      {err && <span className="error">{err}</span>}
    </form>
  );
}
