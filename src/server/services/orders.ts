import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { agents, customers, escalations, orders, products, settings, suppliers, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { canSeeCost } from '../auth/api';
import { orderSaveTriggers, type EscalationKind } from '../domain/escalationRules';
import { d, toMoney } from '../domain/money';
import { sensitiveTopics } from '../domain/sensitive';
import { formatOrderNo } from '../domain/numbering';
import { orderProfit } from '../domain/orderMath';
import { DELIVERY_STAGE, isValidStage } from '../domain/stages';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import type { OrderRow } from '../dto/views';
import { writeAudit } from './audit';

const moneyStr = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^-?\d{1,10}(\.\d{1,2})?$/.test(v), '金额格式错误 Invalid amount');
const nonNegMoney = moneyStr.refine((v) => !v.startsWith('-'), '金额不能为负 Amount cannot be negative');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** 'YYYY-MM-DDTHH:mm' as typed in Kuala Lumpur → the exact moment */
const klDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, '时间格式不对 Invalid date/time').transform((v) => new Date(`${v}:00+08:00`));

const applicationNo = z.string().trim().max(60).nullable().optional();

export const createOrderSchema = z.object({
  customerId: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  staffUserId: z.number().int().positive().nullable().optional(),
  agentId: z.number().int().positive().nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  currency: z.enum(['RM', 'RMB']).default('RM'),
  sellPrice: nonNegMoney.default('0'),
  extraFee: moneyStr.default('0'),
  cost: nonNegMoney.optional(),
  profitShare: nonNegMoney.optional(),
  stage: z.number().int().refine(isValidStage).default(0),
  orderDate: isoDate.optional(),
  followUpDate: isoDate.nullable().optional(),
  balanceDueDate: isoDate.nullable().optional(),
  submitBy: klDateTime.nullable().optional(),
  applicationNo: applicationNo,
  notes: z.string().max(2000).nullable().optional(),
});

/** Next order number from the order_no_seq sequence (never reused, safe under concurrency). */
export async function nextOrderNo(db: DbOrTx, orderDate: string): Promise<string> {
  const rows = await db.execute<{ n: string }>(sql`select nextval('order_no_seq')::text as n`);
  const n = Number((rows as unknown as { n: string }[])[0]!.n);
  return formatOrderNo(orderDate, n);
}

