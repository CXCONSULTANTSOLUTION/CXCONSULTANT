import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { customers, moneyAccounts, orders, payments, products, settings, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { formatReceiptNo } from '../domain/numbering';
import { d, toMoney } from '../domain/money';
import { netReceived, orderTotal } from '../domain/orderMath';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { writeAudit } from './audit';
import { orderScope } from './orders';

export const recordPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  kind: z.enum(['deposit', 'balance', 'refund']),
  /** leave out for a balance payment to collect everything still owed */
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0, '金额必须大于 0 Amount must be > 0')
    .optional(),
  accountId: z.number().int().positive().nullable().optional(),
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
  let paidInFull = false;
  const created = await db.transaction(async (tx) => {
    const scope = orderScope(user);
    const [order] = await tx
      .select({ id: orders.id, cancelled: orders.cancelled, currency: orders.currency, sellPrice: orders.sellPrice, extraFee: orders.extraFee })
      .from(orders)
      .where(scope ? and(eq(orders.id, data.orderId), scope) : eq(orders.id, data.orderId))
      .for('update')
      .limit(1);
    if (!order) throw notFound();
    if (order.cancelled && data.kind !== 'refund') throw new HttpError(400, '订单已取消 Order is cancelled');
    const existing = await tx.select({ kind: payments.kind, amount: payments.amount, reversedByPaymentId: payments.reversedByPaymentId }).from(payments).where(eq(payments.orderId, order.id));
    const received = netReceived(existing);
    const owed = orderTotal(order).minus(received);
    let amount = data.amount;
    if (amount === undefined) {
      if (data.kind !== 'balance' || owed.lte(0)) throw new HttpError(400, '请填写金额 Enter an amount');
      amount = owed.toFixed(2);
    }
    if (data.kind === 'refund' ? d(amount).gt(received) : d(amount).gt(owed)) {
      throw new HttpError(400, data.kind === 'refund'
        ? `退款不能超过已收 ${order.currency} ${received.toFixed(2)} Refund is more than received`
        : `金额超过还欠的 ${order.currency} ${owed.toFixed(2)} Amount is more than what is owed`);
    }
    if (data.accountId) {
      const [acc] = await tx.select({ currency: moneyAccounts.currency, active: moneyAccounts.active }).from(moneyAccounts).where(eq(moneyAccounts.id, data.accountId)).limit(1);
      if (!acc || !acc.active) throw new HttpError(400, '账户不存在 Unknown account');
      if (acc.currency !== order.currency) throw new HttpError(400, `账户币种 ${acc.currency} 与订单 ${order.currency} 不同 Account currency must match the order`);
    }
    const receiptNo = await takeReceiptNo(tx);
    const [p] = await tx
      .insert(payments)
      .values({
        orderId: data.orderId,
        kind: data.kind,
        amount: toMoney(amount),
        accountId: data.accountId ?? null,
        method: data.method ?? null,
        reference: data.reference ?? null,
        paidOn: data.paidOn ?? todayKL(),
        receiptNo,
        slipFileId: data.slipFileId ?? null,
        createdBy: user.id,
      })
      .returning();
    await writeAudit(tx, { userId: user.id, entity: 'payment', entityId: p!.id, action: 'create', after: p, requestId });
    // paid in full: the knowledge-base answers used with this customer are "proven"
    if (data.kind !== 'refund' && d(amount).gte(owed)) {
      await (await import('./knowledge')).markProvenForOrder(tx, order.id);
      paidInFull = true;
    }
    return p!;
  });
  // live reminder to the Boss, after the payment is saved
  if (paidInFull) await (await import('./liveAlerts')).notifyPaidInFull(db, created.orderId, created.receiptNo);
  return created;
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

/** Everything a printed receipt needs. Staff: only receipts for their own orders. */
export async function getReceipt(db: DB, user: SessionUser, paymentId: number) {
  if (user.role === 'agent') throw forbidden();
  const scope = orderScope(user);
  const [row] = await db
    .select({
      payment: payments,
      orderNo: orders.orderNo,
      orderId: orders.id,
      currency: orders.currency,
      sellPrice: orders.sellPrice,
      extraFee: orders.extraFee,
      customerName: customers.name,
      passportLast4: customers.passportLast4,
      productName: products.name,
      account: moneyAccounts.name,
      staffName: users.staffName,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(products, eq(products.id, orders.productId))
    .leftJoin(moneyAccounts, eq(moneyAccounts.id, payments.accountId))
    .leftJoin(users, eq(users.id, payments.createdBy))
    .where(scope ? and(eq(payments.id, paymentId), scope) : eq(payments.id, paymentId))
    .limit(1);
  if (!row) throw notFound();
  const all = await db.select().from(payments).where(and(eq(payments.orderId, row.orderId), sql`${payments.id} <= ${paymentId}`));
  const receivedToDate = netReceived(all);
  const total = orderTotal(row);
  const [s] = await db.select({ header: settings.receiptHeader }).from(settings).limit(1);
  return {
    header: s?.header ?? 'CX Solutions',
    receiptNo: row.payment.receiptNo,
    kind: row.payment.kind,
    paidOn: row.payment.paidOn,
    amount: row.payment.amount,
    method: row.payment.method,
    account: row.account,
    reference: row.payment.reference,
    reversed: row.payment.reversedByPaymentId !== null,
    reversalOf: row.payment.reversesPaymentId,
    orderNo: row.orderNo,
    orderId: row.orderId,
    currency: row.currency,
    customerName: row.customerName,
    passportLast4: row.passportLast4,
    productName: row.productName,
    issuedBy: row.staffName,
    total: total.toFixed(2),
    receivedToDate: receivedToDate.toFixed(2),
    balanceAfter: total.minus(receivedToDate).toFixed(2),
  };
}
