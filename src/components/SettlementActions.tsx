'use client';
import { useState } from 'react';
import { send } from './client';

type Account = { id: number; name: string; currency: 'RM' | 'RMB' };

export function StatusButtons({ type, partyId, period, status }: { type: string; partyId: number; period: string; status: string }) {
  const [err, setErr] = useState('');
  const act = async (action: string, q: string) => {
    if (!confirm(q)) return;
    try { await send('/api/settlements/status', { type, partyId, period, action }); location.reload(); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <span className="noprint" style={{ display: 'inline-flex', gap: 8 }}>
      {status === 'open' && <button className="secondary" onClick={() => act('agree', '对方已确认这张结算单？ Mark this statement as agreed with them?')}>已对账 Mark agreed</button>}
      {(status === 'open' || status === 'agreed') && <button className="secondary" onClick={() => act('settled_outside', '这个月已在系统外付清（不记录资金流水）？ Already settled outside the app? No money-out record is made.')}>系统外已结清 Settled outside app</button>}
      {status !== 'open' && status !== 'paid' && <button className="secondary" onClick={() => act('reopen', '重新打开？ Re-open this statement?')}>重新打开 Re-open</button>}
      {err && <span className="error">{err}</span>}
    </span>
  );
}

export function PayOutstanding({ type, partyId, period, currency, amount, accounts, today }: { type: 'agent' | 'supplier'; partyId: number; period: string; currency: 'RM' | 'RMB'; amount: string; accounts: Account[]; today: string }) {
  const [msg, setMsg] = useState('');
  return (
    <form className="inline noprint" onSubmit={async (e) => {
      e.preventDefault(); const f = new FormData(e.currentTarget);
      try {
        await send('/api/money/payouts', {
          kind: type === 'agent' ? 'agent_share' : 'supplier', currency, amount: f.get('amount'), period, paidOn: f.get('paidOn'),
          accountId: f.get('accountId') ? Number(f.get('accountId')) : null,
          ...(type === 'agent' ? { agentId: partyId } : { supplierId: partyId }), reference: f.get('reference') || null,
        });
        location.reload();
      } catch (x) { setMsg((x as Error).message); }
    }}>
      <label>付 {currency}<input name="amount" defaultValue={Number(amount)} size={10} inputMode="decimal" /></label>
      <label>付款账户 From account<select name="accountId"><option value="">—</option>{accounts.filter((a) => a.currency === currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>日期<input type="date" name="paidOn" defaultValue={today} /></label>
      <label>参考 Reference<input name="reference" size={10} /></label>
      <button>记录付款 Record payment</button>
      {msg && <span className="error">{msg}</span>}
    </form>
  );
}

export function CloseBefore({ type, defaultMonth }: { type: string; defaultMonth: string }) {
  const [msg, setMsg] = useState('');
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault(); const before = String(new FormData(e.currentTarget).get('before'));
      if (!confirm(`把 ${before} 之前所有未结的月份标记为「系统外已结清」？ Mark every open month before ${before} as settled outside the app? No money-out records are made.`)) return;
      try { const r = await send<{ marked: number }>('/api/settlements/close-before', { type, before }); setMsg(`已标记 ${r.marked} 项 Marked ${r.marked}`); setTimeout(() => location.reload(), 800); } catch (x) { setMsg((x as Error).message); }
    }}>
      <label>旧账一次结清：这个月份之前 Close history before<input type="month" name="before" defaultValue={defaultMonth} /></label>
      <button className="secondary">标记为已结清 Mark settled</button>
      {msg && <span>{msg}</span>}
    </form>
  );
}
