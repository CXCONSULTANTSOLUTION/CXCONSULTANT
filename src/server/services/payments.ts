import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { orders, payments } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { formatReceiptNo } from '../domain/numbering';
import { toMoney } from '../domain/money';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { writeAudit } from './audit';
import { orderScope } from './orders';

export const recordPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  kind: z.enum(['deposit', 'balance', 'refund']),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0, '金额必须大于 0 Amount must be > 0'),
  method: z.string().trim().max(100).nullable().optional(),
  reference: z.string().trim().max(200).nullable().optional(),
  paidOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  slipFileId: z.number().int().positive().nullable().optional(),
});

/**
 * Gap-free receipt number: the single counter row is incremented inside the payment's
 * transaction. Concurrent payments wait on the row lock; a rolled-back payment also rolls
 * back its number, so issued receipts never have gaps.
 */
export async function takeReceiptNo(tx: DbOrTx): Promise<string> {
  const rows = (await tx.execute(sql`update receipt_counter set last_no = last_no + 1 where id = 1 returning last_no`)) as unknown as {
    last_no: number;
  }[];
  return formatReceiptNo(Number(rows[0]!.last_no));
}

/** Staff record deposits and balance payments on their own orders. Refunds are Boss-only. */
export async function recordPayment(db: DB, user: SessionUser, input: z.input<typeof recordPaymentSchema>, requestId?: string) {
  const data = recordPaymentSchema.parse(input);
  if (user.role === 'finance' || user.role === 'agent') throw forbidden();
  if (data.kind === 'refund' && user.role !== 'boss') {
    throw new HttpError(403, '员工不能直接记录退款，请申请退款 Staff must request a refund instead');
  }
  return db.transaction(async (tx) => {
    const scope = orderScope(user);
    const [order] = await tx
      .select({ id: orders.id, cancelled: orders.cancelled })
      .from(orders)
      .where(scope ? and(eq(orders.id, data.orderId), scope) : eq(orders.id, data.orderId))
      .for('update')
      .limit(1);
    if (!order) throw notFound();
    if (order.cancelled && data.kind !== 'refund') throw new HttpError(400, '订单已取消 Order is cancelled');
    const receiptNo = await takeReceiptNo(tx);
    const [p] = await tx
      .insert(payments)
      .values({
        orderId: data.orderId,
        kind: data.kind,
        amount: toMoney(data.amount),
        method: data.method ?? null,
        reference: data.reference ?? null,
        paidOn: data.paidOn ?? todayKL(),
        receiptNo,
        slipFileId: data.slipFileId ?? null,
        createdBy: user.id,
      })
      .returning();
    await writeAudit(tx, { userId: user.id, entity: 'payment', entityId: p!.id, action: 'create', after: p, requestId });
    return p!;
  });
}

/** Boss-only: cancel a wrong payment with a reversal record and a reason. */
export async function reversePayment(db: DB, user: SessionUser, paymentId: number, reason: string, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const why = z.string().trim().min(3).max(500).parse(reason);
  return db.transaction(async (tx) => {
    const [orig] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update').limit(1);
    if (!orig) throw notFound();
    if (orig.kind === 'reversal' || orig.reversedByPaymentId) throw new HttpError(400, '这笔已冲销 Already reversed');
    const receiptNo = await takeReceiptNo(tx);
    const [rev] = await tx
      .insert(payments)
      .values({
        orderId: orig.orderId,
        kind: 'reversal',
        amount: orig.amount,
        method: orig.method,
        paidOn: todayKL(),
        receiptNo,
        reversesPaymentId: orig.id,
        reversalReason: why,
        createdBy: user.id,
      })
      .returning();
    await tx.update(payments).set({ reversedByPaymentId: rev!.id }).where(eq(payments.id, orig.id));
    await writeAudit(tx, { userId: user.id, entity: 'payment', entityId: orig.id, action: 'reverse', before: orig, after: rev, requestId });
    return rev!;
  });
}

export async function listPaymentsForOrder(db: DbOrTx, orderId: number) {
  return db.select().from(payments).where(eq(payments.orderId, orderId)).orderBy(asc(payments.id));
}
