'use client';
import { useState } from 'react';
import { send } from './client';

type Opt = { id: number; name: string };
type Account = Opt & { currency: 'RM' | 'RMB' };

const KINDS = [
  ['supplier', '付供应商 Supplier'],
  ['agent_share', '代理分成 Agent share'],
  ['expense', '开销 Expense'],
  ['bonus', '奖金 Bonus'],
  ['owner_drawing', '老板提取 Owner drawing'],
  ['transfer', '账户转账 Transfer between accounts'],
] as const;

export function PayoutForm({ accounts, suppliers, agents, categories, today }: { accounts: Account[]; suppliers: Opt[]; agents: Opt[]; categories: string[]; today: string }) {
  const [kind, setKind] = useState<string>('supplier');
  const [currency, setCurrency] = useState<'RM' | 'RMB'>('RM');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const accs = accounts.filter((a) => a.currency === currency);
  const id = (v: FormDataEntryValue | null) => (v ? Number(v) : null);
  return (
    <form
      className="inline"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        try {
          await send('/api/money/payouts', {
            kind, currency, amount: f.get('amount'), paidOn: f.get('paidOn') || undefined,
            accountId: id(f.get('accountId')), toAccountId: id(f.get('toAccountId')),
            supplierId: id(f.get('supplierId')), agentId: id(f.get('agentId')),
            category: f.get('category') || null, period: f.get('period') || null,
            reference: f.get('reference') || null, note: f.get('note') || null,
          });
          setMsg({ ok: true, text: '已记录 Recorded' });
          form.reset();
          setTimeout(() => window.location.reload(), 600);
        } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
      }}
    >
      <label>类型 Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>币种 Currency<select value={currency} onChange={(e) => setCurrency(e.target.value as 'RM' | 'RMB')}><option>RM</option><option>RMB</option></select></label>
      <label>金额 Amount<input name="amount" inputMode="decimal" required size={10} /></label>
      <label>日期 Date<input name="paidOn" type="date" defaultValue={today} /></label>
      <label>{kind === 'transfer' ? '从 From' : '付款账户 Paid from'}<select name="accountId"><option value="">—</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      {kind === 'transfer' && <label>到 To<select name="toAccountId" required><option value="">—</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      {kind === 'supplier' && <label>供应商 Supplier<select name="supplierId" required><option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      {kind === 'agent_share' && <label>代理 Agent<select name="agentId" required><option value="">—</option>{agents.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      {kind === 'expense' && <label>类别 Category<input name="category" list="cats" required size={12} /><datalist id="cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></label>}
      {(kind === 'agent_share' || kind === 'bonus' || kind === 'supplier') && <label>月份 For month<input name="period" type="month" /></label>}
      <label>参考 Reference<input name="reference" size={12} /></label>
      <label>备注 Note<input name="note" size={16} /></label>
      <button>记录支出 Record money out</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </form>
  );
}

export function AccountForm() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="inline"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await send('/api/money/accounts', {
            name: f.get('name'), kind: f.get('kind'), currency: f.get('currency'), holder: f.get('holder') || null,
            openingBalance: f.get('openingBalance') || undefined, openingDate: f.get('openingDate') || null,
          });
          setMsg({ ok: true, text: '已添加 Added' });
          setTimeout(() => window.location.reload(), 600);
        } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
      }}
    >
      <label>账户名 Name<input name="name" required placeholder="Maybank 公司户" /></label>
      <label>类型 Kind<select name="kind"><option value="bank">银行 Bank</option><option value="ewallet">电子钱包 E-wallet</option><option value="cash">现金 Cash</option><option value="other">其他 Other</option></select></label>
      <label>币种 Currency<select name="currency"><option>RM</option><option>RMB</option></select></label>
      <label>持有人 Holder<input name="holder" size={10} /></label>
      <label>期初余额 Opening balance<input name="openingBalance" inputMode="decimal" size={10} /></label>
      <label>期初日期 Opening date<input name="openingDate" type="date" /></label>
      <button className="secondary">添加账户 Add account</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </form>
  );
}
