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

type Prefs = { submit: boolean; collect: boolean; follow: boolean; paid: boolean; quietStart: string; quietEnd: string };

/** Which live alerts this person gets on Telegram, and quiet hours. */
export function AlertPrefsForm({ value, isBoss }: { value: Prefs; isBoss: boolean }) {
  const [p, setP] = useState<Prefs>(value);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const box = (k: 'submit' | 'collect' | 'follow' | 'paid', label: string) => (
    <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8, color: 'var(--ink)', fontSize: 14 }}>
      <input type="checkbox" checked={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.checked })} style={{ width: 18, height: 18, minHeight: 0, accentColor: '#FF5A36' }} />{label}
    </label>
  );
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { await send('/api/me/settings', { alertPrefs: p }, 'PATCH'); setMsg({ ok: true, text: '已保存 Saved' }); } catch (x) { setMsg({ ok: false, text: (x as Error).message }); } }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {box('submit', '📮 递交时间：24 小时前、2 小时前、逾期 Submissions due / late')}
        {box('collect', '💰 尾款今天到期、昨天到期没收 Balances due today / yesterday')}
        {box('follow', '📞 今天要跟进 Follow-ups due today')}
        {isBoss && box('paid', '✅ 客户付清（马上通知）Customer paid in full')}
      </div>
      <div className="inline" style={{ marginTop: 10 }}>
        <label>安静时间从 Quiet from<input type="time" value={p.quietStart} onChange={(e) => setP({ ...p, quietStart: e.target.value })} /></label>
        <label>到 Until<input type="time" value={p.quietEnd} onChange={(e) => setP({ ...p, quietEnd: e.target.value })} /></label>
        <button className="secondary">保存 Save</button>
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
      </div>
      <div className="muted" style={{ fontSize: 12 }}>安静时间内不发提醒，时间过了再发。Alerts wait until quiet hours end.</div>
    </form>
  );
}
