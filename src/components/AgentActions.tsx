'use client';
import { useState } from 'react';
import { send } from './client';

/** Agent: confirm the month's statement, or send the Boss a question about it. */
export function AgentStatementActions({ period, canAgree }: { period: string; canAgree: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  return (
    <div className="noprint">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {canAgree && (
          <button onClick={async () => {
            if (!confirm(`确认 ${period} 的对账单没问题？Confirm this statement is correct?`)) return;
            try { await send('/api/agent/agree', { period }); setMsg({ ok: true, text: '已确认，已通知老板 Confirmed — the Boss has been told' }); setTimeout(() => location.reload(), 900); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
          }}>✅ 确认无误 Agree</button>
        )}
        <button className="secondary" onClick={() => setAsking(!asking)}>❓ 有问题 I have a question</button>
        <button className="secondary" onClick={() => window.print()}>打印 / 存 PDF Print</button>
      </div>
      {asking && (
        <form className="inline" style={{ marginTop: 8 }} onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          try { const r = await send<{ id: number }>('/api/agent/question', { period, text: f.get('text') }); setMsg({ ok: true, text: `已发给老板 #${r.id} Sent to the Boss` }); setAsking(false); } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
        }}>
          <label style={{ flex: 1, minWidth: 280 }}>哪里不对？What is wrong?<input name="text" required minLength={2} placeholder="例如：CXO-2611-0123 的分成应该是 RM 300" /></label>
          <button>发送 Send</button>
        </form>
      )}
      {msg && <div className={msg.ok ? 'ok' : 'error'}>{msg.text}</div>}
    </div>
  );
}
