/**
 * 损益表 Profit and loss, per month and per currency (RM and RMB never mixed).
 *  Sales side is by order date: revenue = sell + extra fee; cost of sales = cost; agent share.
 *  Gross profit = revenue − cost − agent share (same rule as each order's profit).
 *  Expenses and bonuses come from money-out records by the date they were paid.
 *  Net profit = gross profit − expenses − bonuses. Owner drawings are shown but are not an expense.
 *  Bonus pool = bonus % × gross profit, worked out separately for RM and for RMB.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { settings } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { d } from '../domain/money';
import { CURRENCIES, type Currency } from '../domain/orderMath';
import { forbidden } from '../http';

const month = z.string().regex(/^\d{4}-\d{2}$/);
export const pnlQuerySchema = z.object({ from: month.optional(), to: month.optional() });

type Dec = ReturnType<typeof d>;
export interface PnlLine {
  orders: number;
  revenue: string;
  sell: string;
  extra: string;
  cost: string;
  agentShare: string;
  grossProfit: string;
  expenses: string;
  bonus: string;
  netProfit: string;
  ownerDrawings: string;
  margin: string | null;
}

const zero = () => ({ orders: 0, sell: d(0), extra: d(0), cost: d(0), share: d(0), expenses: d(0), bonus: d(0), drawings: d(0) });
type Acc = ReturnType<typeof zero>;

function line(a: Acc): PnlLine {
  const revenue = a.sell.plus(a.extra);
  const gross = revenue.minus(a.cost).minus(a.share);
  const net = gross.minus(a.expenses).minus(a.bonus);
  return {
    orders: a.orders,
    revenue: revenue.toFixed(2),
    sell: a.sell.toFixed(2),
    extra: a.extra.toFixed(2),
    cost: a.cost.toFixed(2),
    agentShare: a.share.toFixed(2),
    grossProfit: gross.toFixed(2),
    expenses: a.expenses.toFixed(2),
    bonus: a.bonus.toFixed(2),
    netProfit: net.toFixed(2),
    ownerDrawings: a.drawings.toFixed(2),
    margin: revenue.gt(0) ? gross.div(revenue).times(100).toFixed(1) : null,
  };
}

function range(col: string, from?: string, to?: string) {
  return sql.raw(`${from ? ` and to_char(${col}, 'YYYY-MM') >= '${from}'` : ''}${to ? ` and to_char(${col}, 'YYYY-MM') <= '${to}'` : ''}`);
}

export async function profitAndLoss(db: DB, user: SessionUser, input: Record<string, unknown>) {
  if (user.role !== 'boss' && user.role !== 'finance') throw forbidden();
  const q = pnlQuerySchema.parse(input); // from/to are validated YYYY-MM, safe to inline
  const sales = (await db.execute(sql`
    select to_char(order_date, 'YYYY-MM') as m, currency, count(*)::int as n, sum(sell_price)::text as sell, sum(extra_fee)::text as extra,
           sum(cost)::text as cost, sum(profit_share)::text as share
    from orders where not cancelled ${range('order_date', q.from, q.to)} group by 1, 2`)) as unknown as { m: string; currency: Currency; n: number; sell: string; extra: string; cost: string; share: string }[];
  const outs = (await db.execute(sql`
    select to_char(paid_on, 'YYYY-MM') as m, currency, kind, coalesce(category, '') as category, sum(amount)::text as amt
    from payouts where reverses_payout_id is null and reversed_by_payout_id is null and kind in ('expense', 'bonus', 'owner_drawing')
    ${range('paid_on', q.from, q.to)} group by 1, 2, 3, 4`)) as unknown as { m: string; currency: Currency; kind: string; category: string; amt: string }[];

  const months = new Map<string, Record<Currency, Acc>>();
  const at = (m: string) => {
    let r = months.get(m);
    if (!r) months.set(m, (r = { RM: zero(), RMB: zero() }));
    return r;
  };
  const total = { RM: zero(), RMB: zero() };
  const expenseByCat = new Map<string, Record<Currency, Dec>>();
  for (const s of sales) {
    for (const a of [at(s.m)[s.currency], total[s.currency]]) {
      a.orders += s.n;
      a.sell = a.sell.plus(s.sell);
      a.extra = a.extra.plus(s.extra);
      a.cost = a.cost.plus(s.cost);
      a.share = a.share.plus(s.share);
    }
  }
  for (const o of outs) {
    for (const a of [at(o.m)[o.currency], total[o.currency]]) {
      if (o.kind === 'expense') a.expenses = a.expenses.plus(o.amt);
      else if (o.kind === 'bonus') a.bonus = a.bonus.plus(o.amt);
      else a.drawings = a.drawings.plus(o.amt);
    }
    if (o.kind === 'expense') {
      const k = o.category || '其他 Other';
      const r = expenseByCat.get(k) ?? { RM: d(0), RMB: d(0) };
      r[o.currency] = r[o.currency].plus(o.amt);
      expenseByCat.set(k, r);
    }
  }

  const [s] = await db.select({ pct: settings.bonusPoolPercent }).from(settings).limit(1);
  const pct = d(s?.pct ?? 10);
  const byStaff = (await db.execute(sql`
    select coalesce(u.staff_name, '未分配 Unassigned') as staff, o.currency, count(*)::int as n,
           sum(o.sell_price + o.extra_fee)::text as revenue, sum(o.sell_price + o.extra_fee - o.cost - o.profit_share)::text as gross
    from orders o left join users u on u.id = o.staff_user_id
    where not o.cancelled ${range('o.order_date', q.from, q.to)} group by 1, 2 order by 1`)) as unknown as { staff: string; currency: Currency; n: number; revenue: string; gross: string }[];
  const byProduct = (await db.execute(sql`
    select coalesce(p.name, '未选产品 No product') as product, o.currency, count(*)::int as n,
           sum(o.sell_price + o.extra_fee)::text as revenue, sum(o.sell_price + o.extra_fee - o.cost - o.profit_share)::text as gross
    from orders o left join products p on p.id = o.product_id
    where not o.cancelled ${range('o.order_date', q.from, q.to)} group by 1, 2 order by sum(o.sell_price + o.extra_fee - o.cost - o.profit_share) desc`)) as unknown as { product: string; currency: Currency; n: number; revenue: string; gross: string }[];

  const staffRows = new Map<string, Record<Currency, { orders: number; revenue: string; grossProfit: string; bonusPool: string }>>();
  for (const r of byStaff) {
    const row = staffRows.get(r.staff) ?? { RM: { orders: 0, revenue: '0.00', grossProfit: '0.00', bonusPool: '0.00' }, RMB: { orders: 0, revenue: '0.00', grossProfit: '0.00', bonusPool: '0.00' } };
    const g = d(r.gross);
    row[r.currency] = { orders: r.n, revenue: d(r.revenue).toFixed(2), grossProfit: g.toFixed(2), bonusPool: (g.gt(0) ? g.times(pct).div(100) : d(0)).toFixed(2) };
    staffRows.set(r.staff, row);
  }

  return {
    from: q.from ?? null,
    to: q.to ?? null,
    bonusPercent: pct.toFixed(2),
    months: [...months.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([m, v]) => ({ month: m, RM: line(v.RM), RMB: line(v.RMB) })),
    total: Object.fromEntries(CURRENCIES.map((c) => [c, line(total[c])])) as Record<Currency, PnlLine>,
    expenses: [...expenseByCat.entries()].map(([category, v]) => ({ category, RM: v.RM.toFixed(2), RMB: v.RMB.toFixed(2) })),
    byStaff: [...staffRows.entries()].map(([staff, v]) => ({ staff, ...v })),
    byProduct: byProduct.map((r) => ({ product: r.product, currency: r.currency, orders: r.n, revenue: d(r.revenue).toFixed(2), grossProfit: d(r.gross).toFixed(2) })),
  };
}

