/**
 * Boss review lists after import, and the latest reconciliation. Every money figure is kept per
 * currency (RM and RMB are never added together).
 */
import { desc, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../db/client';
import { importRuns, orders } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { forbidden } from '../http';
import { enrichOrders, getOrdersByIds } from './orders';

export const REVIEW_LISTS = {
  no_sell_price: { label: '售价为 0 / 空白 Sell price 0 or blank', where: sql`${orders.sellPrice} = 0 and not ${orders.cancelled}` },
  negative_profit: {
    label: '利润为负 Negative profit',
    where: sql`not ${orders.cancelled} and ${orders.sellPrice} > 0 and ${orders.sellPrice} + ${orders.extraFee} - ${orders.cost} - ${orders.profitShare} < 0`,
  },
  no_cost: { label: '没有填成本 No cost entered', where: sql`not ${orders.cancelled} and ${orders.cost} = 0 and ${orders.sellPrice} + ${orders.extraFee} > 0` },
  no_agent: { label: '没有代理 No agent', where: sql`${orders.agentId} is null` },
  no_staff: { label: '没有跟进人 No staff member', where: sql`${orders.staffUserId} is null` },
  no_product: { label: '没有产品 No product', where: sql`${orders.productId} is null` },
  completed_unpaid: {
    label: '已完成但尾款未记录 Completed but balance not recorded',
    where: sql`not ${orders.cancelled} and '已完成' in (${orders.importRef}->>'_progress', ${orders.importRef}->>'status', ${orders.importRef}->>'状态') and ${orders.sellPrice} + ${orders.extraFee} - coalesce((select sum(case when p.kind='refund' then -p.amount else p.amount end) from payments p where p.order_id = ${orders.id} and p.kind <> 'reversal' and p.reversed_by_payment_id is null),0) > 0`,
  },
} satisfies Record<string, { label: string; where: SQL }>;

export type ReviewListKey = keyof typeof REVIEW_LISTS;

function assertBossOrFinance(user: SessionUser) {
  if (user.role !== 'boss' && user.role !== 'finance') throw forbidden();
}

export async function reviewCounts(db: DB, user: SessionUser) {
  assertBossOrFinance(user);
  const out: { key: ReviewListKey; label: string; total: number; byCurrency: Record<string, number> }[] = [];
  for (const [key, def] of Object.entries(REVIEW_LISTS) as [ReviewListKey, (typeof REVIEW_LISTS)[ReviewListKey]][]) {
    const rows = await db.select({ currency: orders.currency, n: sql<number>`count(*)::int` }).from(orders).where(def.where).groupBy(orders.currency);
    const byCurrency = Object.fromEntries(rows.map((r) => [r.currency, r.n]));
    out.push({ key, label: def.label, total: rows.reduce((s, r) => s + r.n, 0), byCurrency });
  }
  return out;
}

export async function reviewList(db: DB, user: SessionUser, key: ReviewListKey, page = 1, pageSize = 50) {
  assertBossOrFinance(user);
  const def = REVIEW_LISTS[key];
  const ids = await db
    .select({ id: orders.id })
    .from(orders)
    .where(def.where)
    .orderBy(desc(orders.orderDate), desc(orders.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return getOrdersByIds(db, ids.map((r) => r.id));
}

export async function reviewListAll(db: DB, user: SessionUser, key: ReviewListKey) {
  assertBossOrFinance(user);
  const ids = await db.select({ id: orders.id }).from(orders).where(REVIEW_LISTS[key].where).orderBy(desc(orders.orderDate));
  return getOrdersByIds(db, ids.map((r) => r.id));
}

export async function latestImportRun(db: DB, user: SessionUser) {
  assertBossOrFinance(user);
  const [run] = await db.select().from(importRuns).orderBy(desc(importRuns.id)).limit(1);
  return run ?? null;
}

export { enrichOrders };
