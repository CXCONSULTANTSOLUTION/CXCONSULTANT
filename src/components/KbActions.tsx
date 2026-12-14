'use client';
import { useState } from 'react';
import { send } from './client';

/** Boss: approve (optionally edited) or reject a suggestion; undo an entry staff made live. */
export function KbDecide({ id, question, answer, status }: { id: number; question: string; answer: string; status: string }) {
  const [edit, setEdit] = useState(false);
  const [q, setQ] = useState(question);
  const [a, setA] = useState(answer);
  const [err, setErr] = useState('');
  const go = async (action: 'approve' | 'reject') => {
    try {
      await send(`/api/kb/${id}`, { action, ...(edit ? { question: q, answer: a } : {}) });
      location.reload();
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div>
      {edit && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 6 }}>
          <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={2} />
          <textarea value={a} onChange={(e) => setA(e.target.value)} rows={3} />
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {status !== 'approved' && <button onClick={() => go('approve')}>{edit ? '保存并批准 Save & approve' : '批准 Approve'}</button>}
        {status !== 'approved' && !edit && <button className="secondary" onClick={() => setEdit(true)}>改 Edit</button>}
        {status === 'approved' && edit && <button onClick={() => go('approve')}>保存 Save</button>}
        {status === 'approved' && !edit && <button className="secondary" onClick={() => setEdit(true)}>改 Edit</button>}
        {status !== 'rejected' && <button className="secondary" onClick={() => go('reject')}>{status === 'approved' ? '撤销 Undo / remove' : '拒绝 Reject'}</button>}
      </div>
      {err && <span className="error">{err}</span>}
    </div>
  );
}

/** Add an entry directly (Boss: live; staff: live unless it has a price). */
export function KbAdd() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      try {
        const r = await send<{ needsBoss: boolean }>('/api/kb', { question: f.get('question'), answer: f.get('answer') });
        setMsg({ ok: true, text: r.needsBoss ? '含价格，已交给老板批准 Has a price: waiting for the Boss' : '已保存 Saved' });
        setTimeout(() => location.reload(), 900);
      } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
    }}>
      <label style={{ flex: 1, minWidth: 220 }}>问题 Question<input name="question" required /></label>
      <label style={{ flex: 2, minWidth: 260 }}>答案 Answer<input name="answer" required /></label>
      <button className="secondary">添加 Add</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </form>
  );
}
