'use client';
/**
 * 🔔 Live bell: what needs doing now (submissions within 24 h or late, collections due, follow-ups,
 * overdue decisions). Refreshes every minute and when the tab comes back into view; can show a
 * desktop notification for anything new while the app is open.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Countdown } from './Countdown';

type Item = { key: string; kind: string; title: string; detail: string; at: string | null; overdue: boolean; href: string };
const SEEN = 'cx-live-seen';

export function LiveBell() {
  const [items, setItems] = useState<Item[]>([]);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [perm, setPerm] = useState<string>('default');
  const first = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/live', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      const data = (await r.json()) as { items: Item[]; count: number };
      setItems(data.items);
      setCount(data.count);
      // desktop notification for items not seen before (not on the first load of the page)
      const seen = new Set<string>(JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[]);
      const fresh = data.items.filter((i) => !seen.has(i.key));
      if (!first.current && fresh.length && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        for (const i of fresh.slice(0, 3)) new Notification(i.title, { body: i.detail, tag: i.key });
      }
      first.current = false;
      localStorage.setItem(SEEN, JSON.stringify(data.items.map((i) => i.key).slice(0, 200)));
    } catch { /* offline: try again next minute */ }
  }, []);

  useEffect(() => {
    if (typeof Notification !== 'undefined') setPerm(Notification.permission);
    void load();
    const t = setInterval(load, 60_000);
    const vis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  const overdue = items.filter((i) => i.overdue).length;
  return (
    <span style={{ position: 'relative' }}>
      <button className="secondary" aria-label={`提醒 ${count}`} onClick={() => setOpen(!open)} style={{ minHeight: 36, padding: '0 10px', gap: 6 }}>
        🔔{count > 0 && <span style={{ background: overdue ? 'var(--red)' : 'var(--coral)', color: '#fff', fontWeight: 800, fontSize: 12, padding: '0 6px', minWidth: 20, textAlign: 'center' }}>{count}</span>}
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 'min(420px, 92vw)', maxHeight: '70vh', overflowY: 'auto', background: '#fff', border: '1px solid var(--hard)', zIndex: 50, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}>
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--hard)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <b>现在要做 Now · {count}</b>
            {perm !== 'granted' && typeof Notification !== 'undefined' && (
              <button className="secondary" style={{ minHeight: 30, fontSize: 12, padding: '0 8px' }} onClick={async () => setPerm(await Notification.requestPermission())}>开启桌面通知 Desktop alerts</button>
            )}
          </div>
          {items.length === 0 && <div style={{ padding: 14 }} className="muted">现在没有要做的 Nothing due right now 🎉</div>}
          {items.map((i) => (
            <a key={i.key} href={i.href} style={{ display: 'block', padding: '10px 12px', borderBottom: '1px solid var(--line)', textDecoration: 'none', color: 'var(--ink)' }}>
              <div style={{ fontWeight: 700 }}>{i.title}</div>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                {i.at ? <Countdown at={i.at} /> : i.overdue ? <span className="rh-tag t-red" style={{ padding: '0 6px' }}>已逾期</span> : null} {i.detail}
              </div>
            </a>
          ))}
          <a href="/reminders" style={{ display: 'block', padding: 10, textAlign: 'center', fontWeight: 700 }}>全部提醒 All reminders →</a>
        </div>
      )}
    </span>
  );
}
