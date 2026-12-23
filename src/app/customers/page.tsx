import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listCustomers } from '@/server/services/catalog';

export const dynamic = 'force-dynamic';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const sp = await searchParams;
  const q = sp.q?.slice(0, 100) || undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const items = await listCustomers(getDb(), user, { q, page });
  return (
    <>
      <h1>客户 Customers</h1>
      <form className="inline"><label>搜索 Search<input name="q" defaultValue={q} /></label><button className="secondary">查看</button></form>
      <div className="tablewrap"><table>
        <thead><tr><th>名字 Name</th><th>护照尾号 Passport (last 4)</th><th>电话 Phone</th><th>国籍</th><th className="num">年龄 Age</th><th>所在地 Location</th></tr></thead>
        <tbody>{items.map((c) => {
          const r = c as Record<string, unknown>;
          return <tr key={String(r.id)}><td>{String(r.name)}</td><td>{r.passportLast4 ? `…${String(r.passportLast4)}` : ''}</td><td>{String(r.phone ?? '')}</td><td>{String(r.nationality ?? '')}</td><td className="num">{String(r.age ?? '')}</td><td>{String(r.location ?? '')}</td></tr>;
        })}</tbody>
      </table></div>
      <div className="pager">{page > 1 && <a href={`?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}>← 上一页</a>}<span className="muted">第 {page} 页</span>{items.length === 50 && <a href={`?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}>下一页 →</a>}</div>
    </>
  );
}
