import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { optionalPageUser } from '@/server/auth/page';
import { LogoutButton } from '@/components/LogoutButton';
import { LiveBell } from '@/components/LiveBell';
import { PwaRegister } from '@/components/PwaSetup';
import { MobileMenu } from '@/components/MobileMenu';
import { getDb } from '@/server/db/client';
import { openEscalationCount } from '@/server/services/escalations';
import './globals.css';

export const metadata: Metadata = {
  title: 'CX Solutions',
  robots: { index: false, follow: false },
  applicationName: 'CX Solutions',
  appleWebApp: { capable: true, title: 'CX', statusBarStyle: 'default' },
  icons: { icon: '/favicon-48.png', apple: '/apple-touch-icon.png' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: '#FF5A36', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await optionalPageUser();
  const seesMoney = user && (user.role === 'boss' || user.role === 'finance');
  const chats = user && (user.role === 'boss' || user.role === 'staff');
  const openDecisions = user && chats && !user.mustChangePassword ? await openEscalationCount(getDb(), user) : 0;
  return (
    <html lang="zh">
      <body>
        {user && !user.mustChangePassword && (() => {
          const links: [string, React.ReactNode][] =
            user.role === 'agent'
              ? [['/agent', '我的分成 My share'], ['/agent/orders', '我的客户 My orders']]
              : ([
                  ['/', '首页 Dashboard'],
                  chats && ['/assistant', '💬 AI 回复 AI replies'],
                  chats && ['/escalations', <>{user.role === 'boss' ? '待决定 Decisions' : '上报 Escalations'}{openDecisions > 0 && <span className="badge red" style={{ marginLeft: 4 }}>{openDecisions}</span>}</>],
                  seesMoney && ['/money', '资金流水 Money'],
                  seesMoney && ['/pnl', '损益 P&L'],
                  seesMoney && ['/settlements', '结算 Settlements'],
                  ['/orders', '订单 Orders'],
                  ['/reminders', '提醒 Reminders'],
                  ['/customers', '客户 Customers'],
                  ['/products', '产品 Products'],
                  ['/exports', '导出 Export'],
                  seesMoney && ['/review', '导入核对 Import review'],
                  chats && ['/kb', '知识库 Knowledge'],
                  user.role === 'boss' && ['/users', '账号 Users'],
                ].filter(Boolean) as [string, React.ReactNode][]);
          return (
            <header className="top">
              <Link href={user.role === 'agent' ? '/agent' : '/'} className="brand"><span className="full">CX Solutions</span><span className="short">CX</span>{user.role === 'agent' ? ' · 代理' : ''}</Link>
              <nav className="nav-desk" aria-label="主菜单">{links.map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}</nav>
              <span className="spacer" />
              {chats && <LiveBell />}
              {chats && <Link href="/orders/new" className="btn new-order" style={{ color: '#fff', padding: '3px 10px' }}><span className="full">+ 新订单 New order</span><span className="short">＋</span></Link>}
              <span className="nav-desk"><Link href="/me" className="muted">{user.name} ⚙</Link></span>
              <span className="nav-desk"><LogoutButton /></span>
              <MobileMenu badge={openDecisions}>
                {links.map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}
                <Link href="/me">⚙ {user.name} · 我的设置 My settings</Link>
                <div style={{ padding: '10px 16px' }}><LogoutButton /></div>
              </MobileMenu>
            </header>
          );
        })()}
        <main>{children}</main>
        <PwaRegister />
      </body>
    </html>
  );
}
