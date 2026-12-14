'use client';
import { useState } from 'react';
import { send } from './client';

export function TelegramLink({ linked }: { linked: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span className={linked ? 'badge green' : 'badge grey'}>{linked ? '已连接 Linked' : '未连接 Not linked'}</span>
      <button onClick={async () => { try { const r = await send<{ url: string }>('/api/me/telegram', {}); setUrl(r.url); window.open(r.url, '_blank'); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } }}>{linked ? '重新连接 Re-link' : '连接 Telegram Link Telegram'}</button>
      {linked && <button className="secondary" onClick={async () => { await send('/api/me/telegram', {}, 'DELETE'); location.reload(); }}>断开 Unlink</button>}
      {url && <span className="muted">在 Telegram 按「Start」。手机没打开的话点这里 Press Start in Telegram, or open: <a href={url} target="_blank">{url}</a>（60 分钟内有效 valid 60 min）</span>}
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </div>
  );
}

export function ToneForm({ value }: { value: string | null }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      try { await send('/api/me/settings', { toneSignoff: f.get('tone') || null }, 'PATCH'); setMsg({ ok: true, text: '已保存 Saved' }); } catch (x) { setMsg({ ok: false, text: (x as Error).message }); }
    }}>
      <label style={{ flex: 1, minWidth: 300 }}>我的语气/落款 My tone and sign-off<input name="tone" defaultValue={value ?? ''} placeholder="例如：亲切，用「亲」称呼，结尾写「—— 小美 CX Solutions」" /></label>
      <button className="secondary">保存 Save</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
    </form>
  );
}

export function WebhookSetup() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span>
      <button className="secondary" onClick={async () => { try { await send('/api/telegram/setup', {}); setMsg({ ok: true, text: '已连接 Telegram 机器人 Bot connected' }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } }}>连接机器人 Connect the bot (webhook)</button>
      {msg && <span className={msg.ok ? 'ok' : 'error'}> {msg.text}</span>}
    </span>
  );
}
