/**
 * Completed orders from the old system whose balance was never recorded. Only the Boss knows which
 * were really paid, so nothing is assumed: the Boss ticks them and the missing balance is recorded.
 */
import { and, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { orders, payments } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { toMoney } from '../domain/money';
import { netReceived, orderTotal } from '../domain/orderMath';
import { oldPaidReceiptNo } from '../domain/numbering';
import { forbidden } from '../http';
import { writeAudit } from './audit';
import { REVIEW_LISTS } from './reports';

export const confirmOldSchema = z.object({ orderIds: z.array(z.number().int().positive()).min(1).max(500) });

/**
 * One balance payment per order for everything still owed. The real date is not known, so the order
 * date is used (today would put years of old money into this month) and the method says so.
 * No receipt number from the CXR series, no "paid in full" alerts. A mistake is reversed as usual.
 */
export async function confirmOldOrdersPaid(db: DB, user: SessionUser, input: unknown, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const ids = [...new Set(confirmOldSchema.parse(input).orderIds)];
  return db.transaction(async (tx) => {
    // lock first, then check again: an order paid or changed meanwhile is left alone
    await tx.execute(sql`select id from orders where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) order by id for update`);
    const list = await tx.select().from(orders).where(and(inArray(orders.id, ids), REVIEW_LISTS.completed_unpaid.where));
    const existing = list.length ? await tx.select().from(payments).where(inArray(payments.orderId, list.map((o) => o.id))) : [];
    const totals = { RM: 0, RMB: 0 };
    for (const o of list) {
      const before = existing.filter((p) => p.orderId === o.id);
      const owed = orderTotal(o).minus(netReceived(before));
      const [p] = await tx
        .insert(payments)
        .values({
          orderId: o.id,
          kind: 'balance',
          amount: toMoney(owed),
          method: '旧单补记，日期不详 Old order, date not known',
          paidOn: o.orderDate,
          receiptNo: oldPaidReceiptNo(o.orderNo, before.map((x) => x.receiptNo)),
          source: 'import',
          createdBy: user.id,
        })
        .returning();
      totals[o.currency] += Math.round(owed.toNumber() * 100);
      await writeAudit(tx, { userId: user.id, entity: 'payment', entityId: p!.id, action: 'confirm_old_paid', after: p, requestId });
    }
    return { confirmed: list.length, skipped: ids.length - list.length, RM: (totals.RM / 100).toFixed(2), RMB: (totals.RMB / 100).toFixed(2) };
  });
}
