import type { Metadata } from 'next';
import Link from 'next/link';
import { optionalPageUser } from '@/server/auth/page';
import { LogoutButton } from '@/components/LogoutButton';
import './globals.css';

export const metadata: Metadata = { title: 'CX Solutions', robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await optionalPageUser();
  const seesMoney = user && (user.role === 'boss' || user.role === 'finance');
  return (
    <html lang="zh">
      <body>
        {user && !user.mustChangePassword && (
          <header className="top">
            <Link href="/" className="brand">CX Solutions</Link>
            <Link href="/">首页 Dashboard</Link>
            {seesMoney && <Link href="/money">资金流水 Money</Link>}
            <Link href="/orders">订单 Orders</Link>
            <Link href="/customers">客户 Customers</Link>
            <Link href="/products">产品 Products</Link>
            {seesMoney && <Link href="/review">导入核对 Import review</Link>}
            {user.role === 'boss' && <Link href="/users">账号 Users</Link>}
            <span className="spacer" />
            <span className="muted">{user.name}</span>
            <LogoutButton />
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
