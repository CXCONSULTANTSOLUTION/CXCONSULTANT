/**
 * 上报 Escalations: staff raise them (or the system does), the Boss decides, and the decision
 * applies automatically (section 5). Staff see only escalations they raised or on their own
 * orders, never the profit figures in a reason.
 */
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { customers, escalations, orders, payments, priceHistory, products, settings, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { decisionEffects, type Decision } from '../domain/decisionEffects';
import type { EscalationKind } from '../domain/escalationRules';
import { d, toMoney } from '../domain/money';
import { netReceived } from '../domain/orderMath';
import { officeHoursBetween, type OfficeHours } from '../domain/officeHours';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { appUrl, tgSend, type TgButton } from '../telegram/send';
import { writeAudit } from './audit';
import { orderScope } from './orders';
import { takeReceiptNo } from './payments';

export const KIND_LABELS: Record<EscalationKind, string> = {
  manual: '员工上报 Staff question',
  compliance: '合规复核 Compliance',
  not_offered: '暂停服务 Not offered',
  no_price: '没有价格 No price',
  below_price: '低于价格 Below price',
  discount_limit: '折扣超限 Discount over limit',
  negative_profit: '亏本 Negative profit',
  refund: '退款 Refund',
  ai_flag: 'AI 上报 AI flag',
  complaint: '投诉 Complaint',
  sensitive: '敏感个案 Sensitive case',
};

export const STATUS_LABELS = {
  open: '待决定 Open',
  approved: '已批准 Approved',
  rejected: '已拒绝 Rejected',
  approved_with_change: '改后批准 Approved with change',
  call_me: '老板会打电话 Call me',
} as const;

export interface EscalationItem {
  id: number;
  kind: EscalationKind;
  kindLabel: string;
  status: keyof typeof STATUS_LABELS;
  reason: string;
  ask: string | null;
  note: string | null;
  amount: string | null;
  decisionText: string | null;
  decidedValue: string | null;
  createdAt: string;
  decidedAt: string | null;
  orderId: number | null;
  orderNo: string | null;
  customerName: string | null;
  productName: string | null;
  currency: 'RM' | 'RMB' | null;
  sellPrice: string | null;
  createdByName: string | null;
  overdue: boolean;
  ageHours: number;
}

async function loadSettings(db: DB) {
  const [s] = await db.select({ sla: settings.decisionSlaHours, oh: settings.officeHours }).from(settings).where(eq(settings.id, 1)).limit(1);
  return { sla: s?.sla ?? 2, oh: (s?.oh ?? { days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' }) as OfficeHours };
}

export function isOverdue(createdAt: Date, now: Date, slaHours: number, oh: OfficeHours): boolean {
  return officeHoursBetween(createdAt, now, oh) >= slaHours;
}

function staffScope(user: SessionUser): SQL | undefined {
  if (user.role === 'boss') return undefined;
  if (user.role === 'staff') return or(eq(escalations.createdBy, user.id), eq(orders.staffUserId, user.id));
  // agents: only the questions they asked themselves
  if (user.role === 'agent') return eq(escalations.createdBy, user.id);
  return sql`false`;
}

export async function listEscalations(db: DB, user: SessionUser, opts: { status?: 'open' | 'decided' | 'all'; ids?: number[] } = {}): Promise<EscalationItem[]> {
  if (user.role !== 'boss' && user.role !== 'staff' && user.role !== 'agent') throw forbidden();
  const conds: (SQL | undefined)[] = [staffScope(user)];
  if (opts.status === 'open') conds.push(eq(escalations.status, 'open'));
  if (opts.status === 'decided') conds.push(sql`${escalations.status} <> 'open'`);
  if (opts.ids) conds.push(opts.ids.length ? inArray(escalations.id, opts.ids) : sql`false`);
  const rows = await db
    .select({
      e: escalations,
      orderNo: orders.orderNo,
      customerName: customers.name,
      productName: products.name,
      currency: orders.currency,
      sellPrice: orders.sellPrice,
      createdByName: users.name,
    })
    .from(escalations)
    .leftJoin(orders, eq(orders.id, escalations.orderId))
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(products, eq(products.id, orders.productId))
    .leftJoin(users, eq(users.id, escalations.createdBy))
    .where(and(...conds))
    .orderBy(opts.status === 'open' ? escalations.createdAt : desc(escalations.createdAt))
    .limit(300);
  const { sla, oh } = await loadSettings(db);
  const now = new Date();
  const boss = user.role === 'boss';
  return rows.map(({ e, ...r }) => ({
    id: e.id,
    kind: e.kind,
    kindLabel: KIND_LABELS[e.kind],
    status: e.status,
    // the negative-profit reason contains the profit figure, which staff must not see
    reason: !boss && e.kind === 'negative_profit' ? '价格需要老板确认 The Boss needs to confirm the price' : e.reason,
    ask: e.ask,
    note: e.note,
    amount: e.amount,
    decisionText: e.decisionText,
    decidedValue: e.decidedValue,
    createdAt: e.createdAt.toISOString(),
    decidedAt: e.decidedAt?.toISOString() ?? null,
    orderId: e.orderId,
    ...r,
    overdue: e.status === 'open' && isOverdue(e.createdAt, now, sla, oh),
    ageHours: Math.round((now.getTime() - e.createdAt.getTime()) / 360_000) / 10,
  }));
}

export async function openEscalationCount(db: DB, user: SessionUser): Promise<number> {
  if (user.role !== 'boss' && user.role !== 'staff') return 0;
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(escalations)
    .leftJoin(orders, eq(orders.id, escalations.orderId))
    .where(and(eq(escalations.status, 'open'), staffScope(user)));
  return r?.n ?? 0;
}

export const createEscalationSchema = z.object({
  orderId: z.number().int().positive().nullable().optional(),
  kind: z.enum(['manual', 'refund']).default('manual'),
  reason: z.string().trim().min(2).max(500),
  note: z.string().trim().max(2000).nullable().optional(),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0, '金额必须大于 0 Amount must be > 0')
    .nullable()
    .optional(),
});

/** Staff "上报老板" (and refund requests: staff cannot record refunds themselves). */
export async function createEscalation(db: DB, user: SessionUser, input: z.input<typeof createEscalationSchema>, requestId?: string) {
  if (user.role !== 'boss' && user.role !== 'staff') throw forbidden();
  const data = createEscalationSchema.parse(input);
  if (data.kind === 'refund' && (!data.orderId || !data.amount)) throw new HttpError(400, '退款要选订单和金额 A refund needs an order and an amount');
  const id = await db.transaction(async (tx) => {
    if (data.orderId) {
      const scope = orderScope(user);
      const [o] = await tx.select({ id: orders.id }).from(orders).where(scope ? and(eq(orders.id, data.orderId), scope) : eq(orders.id, data.orderId)).limit(1);
      if (!o) throw notFound();
      const [dup] = await tx.select({ id: escalations.id }).from(escalations).where(and(eq(escalations.orderId, data.orderId), eq(escalations.kind, data.kind), eq(escalations.status, 'open'))).limit(1);
      if (dup) throw new HttpError(409, `这个订单已经有一个待决定的同类上报 (#${dup.id}) This order already has an open one`);
    }
    const [e] = await tx
      .insert(escalations)
      .values({
        orderId: data.orderId ?? null,
        kind: data.kind,
        reason: data.reason,
        ask: data.kind === 'refund' ? `批准退款 ${data.amount}？Approve this refund?` : '请老板决定 Please decide',
        note: data.note ?? null,
        amount: data.amount ? toMoney(data.amount) : null,
        createdBy: user.id,
      })
      .returning();
    await writeAudit(tx, { userId: user.id, entity: 'escalation', entityId: e!.id, action: 'create', after: e, requestId });
    return e!.id;
  });
  await notifyBossOfEscalations(db, [id]);
  return { id };
}

export const decideSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'approved_with_change', 'call_me']),
  value: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => v === '' || /^\d{1,10}(\.\d{1,2})?$/.test(v), '金额格式不对 Invalid amount')
    .nullable()
    .optional(),
  text: z.string().trim().max(2000).nullable().optional(),
});