export async function createOrder(db: DB, user: SessionUser, input: z.input<typeof createOrderSchema>, requestId?: string) {
  const data = createOrderSchema.parse(input);
  if (user.role === 'finance' || user.role === 'agent') throw forbidden();
  const isStaff = user.role === 'staff';
  if (isStaff && (data.cost !== undefined || data.profitShare !== undefined)) throw forbidden();
  const staffUserId = isStaff ? user.id : (data.staffUserId ?? null);
  const orderDate = data.orderDate ?? todayKL();

  const order = await db.transaction(async (tx) => {
    const [cust] = await tx.select({ id: customers.id, owner: customers.ownerUserId }).from(customers).where(eq(customers.id, data.customerId)).limit(1);
    if (!cust) throw new HttpError(400, '客户不存在 Unknown customer');
    if (isStaff && cust.owner !== null && cust.owner !== user.id) throw forbidden();

    const product = data.productId
      ? (await tx.select().from(products).where(eq(products.id, data.productId)).limit(1))[0]
      : undefined;
    if (data.productId && !product) throw new HttpError(400, '产品不存在 Unknown product');

    const orderNo = await nextOrderNo(tx, orderDate);
    const [row] = await tx
      .insert(orders)
      .values({
        orderNo,
        customerId: data.customerId,
        productId: data.productId ?? null,
        staffUserId,
        agentId: data.agentId ?? null,
        supplierId: data.supplierId ?? null,
        currency: data.currency,
        sellPrice: toMoney(data.sellPrice),
        extraFee: toMoney(data.extraFee),
        cost: toMoney(data.cost ?? 0),
        profitShare: toMoney(data.profitShare ?? 0),
        stage: data.stage,
        orderDate,
        followUpDate: data.followUpDate ?? null,
        balanceDueDate: data.balanceDueDate ?? null,
        submitBy: data.submitBy ?? null,
        applicationNo: data.applicationNo || null,
        notes: data.notes ?? null,
        source: 'app',
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const order = row!;
    await writeAudit(tx, { userId: user.id, entity: 'order', entityId: order.id, action: 'create', after: order, requestId });
    const raised = await raiseOrderEscalations(tx, order.id, user.id, requestId);
    // the document checklist starts from the product's list
    if (order.productId) await (await import('./documents')).seedFromProduct(tx, order.id);
    return Object.assign(order, { raisedEscalationIds: raised.map((e) => e.id) });
  });
  await notifyRaised(db, order.raisedEscalationIds);
  return order;
}

/** Telegram the Boss about escalations raised by a save (after the transaction has committed). */
async function notifyRaised(db: DB, ids: number[]) {
  if (!ids.length) return;
  const { notifyBossOfEscalations } = await import('./escalations');
  await notifyBossOfEscalations(db, ids);
}

/** Automatic escalations on order save; never duplicates an open one of the same kind. */
export async function raiseOrderEscalations(tx: DbOrTx, orderId: number, byUserId: number | null, requestId?: string, unchanged: { product?: boolean; notes?: boolean } = {}) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) return [];
  const product = o.productId ? (await tx.select().from(products).where(eq(products.id, o.productId)).limit(1))[0] : undefined;
  const [s] = await tx.select().from(settings).limit(1);
  const open = await tx
    .select({ kind: escalations.kind })
    .from(escalations)
    .where(and(eq(escalations.orderId, orderId), eq(escalations.status, 'open')));
  const triggered = orderSaveTriggers({
    order: o,
    product: product ? { status: product.status, approvedPrice: product.approvedPrice, currency: product.currency } : null,
    staffDiscountLimit: o.currency === 'RMB' ? (s?.staffDiscountLimitRmb ?? '400') : (s?.staffDiscountLimitRm ?? '200'),
    // compliance and sensitive cases are asked once per product/notes, not again on every later edit of the order
    openKinds: new Set([...open.map((r) => r.kind as EscalationKind), ...(unchanged.product ? (['compliance'] as const) : [])]),
    sensitive: sensitiveTopics(unchanged.product ? null : product?.name, unchanged.notes ? null : o.notes),
  });
  const created = [];
  for (const t of triggered) {
    const [e] = await tx
      .insert(escalations)
      .values({ orderId, kind: t.kind, reason: t.reason, ask: t.ask, amount: t.amount ?? null, createdBy: byUserId })
      .onConflictDoNothing()
      .returning();
    if (e) {
      created.push(e);
      await writeAudit(tx, { userId: byUserId, entity: 'escalation', entityId: e.id, action: 'auto_create', after: e, requestId });
    }
  }
  return created;
}

