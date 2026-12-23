'use client';
import { useEffect, useState } from 'react';

/** "还有 1 小时 20 分钟" / "已逾期 5 分钟", updated every 30 seconds. */
export function Countdown({ at }: { at: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return null; // avoid a server/browser time mismatch on first render
  const ms = Date.parse(at) - now;
  const m = Math.round(Math.abs(ms) / 60_000);
  const span = m < 60 ? `${Math.max(1, m)} 分钟` : m < 1440 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分钟` : ''}` : `${Math.floor(m / 1440)} 天 ${Math.floor((m % 1440) / 60)} 小时`;
  const cls = ms < 0 ? 't-red' : ms < 2 * 3600_000 ? 't-red' : ms < 86_400_000 ? 't-amber' : 't-blue';
  return <span className={`rh-tag ${cls}`} style={{ padding: '0 6px' }}>{ms < 0 ? `已逾期 ${span}` : `还有 ${span}`}</span>;
}
