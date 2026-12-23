import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { REVIEW_LISTS, reviewList, type ReviewListKey } from '@/server/services/reports';
import { money } from '@/components/fmt';
import { ConfirmOldPaid } from '@/components/ConfirmOldPaid';

export const dynamic = 'force-dynamic';

export default async function ReviewListPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ page?: string }> }) {
  const user = await requirePageUser(['boss', 'finance']);
  const key = (await params).key;
  if (!(key in REVIEW_LISTS)) notFound();
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const confirming = key === 'completed_unpaid' && user.role === 'boss';
  const size = confirming ? 100 : 50;
  const rows = await reviewList(getDb(), user, key as ReviewListKey, page, size);
  return (
    <>
      <h1>{REVIEW_LISTS[key as ReviewListKey].label}</h1>
      <p><Link href="/review">← 返回 Back</Link> · <a href={`/api/reports/review/${key}?format=csv`}>下载 CSV</a></p>
      {confirming ? <ConfirmOldPaid key={page} rows={rows.map((o) => ({ id: o.id, orderNo: o.orderNo, orderDate: o.orderDate, customer: o.customerName, product: o.productName ?? '—', staff: o.staffName ?? '—', currency: o.currency, total: o.total, balance: o.balance }))} /> : <div className="tablewrap"><table>
        <thead><tr><th>订单</th><th>日期</th><th>客户</th><th>产品</th><th>跟进</th><th>代理</th><th className="num">总额</th><th className="num">成本</th><th className="num">分成</th><th className="num">利润</th><th className="num">还欠</th></tr></thead>
        <tbody>{rows.map((o) => (
          <tr key={o.id}>
            <td><Link href={`/orders/${o.id}`}>{o.orderNo}</Link></td><td>{o.orderDate}</td><td>{o.customerName}</td><td>{o.productName ?? '—'}</td><td>{o.staffName ?? '—'}</td><td>{o.agentName ?? ''}</td>
            <td className="num">{money(o.currency, o.total)}</td><td className="num">{money(o.currency, o.cost)}</td><td className="num">{money(o.currency, o.profitShare)}</td>
            <td className={`num ${Number(o.profit) < 0 ? 'out' : ''}`}>{money(o.currency, o.profit)}</td><td className="num">{money(o.currency, o.balance)}</td>
          </tr>
        ))}</tbody>
      </table></div>}
      <div className="pager">{page > 1 && <Link href={`?page=${page - 1}`}>← 上一页</Link>}<span className="muted">第 {page} 页</span>{rows.length === size && <Link href={`?page=${page + 1}`}>下一页 →</Link>}</div>
    </>
  );
}