export const listOrdersSchema = z.object({
  q: z.string().trim().max(100).optional(),
  stage: z.coerce.number().int().min(0).max(11).optional(),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  paid: z.enum(['paid', 'unpaid']).optional(),
  negativeProfit: z
    .enum(['1', 'true'])
    .optional()
    .transform((v) => v !== undefined),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const staffUser = alias(users, 'staff_user');

/** received = deposits + balance − refunds, ignoring reversed payments and reversal records */
const receivedSql = sql<string>`coalesce((
  select sum(case when p.kind = 'refund' then -p.amount else p.amount end)
  from payments p
  where p.order_id = ${orders.id} and p.kind <> 'reversal' and p.reversed_by_payment_id is null
), 0)::numeric(12,2)::text`;

/** Visibility rule: staff see only orders where they are the staff member. */
export function orderScope(user: SessionUser): SQL | undefined {
  if (user.role === 'boss' || user.role === 'finance') return undefined;
  if (user.role === 'staff') return eq(orders.staffUserId, user.id);
  return sql`false`;
}

async function selectOrders(db: DbOrTx, where: SQL | undefined, opts: { limit?: number; offset?: number; order?: 'date' | 'id' | 'loss' } = {}) {
  const q = db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      customerId: orders.customerId,
      customerName: customers.name,
      passportLast4: customers.passportLast4,
      productId: orders.productId,
      productName: products.name,
      staffUserId: orders.staffUserId,
      staffName: staffUser.staffName,
      agentName: agents.name,
      supplierName: suppliers.name,
      currency: orders.currency,
      sellPrice: orders.sellPrice,
      extraFee: orders.extraFee,
      cost: orders.cost,
      profitShare: orders.profitShare,
      stage: orders.stage,
      orderDate: orders.orderDate,
      followUpDate: orders.followUpDate,
      balanceDueDate: orders.balanceDueDate,
      submitBy: orders.submitBy,
      applicationNo: orders.applicationNo,
      expectedDeliveryDate: orders.expectedDeliveryDate,
      deliveredAt: orders.deliveredAt,
      paymentConfirmedAt: orders.paymentConfirmedAt,
      paymentRef: orders.paymentRef,
      notes: orders.notes,
      cancelled: orders.cancelled,
      source: orders.source,
      received: receivedSql,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(products, eq(products.id, orders.productId))
    .leftJoin(staffUser, eq(staffUser.id, orders.staffUserId))
    .leftJoin(agents, eq(agents.id, orders.agentId))
    .leftJoin(suppliers, eq(suppliers.id, orders.supplierId))
    .where(where)
    .orderBy(
      opts.order === 'id' ? asc(orders.id) : opts.order === 'loss' ? sql`${orders.sellPrice} + ${orders.extraFee} - ${orders.cost} - ${orders.profitShare}` : desc(orders.orderDate),
      desc(orders.id),
    )
    .$dynamic();
  if (opts.limit) q.limit(opts.limit);
  if (opts.offset) q.offset(opts.offset);
  return q;
}

export function enrichOrders(rows: Awaited<ReturnType<typeof selectOrders>>): OrderRow[] {
  return rows.map((r) => {
    const total = d(r.sellPrice).plus(d(r.extraFee));
    const balance = r.cancelled ? d(0) : total.minus(d(r.received));
    return {
      ...r,
      submitBy: r.submitBy ? r.submitBy.toISOString() : null,
      deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
      paymentConfirmedAt: r.paymentConfirmedAt ? r.paymentConfirmedAt.toISOString() : null,
      total: total.toFixed(2),
      balance: balance.toFixed(2),
      paid: !r.cancelled && total.greaterThan(0) && balance.lessThanOrEqualTo(0),
      profit: orderProfit(r),
    };
  });
}

export async function listOrders(db: DB, user: SessionUser, input: Record<string, unknown>) {
  const f = listOrdersSchema.parse(input);
  const conds: SQL[] = [];
  const scope = orderScope(user);
  if (scope) conds.push(scope);
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    conds.push(
      sql`(${customers.name} ilike ${like} or ${orders.orderNo} ilike ${like} or ${orders.applicationNo} ilike ${like} or ${products.name} ilike ${like} or ${agents.name} ilike ${like} or ${staffUser.staffName} ilike ${like})`,
    );
  }
  if (f.stage !== undefined) conds.push(eq(orders.stage, f.stage));
  if (f.month) conds.push(sql`to_char(${orders.orderDate}, 'YYYY-MM') = ${f.month}`);
  const totalSql = sql`(${orders.sellPrice} + ${orders.extraFee})`;
  if (f.paid === 'paid') conds.push(sql`not ${orders.cancelled} and ${totalSql} > 0 and ${totalSql} - ${receivedSql}::numeric <= 0`);
  if (f.paid === 'unpaid') conds.push(sql`not ${orders.cancelled} and (${totalSql} <= 0 or ${totalSql} - ${receivedSql}::numeric > 0)`);
  if (f.negativeProfit) {
    if (!canSeeCost(user)) throw forbidden();
    conds.push(sql`not ${orders.cancelled} and ${orders.sellPrice} > 0 and ${totalSql} - ${orders.cost} - ${orders.profitShare} < 0`);
  }
  const where = conds.length ? and(...conds) : undefined;
  const rows = await selectOrders(db, where, { limit: f.pageSize, offset: (f.page - 1) * f.pageSize, order: f.negativeProfit ? 'loss' : 'date' });
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(products, eq(products.id, orders.productId))
    .leftJoin(staffUser, eq(staffUser.id, orders.staffUserId))
    .leftJoin(agents, eq(agents.id, orders.agentId))
    .where(where)) as [{ n: number }];
  return { items: enrichOrders(rows), total: n, page: f.page, pageSize: f.pageSize };
}

