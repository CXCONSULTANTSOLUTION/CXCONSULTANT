import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { money } from '@/components/fmt';
import { ConfirmPaidButton } from '@/components/OrderActions';
import { UNCONFIRMED_SQL } from '@/server/services/money';

export const dynamic = 'force-dynamic';

type Row = { customer_id: number; customer: string; currency: 'RM' | 'RMB'; id: number; order_no: string; order_date: string; product: string | null; staff: string | null; balance_due_date: string | null; owed: string };

/** Who still owes money, per customer, with the unpaid orders under each name. Staff: own orders only. */
export default async function OwedPage({ searchParams }: { searchParams: Promise<{ cur?: string; show?: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const sp = await searchParams;
  const cur = sp.cur === 'RMB' ? 'RMB' : 'RM';
  const show = sp.show === 'unconfirmed' ? 'unconfirmed' : 'open';
  const which = show === 'unconfirmed' ? UNCONFIRMED_SQL : sql`not ${UNCONFIRMED_SQL}`;
  const scope = user.role === 'staff' ? sql`and o.staff_user_id = ${user.id}` : sql``;
  const rows = (await getDb().execute(sql`
    select c.id as customer_id, c.name as customer, o.currency, o.id, o.order_no, o.order_date::text, p.name as product, u.staff_name as staff,
           o.balance_due_date::text, (o.sell_price + o.extra_fee - coalesce(r.received, 0))::text as owed
    from orders o join customers c on c.id = o.customer_id
    left join products p on p.id = o.product_id left join users u on u.id = o.staff_user_id
    left join lateral (select sum(case when x.kind = 'refund' then -x.amount else x.amount end) as received
                       from payments x where x.order_id = o.id and x.kind <> 'reversal' and x.reversed_by_payment_id is null) r on true
    where not o.cancelled and o.currency = ${cur} and o.sell_price + o.extra_fee - coalesce(r.received, 0) > 0 and ${which} ${scope}
    order by o.order_date`)) as unknown as Row[];
  const byCustomer = new Map<number, { name: string; total: number; rows: Row[] }>();
  for (const r of rows) {
    const g = byCustomer.get(r.customer_id) ?? { name: r.customer, total: 0, rows: [] };
    g.total += Number(r.owed);
    g.rows.push(r);
    byCustomer.set(r.customer_id, g);
  }
  const groups = [...byCustomer.values()].sort((a, b) => b.total - a.total);
  const grand = groups.reduce((s, g) => s + g.total, 0);
  return (
    <>
      <h1>{show === 'open' ? '客户欠款 Owed by customer' : '旧表没有付款记录 Old sheet orders with no payment recorded'} · {cur}</h1>
      <p>
        <Link href={`/owed?cur=RM&show=${show}`}>RM</Link> · <Link href={`/owed?cur=RMB&show=${show}`}>RMB</Link> · {show === 'open'
          ? <Link href={`/owed?cur=${cur}&show=unconfirmed`}>看旧表未记录的 See old sheet orders with nothing recorded →</Link>
          : <Link href={`/owed?cur=${cur}`}>← 看真正欠款 Back to money really owed</Link>}
      </p>
      {show === 'unconfirmed' && <p className="muted">这些订单在旧表里没有填押金/支付日期，或已完成但只记了押金。多半已经付清，请确认后补记收款。These came from the old sheets with no payment filled in, or marked 已完成 with only the deposit. Most are probably paid — confirm and record the payment.</p>}
      <p>{groups.length} 位客户 customers, 合计 total <b className="warn">{money(cur, grand)}</b></p>
      <div className="tablewrap"><table>
        <thead><tr><th>客户 Customer</th><th>订单 Order</th><th>日期 Date</th><th>产品 Product</th><th>跟进 Staff</th><th>尾款到期 Due</th><th className="num">还欠 Owed</th>{show === 'unconfirmed' && user.role === 'boss' && <th />}</tr></thead>
        <tbody>
          {groups.map((g) => g.rows.map((r, i) => (
            <tr key={r.id}>
              {i === 0 && <td rowSpan={g.rows.length}><b>{g.name}</b><div className="warn">{money(cur, g.total)}</div></td>}
              <td><Link href={`/orders/${r.id}`}>{r.order_no}</Link></td><td>{r.order_date}</td><td>{r.product ?? '—'}</td><td>{r.staff ?? '—'}</td>
              <td>{r.balance_due_date ?? ''}</td><td className="num">{money(cur, r.owed)}</td>
              {show === 'unconfirmed' && user.role === 'boss' && <td><ConfirmPaidButton orderId={r.id} label={r.order_no} /></td>}
            </tr>
          )))}
        </tbody>
      </table></div>
    </>
  );
}
