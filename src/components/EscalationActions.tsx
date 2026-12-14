'use client';
import { useState } from 'react';
import { send } from './client';

type Proposal = { question: string; answer: string; hasPrice: boolean; conflict: { id: number; question: string; answer: string } | null };

/** Boss: approve / reject / approve with a changed value or text / call me. */
export function DecideForm({ id, kind, currency }: { id: number; kind: string; currency: string | null }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [value, setValue] = useState('');
  const [text, setText] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [replace, setReplace] = useState(true);
  const needsValue = ['no_price', 'discount_limit', 'negative_profit', 'below_price', 'refund'].includes(kind);
  const decide = async (decision: string) => {
    try {
      if (decision === 'approved_with_change' && needsValue && !value) throw new Error('请填新的金额 Enter the new amount');
      const r = await send<{ applied: string[]; proposal: Proposal | null }>(`/api/escalations/${id}/decide`, { decision, value: value || null, text: text || null });
      setMsg({ ok: true, text: `已决定 Done${r.applied.length ? '：' + r.applied.join('；') : ''}` });
      if (r.proposal) { setProposal(r.proposal); setReplace(!!r.proposal.conflict); } else setTimeout(() => location.reload(), 900);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const saveKb = async (yes: boolean) => {
    try {
      if (yes && proposal) await send('/api/kb', { question: proposal.question, answer: proposal.answer, replacesQaId: replace && proposal.conflict ? proposal.conflict.id : null });
      location.reload();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  if (proposal) {
    return (
      <div className="bub card" style={{ maxWidth: 'none' }}>
        <b>🤖 要把你的回答存进知识库吗？Save your answer to the knowledge base?</b>
        <label>问题 Question<textarea value={proposal.question} onChange={(e) => setProposal({ ...proposal, question: e.target.value })} /></label>
        <label>答案 Answer<textarea value={proposal.answer} onChange={(e) => setProposal({ ...proposal, answer: e.target.value })} /></label>
        {proposal.conflict && (
          <div style={{ background: '#fff4e5', padding: 8, borderRadius: 6 }}>
            <div className="warn">现在的说法 Currently saved: 问：{proposal.conflict.question} 答：{proposal.conflict.answer}</div>
            <label style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> 替换旧的 Replace it</label>
          </div>
        )}
        <div className="row"><button onClick={() => saveKb(true)}>保存 Save</button><button className="secondary" onClick={() => saveKb(false)}>不用 No</button></div>
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
      </div>
    );
  }
  return (
    <div className="inline" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      {needsValue && <label>改成 Change to {currency ?? ''}<input inputMode="decimal" size={10} value={value} onChange={(e) => setValue(e.target.value)} /></label>}
      <label style={{ flex: 1, minWidth: 220 }}>回复/说明 Answer or note<input value={text} onChange={(e) => setText(e.target.value)} placeholder="例如：可以，按 RM 3,200 收" /></label>
      <button onClick={() => decide('approved')}>✅ 批准 Approve</button>
      <button className="secondary" onClick={() => decide('approved_with_change')}>✏️ 改后批准 With change</button>
      <button className="secondary" onClick={() => decide('rejected')}>❌ 拒绝 Reject</button>
      <button className="secondary" onClick={() => decide('call_me')}>📞 打给我 Call me</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </div>
  );
}

/** Staff (and Boss): "上报老板" on an order, including refund requests. */
export function EscalateForm({ orderId, currency }: { orderId: number | null; currency?: string }) {
  const [kind, setKind] = useState<'manual' | 'refund'>('manual');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      try {
        const r = await send<{ id: number }>('/api/escalations', { orderId, kind, reason: f.get('reason'), note: f.get('note') || null, amount: kind === 'refund' ? f.get('amount') : null });
        setMsg({ ok: true, text: `已上报 #${r.id} Sent to the Boss` });
        (e.target as HTMLFormElement).reset();
      } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
    }}>
      <label>类型 Kind<select value={kind} onChange={(e) => setKind(e.target.value as 'manual' | 'refund')}><option value="manual">问老板 Question</option>{orderId && <option value="refund">申请退款 Refund request</option>}</select></label>
      {kind === 'refund' && <label>退款金额 {currency}<input name="amount" inputMode="decimal" size={10} required /></label>}
      <label style={{ flex: 1, minWidth: 200 }}>原因 Reason<input name="reason" required minLength={2} /></label>
      <label style={{ flex: 1, minWidth: 200 }}>说明 Note<input name="note" /></label>
      <button className="secondary">上报老板 Ask the Boss</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </form>
  );
}
