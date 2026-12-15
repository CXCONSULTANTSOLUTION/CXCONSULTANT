'use client';
import { useState } from 'react';
import { send } from './client';

type Doc = { id: number; name: string; received: boolean; receivedAt: string | null };
type Data = { items: Doc[]; received: number; total: number; missing: string[] };

/** 资料清单: tick what the customer has sent; add or remove items. */
export function DocumentChecklist({ orderId, initial, canEdit, stage, warnMissing }: { orderId: number; initial: Data; canEdit: boolean; stage: number; warnMissing: boolean }) {
  const [d, setD] = useState<Data>(initial);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const act = async (body: unknown) => {
    setErr('');
    try { setD(await send<Data>(`/api/orders/${orderId}/documents`, body)); } catch (e) { setErr((e as Error).message); }
  };
  const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <b style={{ fontSize: 22 }}>{d.received} / {d.total}</b>
        <div style={{ flex: '1 1 200px', height: 8, background: '#E5E5E5' }}><div style={{ width: `${pct}%`, height: 8, background: pct === 100 ? 'var(--green)' : 'var(--coral)' }} /></div>
        {d.total > 0 && d.missing.length === 0 && <span className="rh-tag t-green">资料齐了 All received</span>}
        {warnMissing && d.missing.length > 0 && stage >= 6 && <span className="rh-tag t-red">已提交但还缺 {d.missing.length} 项 Submitted with items missing</span>}
      </div>
      {d.total === 0 && <p className="muted">这个产品没有资料清单，可以自己加。No list for this product yet — add items below.</p>}
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {d.items.map((i) => (
          <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <label style={{ flexDirection: 'row', alignItems: 'center', gap: 10, color: 'var(--ink)', fontSize: 15, flex: 1, cursor: canEdit ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={i.received} disabled={!canEdit} onChange={(e) => act({ action: 'tick', id: i.id, received: e.target.checked })} style={{ width: 20, height: 20, minHeight: 0, accentColor: '#FF5A36' }} />
              <span style={i.received ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>{i.name}</span>
            </label>
            {i.receivedAt && <span className="muted" style={{ fontSize: 12 }}>收到 {new Date(i.receivedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })}</span>}
            {canEdit && <button className="secondary" style={{ minHeight: 30, padding: '0 8px', fontSize: 12 }} onClick={() => { if (confirm(`从清单删除「${i.name}」？`)) void act({ action: 'remove', id: i.id }); }}>删除</button>}
          </div>
        ))}
      </div>
      {canEdit && (
        <form className="inline" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act({ action: 'add', name }).then(() => setName('')); }}>
          <label style={{ flex: 1, minWidth: 220 }}>加一项 Add an item<input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：EPF 记录" /></label>
          <button className="secondary">添加 Add</button>
          <button type="button" className="secondary" onClick={() => act({ action: 'reload' })}>从产品重新带出 Reload from product</button>
        </form>
      )}
      {err && <div className="error">{err}</div>}
    </div>
  );
}
