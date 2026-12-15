'use client';
/**
 * AI 回复 screen in WhatsApp style. Staff paste what the customer said (or a screenshot), the AI
 * drafts a reply, staff edit it and press "复制并保存" to copy it into WeChat/WhatsApp themselves.
 * "告诉 AI" mode understands "Tan Ah Kow paid": it shows a confirm card and records nothing
 * until Confirm is pressed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { send } from './client';
import { STAGE_OPTIONS } from './stageOptions';

type Conv = { id: number; name: string; lastAt: string | null; lastText: string | null; openOrders: number };
type Msg = { id: number; direction: 'customer' | 'staff'; text: string | null; sentText: string | null; aiDraft: string | null; imageFileId: number | null; createdAt: string; byName: string | null };
type Ord = { id: number; orderNo: string; productName: string | null; stage: number; currency: 'RM' | 'RMB'; cancelled: boolean };
type Draft = { customer_text: string; reply: string; product_guess: string | null; next_stage: number | null; follow_up_days: number | null; escalate: boolean; escalate_reason: string | null; tone: 'normal' | 'complaint' };
type Proposal = { question: string; answer: string; hasPrice: boolean; needsBoss: boolean; conflict: { id: number; question: string; answer: string } | null };
type Candidate = { orderId: number; orderNo: string; customerName: string; productName: string | null; currency: 'RM' | 'RMB'; total: string; balance: string; staffName: string | null };
type Account = { id: number; name: string; currency: 'RM' | 'RMB' };

type Pending =
  | { kind: 'draft'; customerText: string; imageFileId: number | null; draft: Draft; reply: string; escalationIds: number[]; qaIds: number[]; applied: string[] }
  | { kind: 'proposal'; p: Proposal; question: string; answer: string; replace: boolean; messageId: number | null }
  | { kind: 'payment'; name: string; amount: string | null; candidates: Candidate[]; accounts: Account[] }
  | { kind: 'note'; text: string; tone?: 'ok' | 'error' };

const fmtMoney = (cur: string, v: string | number) => `${cur} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const timeOf = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

export function AssistantChat({ initial, today, startCustomer, startOrder }: { initial: Conv[]; today: string; startCustomer: { id: number; name: string } | null; startOrder: number | null }) {
  const [convs, setConvs] = useState<Conv[]>(initial);
  const [q, setQ] = useState('');
  const [cust, setCust] = useState<{ id: number; name: string } | null>(startCustomer);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [ords, setOrds] = useState<Ord[]>([]);
  const [orderId, setOrderId] = useState<number | null>(startOrder);
  const [mode, setMode] = useState<'customer' | 'command'>('customer');
  const [text, setText] = useState('');
  const [image, setImage] = useState<{ id: number; url: string } | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const scroll = () => setTimeout(() => body.current?.scrollTo({ top: body.current.scrollHeight, behavior: 'smooth' }), 50);
  const note = (t: string, tone: 'ok' | 'error' = 'ok') => setPending((p) => [...p, { kind: 'note', text: t, tone }]);

  const loadChat = useCallback(async (id: number) => {
    const r = await fetch(`/api/assistant/messages?customerId=${id}`, { credentials: 'same-origin' });
    if (!r.ok) return;
    const data = (await r.json()) as { messages: Msg[]; orders: Ord[] };
    setMsgs(data.messages);
    setOrds(data.orders);
    setOrderId((cur) => (cur && data.orders.some((o) => o.id === cur) ? cur : (data.orders.find((o) => !o.cancelled)?.id ?? null)));
    scroll();
  }, []);

  useEffect(() => {
    if (cust) void loadChat(cust.id);
    else { setMsgs([]); setOrds([]); setOrderId(null); }
  }, [cust, loadChat]);

  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await fetch(`/api/assistant/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`, { credentials: 'same-origin' });
      if (r.ok) setConvs(((await r.json()) as { items: Conv[] }).items);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (c: { id: number; name: string } | null) => { setCust(c); setPending([]); setOrderId(null); };

  async function upload(f: File) {
    const fd = new FormData();
    fd.append('file', f);
    const r = await fetch('/api/files', { method: 'POST', body: fd, credentials: 'same-origin' });
    const data = (await r.json()) as { id?: number; error?: string };
    if (!r.ok || !data.id) return note(data.error ?? '上传失败 Upload failed', 'error');
    setImage({ id: data.id, url: URL.createObjectURL(f) });
  }

  async function submit() {
    const t = text.trim();
    if (!t && !image) return;
    setBusy(true);
    try {
      if (mode === 'command') {
        const r = await send<{ understood: true; command: { name: string; amount: string | null }; candidates: Candidate[]; accounts: Account[] } | { understood: false; help: string }>('/api/assistant/command', { text: t });
        if (!r.understood) note(r.help);
        else setPending((p) => [...p, { kind: 'payment', name: r.command.name, amount: r.command.amount, candidates: r.candidates, accounts: r.accounts }]);
      } else {
        const r = await send<{ draft: Draft; escalationIds: number[]; qaIds: number[] }>('/api/assistant/draft', { orderId, customerId: cust?.id ?? null, text: t, imageFileId: image?.id ?? null });
        setPending((p) => [...p.filter((x) => x.kind !== 'draft'), { kind: 'draft', customerText: r.draft.customer_text || t, imageFileId: image?.id ?? null, draft: r.draft, reply: r.draft.reply, escalationIds: r.escalationIds, qaIds: r.qaIds ?? [], applied: [] }]);
      }
      setText('');
      setImage(null);
    } catch (e) {
      note((e as Error).message, 'error');
    } finally {
      setBusy(false);
      scroll();
    }
  }

  const update = (i: number, patch: Partial<Pending>) => setPending((p) => p.map((x, j) => (j === i ? ({ ...x, ...patch } as Pending) : x)));
  const drop = (i: number) => setPending((p) => p.filter((_, j) => j !== i));

  async function copyAndSave(i: number, d: Extract<Pending, { kind: 'draft' }>) {
    try { await navigator.clipboard.writeText(d.reply); } catch { /* clipboard can be blocked in some in-app browsers; the text is still saved */ }
    try {
      const r = await send<{ proposal: Proposal | null; messageIds: number[] }>('/api/assistant/sent', { orderId, customerId: cust?.id ?? null, customerText: d.customerText, aiDraft: d.draft.reply, sentText: d.reply, imageFileId: d.imageFileId, qaIds: d.qaIds });
      setPending((p) => {
        const rest = p.filter((_, j) => j !== i);
        return r.proposal ? [...rest, { kind: 'proposal', p: r.proposal, question: r.proposal.question, answer: r.proposal.answer, replace: !!r.proposal.conflict, messageId: r.messageIds[r.messageIds.length - 1] ?? null }] : rest;
      });
      if (cust) await loadChat(cust.id);
      note('已复制，去微信/WhatsApp 粘贴发送 Copied — paste it in WeChat/WhatsApp');
    } catch (e) { note((e as Error).message, 'error'); }
    scroll();
  }

  async function escalate(d: Extract<Pending, { kind: 'draft' }>) {
    const reason = prompt('为什么要老板决定？Why does the Boss need to decide?', d.draft.escalate_reason ?? '');
    if (!reason) return;
    try {
      const r = await send<{ id: number }>('/api/escalations', { orderId, reason, note: `客户：${d.customerText}` });
      note(`已上报老板 #${r.id} Sent to the Boss`);
    } catch (e) { note((e as Error).message, 'error'); }
  }

  async function apply(i: number, d: Extract<Pending, { kind: 'draft' }>, what: 'stage' | 'follow') {
    if (!orderId) return note('先选订单 Choose an order first', 'error');
    try {
      if (what === 'stage') await send(`/api/orders/${orderId}`, { stage: d.draft.next_stage }, 'PATCH');
      else await send(`/api/orders/${orderId}`, { followUpDate: addDays(today, d.draft.follow_up_days ?? 0) }, 'PATCH');
      update(i, { applied: [...d.applied, what] });
      if (cust) await loadChat(cust.id);
    } catch (e) { note((e as Error).message, 'error'); }
  }

  async function saveKb(i: number, k: Extract<Pending, { kind: 'proposal' }>) {
    try {
      const r = await send<{ status: string; needsBoss: boolean }>('/api/kb', { question: k.question, answer: k.answer, replacesQaId: k.replace && k.p.conflict ? k.p.conflict.id : null, messageId: k.messageId });
      drop(i);
      note(r.needsBoss ? '已交给老板批准（含价格）Sent to the Boss for approval (has a price)' : '已存进知识库，大家的 AI 马上能用 Saved — everyone’s AI uses it now');
    } catch (e) { note((e as Error).message, 'error'); }
  }

  async function confirmPay(i: number, c: Candidate, amount: string, accountId: string) {
    const full = !amount || Number(amount) >= Number(c.balance);
    try {
      const r = await send<{ id: number; receiptNo: string; amount: string }>(`/api/orders/${c.orderId}/payments`, { kind: 'balance', amount: full ? undefined : amount, accountId: accountId ? Number(accountId) : null, method: null });
      drop(i);
      setPending((p) => [...p, { kind: 'note', text: `✅ 已记录 ${fmtMoney(c.currency, r.amount)} · 收据 Receipt ${r.receiptNo}${full ? ' · 订单已付清 PAID IN FULL' : ''}\n${c.orderNo} · ${c.customerName}\n/receipts/${r.id}` }]);
      if (cust) await loadChat(cust.id);
    } catch (e) { note((e as Error).message, 'error'); }
    scroll();
  }

  return (
    <div className="wa">
      <div className="wa-list">
        <div className="search"><input placeholder="搜索客户 Search customer" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="items">
          <div className={`wa-item ${!cust ? 'on' : ''}`} onClick={() => pick(null)}>
            <div className="wa-avatar" style={{ background: '#8696a0' }}>+</div>
            <div className="t"><div className="n">新客户 / 不选 New customer</div><div className="p">还没有客户记录时用 Use before the customer exists</div></div>
          </div>
          {convs.map((c) => (
            <div key={c.id} className={`wa-item ${cust?.id === c.id ? 'on' : ''}`} onClick={() => pick({ id: c.id, name: c.name })}>
              <div className="wa-avatar">{c.name.slice(0, 1)}</div>
              <div className="t"><div className="n">{c.name}</div><div className="p">{c.lastText ?? (c.openOrders ? `${c.openOrders} 个进行中订单 open orders` : '')}</div></div>
              {c.lastAt && <div className="muted" style={{ fontSize: 11 }}>{timeOf(c.lastAt)}</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="wa-chat">
        <div className="wa-head">
          <b>{cust ? cust.name : '新客户 New customer'}</b>
          {!cust && <span className="muted" style={{ fontSize: 12 }}>没选客户时，对话不会存进客户记录 Not saved to a customer until you pick one</span>}
          {ords.length > 0 && (
            <select value={orderId ?? ''} onChange={(e) => setOrderId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">— 不选订单 No order —</option>
              {ords.map((o) => <option key={o.id} value={o.id}>{o.orderNo} · {o.productName ?? '?'} · {STAGE_OPTIONS.find(([v]) => v === o.stage)?.[1]}{o.cancelled ? ' (取消)' : ''}</option>)}
            </select>
          )}
          {orderId && <a href={`/orders/${orderId}`} target="_blank">打开订单 Open order ↗</a>}
        </div>

        <div className="wa-body" ref={body}>
          {msgs.length === 0 && pending.length === 0 && <div className="wa-day">贴上客户的消息，AI 帮你回 Paste what the customer said and the AI drafts a reply</div>}
          {msgs.map((m) => (
            <div key={m.id} className={`bub ${m.direction === 'customer' ? 'cus' : 'me'}`}>
              {m.imageFileId && <img src={`/api/files/${m.imageFileId}`} alt="截图 screenshot" />}
              {m.direction === 'customer' ? m.text : m.sentText}
              <div className="meta">{m.direction === 'staff' && m.aiDraft && m.aiDraft !== m.sentText ? '改过 AI 草稿 · ' : ''}{m.byName ? `${m.byName} · ` : ''}{timeOf(m.createdAt)}</div>
            </div>
          ))}

          {pending.map((p, i) => {
            if (p.kind === 'note') return <div key={i} className="wa-day" style={{ whiteSpace: 'pre-wrap', color: p.tone === 'error' ? 'var(--out)' : undefined }}>{p.text.split('\n').map((line, j) => line.startsWith('/receipts/') ? <div key={j}><a href={line} target="_blank">打开收据 Open receipt ↗</a></div> : <div key={j}>{line}</div>)}</div>;
            if (p.kind === 'draft') {
              return (
                <div key={i} style={{ display: 'contents' }}>
                  <div className="bub cus">{p.imageFileId && <img src={`/api/files/${p.imageFileId}`} alt="截图" />}{p.customerText}<div className="meta">客户 Customer</div></div>
                  <div className="bub ai">
                    <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>🤖 AI 草稿（可以改）AI draft — edit before sending</div>
                    <textarea value={p.reply} onChange={(e) => update(i, { reply: e.target.value })} />
                    <div className="row">
                      {p.draft.next_stage !== null && orderId && <button className="secondary" disabled={p.applied.includes('stage')} onClick={() => apply(i, p, 'stage')}>{p.applied.includes('stage') ? '✓ ' : ''}阶段 → {STAGE_OPTIONS.find(([v]) => v === p.draft.next_stage)?.[1]}</button>}
                      {p.draft.follow_up_days !== null && orderId && <button className="secondary" disabled={p.applied.includes('follow')} onClick={() => apply(i, p, 'follow')}>{p.applied.includes('follow') ? '✓ ' : ''}{p.draft.follow_up_days} 天后跟进 Follow up</button>}
                      {p.draft.product_guess && <span className="chip">产品 {p.draft.product_guess}</span>}
                      {p.draft.tone === 'complaint' && <span className="badge red">投诉 Complaint</span>}
                    </div>
                    {p.escalationIds.length > 0 && <div className="warn" style={{ marginTop: 6 }}>⚠️ 已自动上报老板 Sent to the Boss: #{p.escalationIds.join(', #')}{p.draft.escalate_reason ? ` · ${p.draft.escalate_reason}` : ''}</div>}
                    <div className="row">
                      <button onClick={() => copyAndSave(i, p)}>📋 复制并保存 Copy &amp; save</button>
                      {p.escalationIds.length === 0 && <button className="secondary" onClick={() => escalate(p)}>上报老板 Ask the Boss</button>}
                      <button className="secondary" onClick={() => drop(i)}>不要 Discard</button>
                    </div>
                  </div>
                </div>
              );
            }
            if (p.kind === 'proposal') {
              return (
                <div key={i} className="bub card">
                  <b>🤖 要存进知识库吗？Save to the knowledge base?</b>
                  <div className="muted" style={{ fontSize: 12 }}>你改了 AI 的回复，以后大家的 AI 都可以用这个答案 You changed the AI&apos;s reply — keep it for everyone&apos;s AI?</div>
                  <label style={{ marginTop: 6 }}>问题 Question<textarea style={{ minHeight: 50 }} value={p.question} onChange={(e) => update(i, { question: e.target.value })} /></label>
                  <label>答案 Answer<textarea style={{ minHeight: 70 }} value={p.answer} onChange={(e) => update(i, { answer: e.target.value })} /></label>
                  {p.p.conflict && (
                    <div style={{ background: '#fff4e5', padding: 8, borderRadius: 6, marginTop: 6 }}>
                      <div className="warn">知识库现在的说法 Currently saved:</div>
                      <div style={{ fontSize: 13 }}>问：{p.p.conflict.question}<br />答：{p.p.conflict.answer}</div>
                      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}><input type="checkbox" checked={p.replace} onChange={(e) => update(i, { replace: e.target.checked })} /> 用新的替换旧的 Replace the old one</label>
                    </div>
                  )}
                  {p.p.needsBoss && <div className="warn" style={{ marginTop: 6 }}>💰 有价格/费用/折扣：保存后要老板批准才生效 Has a price — the Boss must approve it</div>}
                  <div className="row"><button onClick={() => saveKb(i, p)}>保存 Save</button><button className="secondary" onClick={() => drop(i)}>不用 No</button></div>
                </div>
              );
            }
            return <PaymentCard key={i} p={p} onConfirm={(c, amt, acc) => confirmPay(i, c, amt, acc)} onCancel={() => drop(i)} />;
          })}
        </div>

        <div className="wa-foot">
          <div className="modes">
            <button className={mode === 'customer' ? '' : 'off'} onClick={() => setMode('customer')}>💬 客户说的 → 帮我回 Customer said</button>
            <button className={mode === 'command' ? '' : 'off'} onClick={() => setMode('command')}>⚡ 告诉 AI Tell the AI</button>
            {mode === 'command' && <button className="off" onClick={() => setText(`${cust?.name ?? 'Tan Ah Kow'} paid`)}>试试 Try: “{cust?.name ?? 'Tan Ah Kow'} paid”</button>}
          </div>
          {image && <div className="row"><img src={image.url} alt="" style={{ maxHeight: 60, borderRadius: 4 }} /> <button className="secondary" onClick={() => setImage(null)}>移除 Remove</button></div>}
          <div className="send">
            {mode === 'customer' && (
              <label className="btn secondary" style={{ flexDirection: 'row', cursor: 'pointer' }} title="截图 Screenshot">📎<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} /></label>
            )}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
              placeholder={mode === 'customer' ? '贴上客户的消息（Ctrl+Enter 发送）Paste the customer’s message' : '例如 e.g. “Tan Ah Kow paid” / “陈大文 已付 RM 500”'}
            />
            <button disabled={busy || (!text.trim() && !image)} onClick={() => void submit()}>{busy ? '…' : mode === 'customer' ? '帮我回 Draft' : '发送 Send'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PaymentCard({ p, onConfirm, onCancel }: { p: Extract<Pending, { kind: 'payment' }>; onConfirm: (c: Candidate, amount: string, accountId: string) => void; onCancel: () => void }) {
  const [sel, setSel] = useState<number>(p.candidates[0]?.orderId ?? 0);
  const c = p.candidates.find((x) => x.orderId === sel);
  const [amount, setAmount] = useState<string>(p.amount ?? '');
  const [acc, setAcc] = useState('');
  if (!p.candidates.length) {
    return <div className="bub card">🤖 找不到「{p.name}」还欠钱的订单（只找你能看到的订单）。No open order with a balance for “{p.name}”.<div className="row"><button className="secondary" onClick={onCancel}>好 OK</button></div></div>;
  }
  return (
    <div className="bub card">
      <b>🤖 确认收款 Confirm payment</b>
      <div className="muted" style={{ fontSize: 12 }}>按确认才会记录。收款不能修改，只能冲销 Nothing is saved until you confirm. Payments can’t be edited, only reversed.</div>
      {p.candidates.length > 1 && <div className="warn" style={{ marginTop: 4 }}>有 {p.candidates.length} 个订单，请选一个 {p.candidates.length} orders match — pick one:</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
        {p.candidates.map((x) => (
          <label key={x.orderId} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', color: 'var(--ink)', fontSize: 13 }}>
            <input type="radio" checked={sel === x.orderId} onChange={() => setSel(x.orderId)} />
            <span><b>{x.customerName}</b> · {x.orderNo} · {x.productName ?? '?'} · 还欠 owes <b>{fmtMoney(x.currency, x.balance)}</b>{x.staffName ? ` · ${x.staffName}` : ''}</span>
          </label>
        ))}
      </div>
      {c && (
        <div className="row">
          <label>金额 {c.currency}（空 = 全部尾款 blank = full balance）<input inputMode="decimal" value={amount} placeholder={Number(c.balance).toFixed(2)} onChange={(e) => setAmount(e.target.value)} size={12} /></label>
          <label>收到哪个账户 Account<select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">—</option>{p.accounts.filter((a) => a.currency === c.currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        </div>
      )}
      {c && <div style={{ marginTop: 6 }}>会记录 Will record: <b>{fmtMoney(c.currency, amount || c.balance)}</b> → 开收据{!amount || Number(amount) >= Number(c.balance) ? '，订单标记已付清 marked PAID' : ''}</div>}
      <div className="row"><button disabled={!c} onClick={() => c && onConfirm(c, amount, acc)}>✅ 确认 Confirm</button><button className="secondary" onClick={onCancel}>取消 Cancel</button></div>
    </div>
  );
}
