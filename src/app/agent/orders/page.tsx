import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { agentOrders } from '@/server/services/agentPortal';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

export default async function AgentOrders({ searchParams }: { searchParams: Promise<{ month?: string; page?: string }> }) {
  const user = await requirePageUser(['agent']);
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const r = await agentOrders(getDb(), user, { month, page });
  const pages = Math.max(1, Math.ceil(r.total / 100));
  return (
    <>
      <h1>我介绍的客户 My referred orders · {r.agent.name}</h1>
      <form className="inline">
        <label>月份 Month<input name="month" type="month" defaultValue={month ?? ''} /></label>
        <button className="secondary">看 Show</button>
        {month && <Link href="/agent/orders">全部 All</Link>}
      </form>
      <div className="tablewrap"><table>
        <thead><tr><th>订单 Order</th><th>日期 Date</th><th>客户 Customer</th><th>产品 Product</th><th>进度 Stage</th><th>客户付款 Customer paid</th><th className="num">你的分成 Your share</th></tr></thead>
        <tbody>
          {r.items.length === 0 && <tr><td colSpan={7} className="muted">没有 None</td></tr>}
          {r.items.map((o) => (
            <tr key={o.id} style={o.cancelled ? { opacity: 0.5 } : undefined}>
              <td className="nowrap">{o.orderNo}</td><td className="nowrap">{o.orderDate}</td><td>{o.customer}</td><td className="prod">{o.product ?? ''}</td>
              <td className="nowrap">{o.cancelled ? <span className="badge grey">已取消 Cancelled</span> : o.stageLabel}</td>
              <td>{o.cancelled ? '' : o.customerPaid ? <span className="badge green">已付清 Paid</span> : <span className="badge">未付清 Not yet</span>}</td>
              <td className="num">{Number(o.share) > 0 ? money(o.currency, o.share) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="pager">
        {page > 1 && <Link href={`/agent/orders?page=${page - 1}${month ? `&month=${month}` : ''}`}>← 上一页</Link>}
        <span className="muted">{page} / {pages} · {r.total} 单 orders</span>
        {page < pages && <Link href={`/agent/orders?page=${page + 1}${month ? `&month=${month}` : ''}`}>下一页 →</Link>}
      </div>
    </>
  );
}
