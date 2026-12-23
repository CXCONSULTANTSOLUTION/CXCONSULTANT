import type { Metadata } from 'next';
import Link from 'next/link';
import { optionalPageUser } from '@/server/auth/page';
import { LogoutButton } from '@/components/LogoutButton';
import { LiveBell } from '@/components/LiveBell';
import { getDb } from '@/server/db/client';
import { openEscalationCount } from '@/server/services/escalations';
import './globals.css';

export const metadata: Metadata = { title: 'CX Solutions', robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await optionalPageUser();
  const seesMoney = user && (user.role === 'boss' || user.role === 'finance');
  const chats = user && (user.role === 'boss' || user.role === 'staff');
  const openDecisions = user && chats && !user.mustChangePassword ? await openEscalationCount(getDb(), user) : 0;
  return (
    <html lang="zh">
      <body>
        {user && !user.mustChangePassword && user.role === 'agent' && (
          <header className="top">
            <Link href="/agent" className="brand">CX Solutions · 代理 Agent</Link>
            <Link href="/agent">我的分成 My share</Link>
            <Link href="/agent/orders">我的客户 My orders</Link>
            <span className="spacer" />
            <Link href="/me" className="muted">{user.name} ⚙</Link>
            <LogoutButton />
          </header>
        )}
        {user && !user.mustChangePassword && user.role !== 'agent' && (
          <header className="top">
            <Link href="/" className="brand">CX Solutions</Link>
            <Link href="/">首页 Dashboard</Link>
            {chats && <Link href="/assistant">💬 AI 回复 AI replies</Link>}
            {chats && <Link href="/escalations">{user.role === 'boss' ? '待决定 Decisions' : '上报 Escalations'}{openDecisions > 0 && <span className="badge red" style={{ marginLeft: 4 }}>{openDecisions}</span>}</Link>}
            {seesMoney && <Link href="/money">资金流水 Money</Link>}
            {seesMoney && <Link href="/pnl">损益 P&amp;L</Link>}
            {seesMoney && <Link href="/settlements">结算 Settlements</Link>}
            <Link href="/orders">订单 Orders</Link>
            <Link href="/reminders">提醒 Reminders</Link>
            <Link href="/customers">客户 Customers</Link>
            <Link href="/products">产品 Products</Link>
            <Link href="/exports">导出 Export</Link>
            {seesMoney && <Link href="/review">导入核对 Import review</Link>}
            {chats && <Link href="/kb">知识库 Knowledge</Link>}
            {user.role === 'boss' && <Link href="/users">账号 Users</Link>}
            <span className="spacer" />
            {chats && <LiveBell />}
            {user.role !== 'finance' && <Link href="/orders/new" className="btn" style={{ color: '#fff', padding: '3px 10px' }}>+ 新订单 New order</Link>}
            <Link href="/me" className="muted">{user.name} ⚙</Link>
            <LogoutButton />
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