export async function getOrder(db: DbOrTx, user: SessionUser, id: number): Promise<OrderRow> {
  const scope = orderScope(user);
  const rows = await selectOrders(db, scope ? and(eq(orders.id, id), scope) : eq(orders.id, id));
  // same answer whether the order is missing or belongs to someone else
  if (!rows[0]) throw notFound();
  return enrichOrders(rows)[0]!;
}

export async function getOrdersByIds(db: DbOrTx, ids: number[]): Promise<OrderRow[]> {
  if (!ids.length) return [];
  return enrichOrders(await selectOrders(db, inArray(orders.id, ids)));
}

/** Fields staff may change on their own orders. Cost, agent share, owner and cancellation are Boss-only. */
export const updateOrderSchema = z.object({
  productId: z.number().int().positive().nullable().optional(),
  agentId: z.number().int().positive().nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  sellPrice: nonNegMoney.optional(),
  extraFee: moneyStr.optional(),
  stage: z.number().int().refine(isValidStage).optional(),
  followUpDate: isoDate.nullable().optional(),
  balanceDueDate: isoDate.nullable().optional(),
  submitBy: klDateTime.nullable().optional(),
  applicationNo: applicationNo,
  notes: z.string().max(2000).nullable().optional(),
  // Boss only:
  cost: nonNegMoney.optional(),
  profitShare: nonNegMoney.optional(),
  staffUserId: z.number().int().positive().nullable().optional(),
  cancelled: z.boolean().optional(),
});
const BOSS_ONLY_FIELDS = ['cost', 'profitShare', 'staffUserId', 'cancelled'] as const;

export async function updateOrder(db: DB, user: SessionUser, id: number, input: z.input<typeof updateOrderSchema>, requestId?: string) {
  const data = updateOrderSchema.parse(input);
  if (user.role === 'finance' || user.role === 'agent') throw forbidden();
  if (user.role !== 'boss' && BOSS_ONLY_FIELDS.some((k) => data[k] !== undefined)) throw forbidden();
  const updated = await db.transaction(async (tx) => {
    const scope = orderScope(user);
    const [before] = await tx.select().from(orders).where(scope ? and(eq(orders.id, id), scope) : eq(orders.id, id)).for('update').limit(1);
    if (!before) throw notFound();
    if (data.productId) {
      const [p] = await tx.select({ id: products.id }).from(products).where(eq(products.id, data.productId)).limit(1);
      if (!p) throw new HttpError(400, '产品不存在 Unknown product');
    }
    const set: Partial<typeof orders.$inferInsert> = { updatedAt: new Date(), updatedBy: user.id };
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      (set as Record<string, unknown>)[k] = ['sellPrice', 'extraFee', 'cost', 'profitShare'].includes(k) ? toMoney(v as string) : v;
    }
    const [after] = await tx.update(orders).set(set).where(eq(orders.id, id)).returning();
    await writeAudit(tx, { userId: user.id, entity: 'order', entityId: id, action: 'update', before, after, requestId });
    const raised = await raiseOrderEscalations(tx, id, user.id, requestId, { product: after!.productId === before.productId, notes: after!.notes === before.notes });
    if (data.productId && data.productId !== before.productId) await (await import('./documents')).seedFromProduct(tx, id);
    return Object.assign(after!, { raisedEscalationIds: raised.map((e) => e.id) });
  });
  await notifyRaised(db, updated.raisedEscalationIds);
  return updated;
}

/**
 * Delivery and final-payment confirmation (with a bank-slip reference) on an order.
 * Marking delivered moves the order to the 交付收尾 stage; both markers can be undone.
 */
export const fulfilmentSchema = z.object({
  expectedDeliveryDate: isoDate.nullable().optional(),
  delivered: z.boolean().optional(),
  paymentConfirmed: z.boolean().optional(),
  paymentRef: z.string().trim().max(120).nullable().optional(),
});

