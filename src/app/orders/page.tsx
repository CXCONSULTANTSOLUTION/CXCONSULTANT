import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { listOrders } from '@/server/services/orders';
import { money } from '@/components/fmt';
import { lossReason } from '@/components/why';

export const dynamic = 'force-dynamic';

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const sp = await searchParams;
  const params = Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>;
  const seesCost = user.role === 'boss' || user.role === 'finance';
  if (!seesCost) delete params.negativeProfit;
  const res = await listOrders(getDb(), user, params);
  const neg = seesCost && !!params.negativeProfit;
  const link = (p: number) => `/orders?${new URLSearchParams({ ...params, page: String(p) })}`;
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  return (
    <>
      <h1>{neg ? '亏本订单 Orders that lose money' : params.paid === 'unpaid' ? '未付清订单 Unpaid orders' : '订单 Orders'} <span className="muted">· {res.total}</span></h1>
      <form className="inline">
        <label>搜索 Search<input name="q" defaultValue={params.q} placeholder="订单号 / 客户 / 产品" /></label>
        <label>月份 Month<input type="month" name="month" defaultValue={params.month} /></label>
        <label>付款 Payment<select name="paid" defaultValue={params.paid ?? ''}><option value="">全部 All</option><option value="unpaid">未付清 Unpaid</option><option value="paid">已付清 Paid</option></select></label>
        {seesCost && <label>利润 Profit<select name="negativeProfit" defaultValue={params.negativeProfit ?? ''}><option value="">全部 All</option><option value="1">只看亏本 Loss only</option></select></label>}
        <button className="secondary">查看 Show</button>
        <Link href="/owed">按客户看欠款 Owed by customer →</Link>
      </form>
      <div className="tablewrap"><table>
        <thead><tr>
          <th>订单 Order</th><th>日期 Date</th><th>客户 Customer</th><th>产品 Product</th><th>跟进 Staff</th><th>代理 Agent</th><th>阶段 Stage</th>
          <th className="num">总额 Total</th><th className="num">已收 Received</th><th className="num">还欠 Owed</th>
          {seesCost && <><th className="num">成本 Cost</th><th className="num">分成 Share</th><th className="num">利润 Profit</th></>}
          {neg && <th>原因 Why</th>}
        </tr></thead>
        <tbody>
          {res.items.map((o) => {
            const v = orderView(o, user.role);
            return (
              <tr key={o.id}>
                <td className="nowrap"><Link href={`/orders/${o.id}`}>{o.orderNo}</Link>{o.cancelled && <> <span className="badge grey">取消</span></>}</td>
                <td className="nowrap">{o.orderDate}</td><td>{o.customerName}</td><td className="prod">{o.productName ?? '—'}</td><td>{o.staffName ?? '—'}</td><td>{o.agentName ?? ''}</td>
                <td className="nowrap">{v.stageLabel}</td>
                <td className="num">{money(o.currency, o.total)}</td>
                <td className="num">{money(o.currency, o.received)}</td>
                <td className={`num ${Number(o.balance) > 0 ? 'warn' : ''}`}>{money(o.currency, o.balance)}</td>
                {seesCost && <><td className="num">{money(o.currency, o.cost)}</td><td className="num">{money(o.currency, o.profitShare)}</td><td className={`num ${Number(o.profit) < 0 ? 'out' : ''}`}>{money(o.currency, o.profit)}</td></>}
                {neg && <td className="why">{lossReason(o)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table></div>
      <div className="pager">
        {res.page > 1 && <Link href={link(res.page - 1)}>← 上一页</Link>}
        <span className="muted">第 {res.page} / {pages} 页</span>
        {res.page < pages && <Link href={link(res.page + 1)}>下一页 →</Link>}
      </div>
    </>
  );
}
