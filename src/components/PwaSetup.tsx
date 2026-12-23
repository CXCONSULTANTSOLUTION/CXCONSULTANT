'use client';
import { useEffect, useState } from 'react';

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Registers the service worker (production only). */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
  return null;
}

/** "安装到手机": Android/desktop Chrome get a button; iPhone gets the Safari steps. */
export function InstallApp() {
  const [evt, setEvt] = useState<BIP | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const on = (e: Event) => { e.preventDefault(); setEvt(e as BIP); };
    window.addEventListener('beforeinstallprompt', on);
    window.addEventListener('appinstalled', () => setInstalled(true));
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  if (installed) return <p className="ok">✅ 已经装在这台设备上 Installed on this device.</p>;
  return (
    <div>
      {evt && <button onClick={async () => { await evt.prompt(); const r = await evt.userChoice; if (r.outcome === 'accepted') setInstalled(true); setEvt(null); }}>📲 安装到手机 Install the app</button>}
      {ios && (
        <ol style={{ margin: '8px 0 0' }}>
          <li>用 <b>Safari</b> 打开这个网站（微信里打开的不行）。Open this site in Safari.</li>
          <li>按下面的「分享」按钮 <b>⬆︎</b>。Tap the Share button.</li>
          <li>选「<b>添加到主屏幕 Add to Home Screen</b>」，再按「添加」。</li>
        </ol>
      )}
      {!evt && !ios && (
        <p className="muted" style={{ margin: '8px 0 0' }}>安卓：用 Chrome 打开，按右上角 ⋮ →「安装应用 / 添加到主屏幕」。电脑：Chrome 地址栏右边的安装图标。Android: Chrome ⋮ → Install app.</p>
      )}
    </div>
  );
}