export async function updateFulfilment(db: DB, user: SessionUser, id: number, input: z.input<typeof fulfilmentSchema>, requestId?: string) {
  if (user.role === 'finance' || user.role === 'agent') throw forbidden();
  const data = fulfilmentSchema.parse(input);
  return db.transaction(async (tx) => {
    const scope = orderScope(user);
    const [before] = await tx.select().from(orders).where(scope ? and(eq(orders.id, id), scope) : eq(orders.id, id)).for('update').limit(1);
    if (!before) throw notFound();
    const set: Partial<typeof orders.$inferInsert> = { updatedAt: new Date(), updatedBy: user.id };
    if (data.expectedDeliveryDate !== undefined) set.expectedDeliveryDate = data.expectedDeliveryDate;
    if (data.paymentRef !== undefined) set.paymentRef = data.paymentRef || null;
    if (data.delivered !== undefined) {
      set.deliveredAt = data.delivered ? (before.deliveredAt ?? new Date()) : null;
      set.deliveredBy = data.delivered ? (before.deliveredBy ?? user.id) : null;
      if (data.delivered && before.stage < DELIVERY_STAGE) set.stage = DELIVERY_STAGE;
    }
    if (data.paymentConfirmed !== undefined) set.paymentConfirmedAt = data.paymentConfirmed ? (before.paymentConfirmedAt ?? new Date()) : null;
    const [after] = await tx.update(orders).set(set).where(eq(orders.id, id)).returning();
    await writeAudit(tx, { userId: user.id, entity: 'order', entityId: id, action: 'fulfilment', before, after, requestId });
    return after!;
  });
}

/** Staff and Boss create customers. Only the last 4 passport characters are ever stored. */
const age = z.number().int().min(0).max(120).nullable().optional();
const location = z.string().trim().max(100).nullable().optional();

export const createCustomerSchema = z.object({
  name: z.string().trim().min(1).max(100).transform((s) => s.toUpperCase()),
  passport: z.string().trim().max(20).optional(),
  nationality: z.string().trim().max(50).nullable().optional(),
  age,
  location,
  contact: z.string().trim().max(100).nullable().optional(),
  passExpiry: isoDate.nullable().optional(),
  passportExpiry: isoDate.nullable().optional(),
});

export async function createCustomer(db: DB, user: SessionUser, input: z.input<typeof createCustomerSchema>, requestId?: string) {
  if (user.role === 'finance' || user.role === 'agent') throw forbidden();
  const data = createCustomerSchema.parse(input);
  const last4 = data.passport ? data.passport.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() : null;
  if (last4 !== null && last4.length !== 4) throw new HttpError(400, '护照号码至少 4 位 Passport needs at least 4 characters');
  const [c] = await db
    .insert(customers)
    .values({ name: data.name, passportLast4: last4, nationality: data.nationality ?? null, age: data.age ?? null, ageNotedOn: data.age != null ? todayKL() : null, location: data.location || null, contact: data.contact ?? null, passExpiry: data.passExpiry ?? null, passportExpiry: data.passportExpiry ?? null, ownerUserId: user.role === 'staff' ? user.id : null })
    .returning({ id: customers.id, name: customers.name, passportLast4: customers.passportLast4 });
  await writeAudit(db, { userId: user.id, entity: 'customer', entityId: c!.id, action: 'create', after: c, requestId });
  return c!;
}

/** Staff (own customers) and Boss update a customer's documents and contact. Never the full passport number. */
export const updateCustomerSchema = z.object({
  contact: z.string().trim().max(100).nullable().optional(),
  nationality: z.string().trim().max(50).nullable().optional(),
  age,
  location,
  currentPass: z.string().trim().max(100).nullable().optional(),
  passExpiry: isoDate.nullable().optional(),
  passportExpiry: isoDate.nullable().optional(),
});

export async function updateCustomer(db: DB, user: SessionUser, id: number, input: z.input<typeof updateCustomerSchema>, requestId?: string) {
  if (user.role !== 'boss' && user.role !== 'staff') throw forbidden();
  const data = updateCustomerSchema.parse(input);
  const { customerScope } = await import('./catalog');
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(customers).where(and(eq(customers.id, id), customerScope(user), sql`${customers.erasedAt} is null`)).for('update').limit(1);
    if (!before) throw notFound();
    const noted = data.age !== undefined && data.age !== before.age ? { ageNotedOn: data.age === null ? null : todayKL() } : {};
    const [after] = await tx.update(customers).set({ ...data, ...noted }).where(eq(customers.id, id)).returning();
    await writeAudit(tx, { userId: user.id, entity: 'customer', entityId: id, action: 'update', before, after, requestId });
    return after!;
  });
}
