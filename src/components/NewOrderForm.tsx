'use client';
import { useMemo, useState } from 'react';
import { send } from './client';

type Product = { id: number; name: string; currency: 'RM' | 'RMB'; price: string | null; cost?: string | null };
type Opt = { id: number; name: string };
type Account = Opt & { currency: 'RM' | 'RMB' };
type Cust = { id: number; name: string; passportLast4: string | null };

export function NewOrderForm({ isBoss, products, agents, staff, accounts, today }: { isBoss: boolean; products: Product[]; agents: Opt[]; staff: Opt[]; accounts: Account[]; today: string }) {
  const [cust, setCust] = useState<Cust | null>(null);
  const [found, setFound] = useState<Cust[]>([]);
  const [newCust, setNewCust] = useState(false);
  const [productId, setProductId] = useState<string>('');
  const product = useMemo(() => products.find((p) => String(p.id) === productId), [productId, products]);
  const [currency, setCurrency] = useState<'RM' | 'RMB'>('RM');
  const [sell, setSell] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const search = async (q: string) => {
    if (q.trim().length < 2) return setFound([]);
    const r = await fetch(`/api/customers?q=${encodeURIComponent(q)}`).then((x) => x.json() as Promise<{ items: Cust[] }>);
    setFound(r.items.slice(0, 8));
  };
  const num = (v: FormDataEntryValue | null) => (v ? Number(v) : null);

  return (
    <form
      className="card"
      style={{ display: 'grid', gap: 14 }}
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setErr(''); setBusy(true);
        try {
          let customerId = cust?.id;
          if (!customerId) {
            if (!newCust) throw new Error('请选择或新建客户 Choose or add a customer');
            const c = await send<Cust>('/api/customers', { name: f.get('cName'), passport: f.get('cPassport') || undefined, contact: f.get('cContact') || null, nationality: f.get('cNat') || null, age: num(f.get('cAge')), location: f.get('cLocation') || null, passExpiry: f.get('cExpiry') || null, passportExpiry: f.get('cPassportExpiry') || null });
            customerId = c.id;
            setCust(c); // so a retry after an order error doesn't create the customer twice
            setNewCust(false);
          }
          const body: Record<string, unknown> = {
            customerId, productId: productId ? Number(productId) : null, currency, sellPrice: sell || '0', extraFee: f.get('extraFee') || '0',
            agentId: num(f.get('agentId')), stage: Number(f.get('stage')), orderDate: f.get('orderDate') || undefined,
            followUpDate: f.get('followUpDate') || null, balanceDueDate: f.get('balanceDueDate') || null, submitBy: f.get('submitBy') || null, applicationNo: f.get('applicationNo') || null, notes: f.get('notes') || null,
          };
          if (isBoss) Object.assign(body, { staffUserId: num(f.get('staffUserId')), cost: f.get('cost') || '0', profitShare: f.get('profitShare') || '0' });
          const { order } = await send<{ order: { id: number } }>('/api/orders', body);
          const dep = f.get('deposit');
          if (dep) await send(`/api/orders/${order.id}/payments`, { kind: 'deposit', amount: dep, accountId: num(f.get('accountId')), method: f.get('method') || null, paidOn: f.get('paidOn') || undefined });
          window.location.href = `/orders/${order.id}`;
        } catch (x) { setErr((x as Error).message); setBusy(false); }
      }}
    >
      <fieldset style={{ border: 0, padding: 0, display: 'grid', gap: 8 }}>
        <b>1. 客户 Customer</b>
        {cust ? (
          <div>{cust.name}{cust.passportLast4 ? ` (…${cust.passportLast4})` : ''} <button type="button" className="secondary" onClick={() => setCust(null)}>换 Change</button></div>
        ) : newCust ? (
          <div className="inline" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <label>名字（护照拼音）Name<input name="cName" required /></label>
            <label>护照号码 Passport<input name="cPassport" placeholder="只保存后 4 位 only last 4 kept" /></label>
            <label>联系方式 Contact<input name="cContact" /></label>
            <label>国籍 Nationality<input name="cNat" defaultValue="CHINA" /></label>
            <label>年龄 Age<input name="cAge" type="number" min={0} max={120} style={{ width: 80 }} /></label>
            <label>所在地 Location now<input name="cLocation" placeholder="例：吉隆坡" /></label>
            <label>签证/准证到期 Visa expiry<input name="cExpiry" type="date" /></label>
            <label>护照有效期 Passport expiry<input name="cPassportExpiry" type="date" /></label>
            <button type="button" className="secondary" onClick={() => setNewCust(false)}>取消</button>
          </div>
        ) : (
          <div>
            <input placeholder="搜索客户名字 Search customer name" onChange={(e) => search(e.target.value)} style={{ width: 320 }} />{' '}
            <button type="button" className="secondary" onClick={() => setNewCust(true)}>+ 新客户 New customer</button>
            {found.map((c) => <div key={c.id}><a href="#" onClick={(e) => { e.preventDefault(); setCust(c); setFound([]); }}>{c.name}{c.passportLast4 ? ` (…${c.passportLast4})` : ''}</a></div>)}
          </div>
        )}
      </fieldset>

      <fieldset style={{ border: 0, padding: 0, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <b style={{ width: '100%' }}>2. 订单 Order</b>
        <label>产品 Product
          <select value={productId} onChange={(e) => { setProductId(e.target.value); const p = products.find((x) => String(x.id) === e.target.value); if (p) { setCurrency(p.currency); if (p.price) setSell(String(Number(p.price))); } }} style={{ maxWidth: 360 }}>
            <option value="">—</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>币种 Currency<select value={currency} onChange={(e) => setCurrency(e.target.value as 'RM' | 'RMB')}><option>RM</option><option>RMB</option></select></label>
        <label>售价 Price<input value={sell} onChange={(e) => setSell(e.target.value)} inputMode="decimal" size={10} required /></label>
        <label>额外费用 Extra fee<input name="extraFee" inputMode="decimal" size={8} placeholder="0" /></label>
        {product?.price && <span className="muted">参考价 {product.currency} {Number(product.price).toLocaleString()}</span>}
        <label>代理 Agent<select name="agentId"><option value="">—</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        {isBoss && <label>跟进人 Staff<select name="staffUserId"><option value="">—</option>{staff.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        {isBoss && <label>成本 Cost<input name="cost" inputMode="decimal" size={8} defaultValue={product?.cost ? String(Number(product.cost)) : ''} key={productId} /></label>}
        {isBoss && <label>代理分成 Agent share<input name="profitShare" inputMode="decimal" size={8} /></label>}
        <label>阶段 Stage<select name="stage" defaultValue="3"><option value="3">04 开单</option><option value="4">05 收押金</option><option value="5">06 资料收集</option></select></label>
        <label>开单日期 Date<input name="orderDate" type="date" defaultValue={today} /></label>
        <label>跟进日 Follow-up<input name="followUpDate" type="date" /></label>
        <label>尾款到期 Balance due<input name="balanceDueDate" type="date" /></label>
        <label>递交时间 Submit by<input name="submitBy" type="datetime-local" /></label>
        <label>申请号 Application no.<input name="applicationNo" maxLength={60} size={14} /></label>
        <label style={{ flex: 1, minWidth: 200 }}>备注 Notes<input name="notes" /></label>
      </fieldset>

      <fieldset style={{ border: 0, padding: 0, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <b style={{ width: '100%' }}>3. 已收押金（可不填）Deposit received now (optional)</b>
        <label>金额 {currency}<input name="deposit" inputMode="decimal" size={10} /></label>
        <label>收款账户 Account<select name="accountId"><option value="">—</option>{accounts.filter((a) => a.currency === currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>方式 Method<input name="method" list="methods" size={10} /><datalist id="methods"><option value="银行转账" /><option value="支付宝" /><option value="微信" /><option value="现金" /></datalist></label>
        <label>日期 Date<input name="paidOn" type="date" defaultValue={today} /></label>
      </fieldset>
      {err && <div className="error">{err}</div>}
      <div><button disabled={busy}>建立订单 Create order</button></div>
    </form>
  );
}