/** Boss decision. The effects (price, refund, cancel) are applied in the same transaction. */
export async function decideEscalation(db: DB, user: SessionUser, id: number, input: z.input<typeof decideSchema>, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const data = decideSchema.parse(input);
  const value = data.value ? data.value : undefined;
  const result = await db.transaction(async (tx) => {
    const [e] = await tx.select().from(escalations).where(eq(escalations.id, id)).for('update').limit(1);
    if (!e) throw notFound();
    if (e.status !== 'open') throw new HttpError(409, '已经决定过了 Already decided');
    const [order] = e.orderId ? await tx.select().from(orders).where(eq(orders.id, e.orderId)).for('update').limit(1) : [];
    let effects;
    try {
      effects = decisionEffects({ kind: e.kind, decision: data.decision as Decision, decidedValue: value, orderSellPrice: order?.sellPrice, amount: e.amount ?? undefined });
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
    if (effects.length && !order) throw new HttpError(400, '这个上报没有订单 This escalation has no order');
    const applied: string[] = [];
    for (const fx of effects) {
      if (fx.type === 'set_product_approved_price') {
        if (!order!.productId) throw new HttpError(400, '订单没有产品 The order has no product');
        const [p] = await tx.select().from(products).where(eq(products.id, order!.productId)).for('update').limit(1);
        await tx.update(products).set({ approvedPrice: fx.value, currency: order!.currency, updatedAt: new Date(), updatedBy: user.id }).where(eq(products.id, p!.id));
        await tx.insert(priceHistory).values({ productId: p!.id, oldPrice: p!.approvedPrice, newPrice: fx.value, oldStatus: p!.status, newStatus: p!.status, changedBy: user.id });
        await writeAudit(tx, { userId: user.id, entity: 'product', entityId: p!.id, action: 'approve_price', before: { approvedPrice: p!.approvedPrice }, after: { approvedPrice: fx.value, escalationId: id }, requestId });
        applied.push(`产品价格 = ${order!.currency} ${fx.value}`);
      } else if (fx.type === 'set_order_sell_price') {
        await tx.update(orders).set({ sellPrice: fx.value, updatedAt: new Date(), updatedBy: user.id }).where(eq(orders.id, order!.id));
        await writeAudit(tx, { userId: user.id, entity: 'order', entityId: order!.id, action: 'update', before: { sellPrice: order!.sellPrice }, after: { sellPrice: fx.value, escalationId: id }, requestId });
        applied.push(`订单售价 = ${order!.currency} ${fx.value}`);
      } else if (fx.type === 'create_refund') {
        const existing = await tx.select({ kind: payments.kind, amount: payments.amount, reversedByPaymentId: payments.reversedByPaymentId }).from(payments).where(eq(payments.orderId, order!.id));
        const received = netReceived(existing);
        if (d(fx.amount).gt(received)) throw new HttpError(400, `退款不能超过已收 ${order!.currency} ${received.toFixed(2)} Refund is more than received`);
        const receiptNo = await takeReceiptNo(tx);
        const [p] = await tx.insert(payments).values({ orderId: order!.id, kind: 'refund', amount: fx.amount, paidOn: todayKL(), receiptNo, method: '退款 Refund', createdBy: user.id }).returning();
        await writeAudit(tx, { userId: user.id, entity: 'payment', entityId: p!.id, action: 'create', after: { ...p, escalationId: id }, requestId });
        applied.push(`退款 ${order!.currency} ${fx.amount}（${receiptNo}）`);
      } else if (fx.type === 'cancel_order') {
        await tx.update(orders).set({ cancelled: true, updatedAt: new Date(), updatedBy: user.id }).where(eq(orders.id, order!.id));
        await writeAudit(tx, { userId: user.id, entity: 'order', entityId: order!.id, action: 'cancel', after: { escalationId: id }, requestId });
        applied.push('订单已取消 Order cancelled');
      }
    }
    const [after] = await tx
      .update(escalations)
      .set({ status: data.decision, decisionText: data.text || null, decidedValue: value ? toMoney(value) : null, decidedBy: user.id, decidedAt: new Date() })
      .where(eq(escalations.id, id))
      .returning();
    await writeAudit(tx, { userId: user.id, entity: 'escalation', entityId: id, action: 'decide', before: e, after: { ...after, applied }, requestId });
    return { escalation: after!, applied };
  });
  await notifyRequester(db, result.escalation.id);
  return result;
}

/* ---------- Telegram notifications ---------- */

async function bossChats(db: DB): Promise<string[]> {
  const rows = await db.select({ chat: users.telegramChatId }).from(users).where(and(eq(users.role, 'boss'), eq(users.active, true), sql`${users.telegramChatId} is not null`));
  return rows.map((r) => r.chat!);
}

const money = (cur: string | null, v: string | null) => (v ? `${cur ?? ''} ${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`.trim() : '');

export function escalationText(e: EscalationItem, overdue = false): string {
  return [
    `${overdue ? '⏰ 超时未决定 OVERDUE · ' : '🔔 '}上报 #${e.id} · ${e.kindLabel}`,
    e.orderNo ? `订单 ${e.orderNo} · ${e.customerName ?? ''}${e.productName ? ` · ${e.productName}` : ''}${e.sellPrice ? ` · 售价 ${money(e.currency, e.sellPrice)}` : ''}` : '',
    `原因：${e.reason}`,
    e.note ? `说明：${e.note}` : '',
    e.amount ? `金额：${money(e.currency, e.amount)}` : '',
    e.ask ? `要决定：${e.ask}` : '',
    e.createdByName ? `提出人：${e.createdByName}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function escalationButtons(e: EscalationItem): TgButton[][] {
  return [
    [
      { text: '✅ 批准 Approve', callback_data: `esc:${e.id}:a` },
      { text: '❌ 拒绝 Reject', callback_data: `esc:${e.id}:r` },
    ],
    [{ text: '📝 打开改价/回复 Open', url: appUrl(`/escalations#e${e.id}`) }],
  ];
}

const SYSTEM_BOSS: SessionUser = { id: 0, name: 'system', username: 'system', role: 'boss', staffName: null, mustChangePassword: false, sessionId: 0 };

export async function notifyBossOfEscalations(db: DB, ids: number[], overdue = false): Promise<number> {
  if (!ids.length) return 0;
  const chats = await bossChats(db);
  if (!chats.length) return 0;
  const items = await listEscalations(db, SYSTEM_BOSS, { ids });
  for (const e of items) for (const c of chats) await tgSend(c, escalationText(e, overdue), escalationButtons(e));
  return items.length;
}

async function notifyRequester(db: DB, id: number) {
  const [row] = await db
    .select({ chat: users.telegramChatId, role: users.role, id: users.id, name: users.name, username: users.username, staffName: users.staffName })
    .from(escalations)
    .innerJoin(users, eq(users.id, escalations.createdBy))
    .where(eq(escalations.id, id))
    .limit(1);
  if (!row?.chat || (row.role !== 'staff' && row.role !== 'agent')) return;
  const asStaff: SessionUser = { id: row.id, name: row.name, username: row.username, role: row.role, staffName: row.staffName, mustChangePassword: false, sessionId: 0 };
  const [e] = await listEscalations(db, asStaff, { ids: [id] });
  if (!e) return;
  await tgSend(
    row.chat,
    [`📣 老板已决定 上报 #${e.id}：${STATUS_LABELS[e.status]}`, e.orderNo ? `订单 ${e.orderNo} · ${e.customerName ?? ''}` : '', e.decidedValue ? `金额/价格：${money(e.currency, e.decidedValue)}` : '', e.decisionText ? `老板说：${e.decisionText}` : '']
      .filter(Boolean)
      .join('\n'),
    [[{ text: '打开 Open', url: appUrl(`/escalations#e${e.id}`) }]],
  );
}

/** Open escalations past the SLA, re-sent to the Boss at most once per SLA period. */
export async function resendOverdue(db: DB, now = new Date()): Promise<number> {
  const { sla, oh } = await loadSettings(db);
  const open = await db.select({ id: escalations.id, createdAt: escalations.createdAt, remindedAt: escalations.remindedAt }).from(escalations).where(eq(escalations.status, 'open'));
  const due = open.filter((e) => isOverdue(e.createdAt, now, sla, oh) && (!e.remindedAt || isOverdue(e.remindedAt, now, sla, oh))).map((e) => e.id);
  if (!due.length) return 0;
  const sent = await notifyBossOfEscalations(db, due, true);
  if (sent) await db.update(escalations).set({ remindedAt: now }).where(inArray(escalations.id, due));
  return sent;
}
