/**
 * AI 回复助手. Drafts replies for staff to copy into WeChat/WhatsApp themselves (the app never
 * logs into or automates any chat account). The prompt holds only what staff may see: approved
 * prices, approved Q&A, the order's product and stage, and this customer's own recent messages,
 * with phone, passport and IC numbers removed. Never cost, agent share, profit or other customers.
 */
import { and, asc, desc, eq, ilike, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { aiUsage, customers, escalations, files, kbSheets, messages, moneyAccounts, orderDocuments, orders, products, settings, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { rateLimit } from '../auth/rateLimit';
import { aiTriggers, type EscalationKind, type TriggeredEscalation } from '../domain/escalationRules';
import { sensitiveTopics } from '../domain/sensitive';
import { buildPrompt, DRAFT_JSON_SCHEMA, parseDraft, type Draft, type PromptPrice } from '../ai/prompt';
import { getAiProvider } from '../ai/provider';
import { parseCommand } from '../ai/command';
import { redactPersonal, topSimilar } from '../ai/text';
import { forbidden, HttpError, notFound } from '../http';
import { writeAudit } from './audit';
import { customerScope } from './catalog';
import { getOrder, orderScope } from './orders';
import { approvedQa, proposeFromChat } from './knowledge';
import { notifyBossOfEscalations } from './escalations';
import { replyExamples } from './learning';

const canUse = (u: SessionUser) => u.role === 'boss' || u.role === 'staff';

export const draftInputSchema = z
  .object({
    orderId: z.number().int().positive().nullable().optional(),
    customerId: z.number().int().positive().nullable().optional(),
    text: z.string().trim().max(4000).optional().default(''),
    imageFileId: z.number().int().positive().nullable().optional(),
  })
  .refine((v) => v.text !== '' || v.imageFileId, '请贴客户的消息或截图 Paste the message or add a screenshot');

/** Resolves the order/customer the staff member is working on, enforcing visibility. */
async function resolveTarget(db: DB, user: SessionUser, orderId?: number | null, customerId?: number | null) {
  let order: { id: number; customerId: number; productId: number | null; productName: string | null; stage: number } | null = null;
  if (orderId) {
    const o = await getOrder(db, user, orderId); // 404 for orders that are not theirs
    order = { id: o.id, customerId: o.customerId, productId: o.productId, productName: o.productName, stage: o.stage };
    customerId = o.customerId;
  }
  let customer: { id: number; name: string } | null = null;
  if (customerId) {
    const [c] = await db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.id, customerId), customerScope(user))).limit(1);
    if (!c) throw notFound();
    customer = c;
  }
  return { order, customer };
}

async function usedToday(db: DB, userId: number): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), sql`(${aiUsage.at} at time zone 'Asia/Kuala_Lumpur')::date = (now() at time zone 'Asia/Kuala_Lumpur')::date`));
  return r?.n ?? 0;
}

export interface DraftResult {
  draft: Draft;
  orderId: number | null;
  customerId: number | null;
  /** an approved Q&A matched this question (used to decide whether to ask "save to knowledge base?") */
  matchedQa: boolean;
  /** approved Q&A the draft drew on; saved with the sent reply */
  qaIds: number[];
  escalationIds: number[];
}

export async function draftReply(db: DB, user: SessionUser, input: z.input<typeof draftInputSchema>, requestId?: string): Promise<DraftResult> {
  if (!canUse(user)) throw forbidden();
  const data = draftInputSchema.parse(input);
  if (!rateLimit(`ai:${user.id}`, 20, 60_000)) throw new HttpError(429, '太快了，请等一分钟 Too many requests, wait a minute');
  const [s] = await db.select({ rules: settings.aiRules, cap: settings.aiDailyCapPerUser }).from(settings).where(eq(settings.id, 1)).limit(1);
  if ((await usedToday(db, user.id)) >= (s?.cap ?? 200)) throw new HttpError(429, '今天的 AI 次数用完了 Daily AI limit reached');

  const { order, customer } = await resolveTarget(db, user, data.orderId, data.customerId);

  let imageDataUrl: string | undefined;
  if (data.imageFileId) {
    const [f] = await db.select().from(files).where(eq(files.id, data.imageFileId)).limit(1);
    if (!f || (f.ownerUserId !== user.id && user.role !== 'boss')) throw notFound();
    if (!f.mime.startsWith('image/')) throw new HttpError(400, '只支持图片 Images only');
    imageDataUrl = `data:${f.mime};base64,${Buffer.from(f.bytes).toString('base64')}`;
  }

  const names = [customer?.name];
  const customerText = redactPersonal(data.text, names);

  // price list: safe columns only (no reference cost)
  const allProducts = await db
    .select({ id: products.id, name: products.name, status: products.status, currency: products.currency, approvedPrice: products.approvedPrice, processingTime: products.processingTime, documents: products.documentsTemplate })
    .from(products)
    .where(sql`${products.mergedIntoId} is null`)
    .orderBy(asc(products.name));
  const relevant = customerText ? topSimilar(customerText, allProducts, (p) => p.name, 25).map((x) => x.item) : allProducts.slice(0, 60);
  const priceRows = order?.productId ? [...allProducts.filter((p) => p.id === order.productId), ...relevant.filter((p) => p.id !== order.productId)] : relevant;
  const prices: PromptPrice[] = (priceRows.length ? priceRows : allProducts.slice(0, 60)).map((p) => ({ name: p.name, status: p.status, currency: p.currency, approvedPrice: p.approvedPrice, processingTime: p.processingTime, documents: p.documents }));

  const kb = await approvedQa(db);
  // answers that have led to a paid order are preferred
  const matches = customerText
    ? topSimilar(customerText, kb, (q) => `${q.question} ${q.answer}`, 40)
        .map((m) => ({ ...m, score: m.score + (m.item.proven ? 0.1 : 0) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 20)
    : [];
  const matchedQa = matches.some((m) => m.score >= 0.5);
  const usedQaIds = matches.filter((m) => m.score >= 0.4).map((m) => m.item.id);
  const docs = order ? await db.select({ name: orderDocuments.name, received: orderDocuments.received }).from(orderDocuments).where(eq(orderDocuments.orderId, order.id)) : [];

  const history = customer
    ? (
        await db
          .select({ direction: messages.direction, text: messages.text, sentText: messages.sentText })
          .from(messages)
          .where(eq(messages.customerId, customer.id))
          .orderBy(desc(messages.id))
          .limit(20)
      )
        .reverse()
        .map((m) => ({ direction: m.direction, text: redactPersonal((m.direction === 'staff' ? m.sentText : m.text) ?? '', names) }))
        .filter((m) => m.text)
    : [];

  const [me] = await db.select({ tone: users.toneSignoff }).from(users).where(eq(users.id, user.id)).limit(1);
  const [guide] = await db.select({ rows: kbSheets.rows }).from(kbSheets).where(eq(kbSheets.sheet, '05_资料清单')).limit(1);
  const prompt = buildPrompt({
    sensitive: sensitiveTopics(customerText),
    examples: customerText ? await replyExamples(db, user.id, customerText) : [],
    documentGuide: (guide?.rows ?? []).map((r) => `- ${r[0]}（${r[1]}）：${r[2]}${r[4] ? `；${r[4]}` : ''}`),
    rules: s?.rules ?? [],
    prices,
    qa: matches.map((m) => m.item),
    order: order ? { productName: order.productName, stage: order.stage, missingDocs: docs.filter((d) => !d.received).map((d) => d.name), receivedDocs: docs.filter((d) => d.received).map((d) => d.name) } : null,
    history,
    toneSignoff: me?.tone ?? null,
    customerText,
    hasImage: !!imageDataUrl,
  });

  const ai = getAiProvider();
  let draft: Draft | null = null;
  for (let attempt = 0; attempt < 2 && !draft; attempt++) {
    const res = await ai({
      system: attempt === 0 ? prompt.system : prompt.system + '\n上一次输出不是有效的 JSON。只输出符合格式的 JSON。',
      user: prompt.user,
      imageDataUrl,
      schemaName: 'reply_draft',
      jsonSchema: DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>,
    });
    await db.insert(aiUsage).values({ userId: user.id, model: res.model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, purpose: 'draft' });
    draft = parseDraft(res.text);
  }
  if (!draft) throw new HttpError(502, 'AI 回复格式不对，请再试一次 The AI answer was not valid, please try again');
  // what the customer said is kept without personal numbers
  draft.customer_text = redactPersonal(draft.customer_text || data.text, names);

  // FR-29: escalate / complaint → escalation (never a duplicate open one on the same order)
  // the screenshot's text is only known now, so the fixed words are checked on what the AI read as well
  const escalationIds = await raiseFromChat(db, user, order, customer, draft.customer_text, { escalate: draft.escalate, escalateReason: draft.escalate_reason, tone: draft.tone, sensitive: sensitiveTopics(data.text, draft.customer_text) }, requestId);
  return { draft, orderId: order?.id ?? null, customerId: customer?.id ?? null, matchedQa, qaIds: usedQaIds, escalationIds };
}

/** Raises what a customer message calls for (never a duplicate open one) and tells the Boss. */
async function raiseFromChat(db: DB, user: SessionUser, order: { id: number } | null, customer: { name: string } | null, text: string, ai: Parameters<typeof aiTriggers>[0], requestId?: string): Promise<number[]> {
  const open = order
    ? await db.select({ kind: escalations.kind }).from(escalations).where(and(eq(escalations.orderId, order.id), eq(escalations.status, 'open')))
    : [];
  const triggered: TriggeredEscalation[] = aiTriggers(ai, new Set(open.map((o) => o.kind as EscalationKind)));
  const escalationIds: number[] = [];
  const note = `客户：${text.slice(0, 1500)}${customer ? `（${customer.name}）` : ''}`;
  for (const t of triggered) {
    if (!order && t.kind === 'sensitive') {
      // no order to attach it to: drafting the same message again must not ask twice
      const [same] = await db.select({ id: escalations.id }).from(escalations).where(and(isNull(escalations.orderId), eq(escalations.kind, t.kind), eq(escalations.status, 'open'), eq(escalations.note, note))).limit(1);
      if (same) continue;
    }
    const [e] = await db
      .insert(escalations)
      .values({ orderId: order?.id ?? null, kind: t.kind, reason: t.reason, ask: t.ask, note, createdBy: user.id })
      .onConflictDoNothing()
      .returning();
    if (e) {
      escalationIds.push(e.id);
      await writeAudit(db, { userId: user.id, entity: 'escalation', entityId: e.id, action: 'auto_create', after: e, requestId });
    }
  }
  await notifyBossOfEscalations(db, escalationIds);
  return escalationIds;
}

export const saveSentSchema = z.object({
  orderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  customerText: z.string().trim().max(8000).default(''),
  aiDraft: z.string().max(8000).nullable().optional(),
  sentText: z.string().trim().min(1).max(8000),
  imageFileId: z.number().int().positive().nullable().optional(),
  qaIds: z.array(z.number().int().positive()).max(20).optional(),
});

/** "复制并保存": stores the customer message and the reply that was sent, then maybe asks to save to the knowledge base. */
export async function saveSent(db: DB, user: SessionUser, input: z.input<typeof saveSentSchema>, requestId?: string) {
  if (!canUse(user)) throw forbidden();
  const data = saveSentSchema.parse(input);
  const { order, customer } = await resolveTarget(db, user, data.orderId, data.customerId);
  const names = [customer?.name];
  const ids = await db.transaction(async (tx) => {
    const out: number[] = [];
    if (data.customerText || data.imageFileId) {
      const [m] = await tx
        .insert(messages)
        .values({ orderId: order?.id ?? null, customerId: customer?.id ?? null, direction: 'customer', text: redactPersonal(data.customerText, names), imageFileId: data.imageFileId ?? null, createdBy: user.id })
        .returning({ id: messages.id });
      out.push(m!.id);
    }
    const [r] = await tx
      .insert(messages)
      .values({ orderId: order?.id ?? null, customerId: customer?.id ?? null, direction: 'staff', text: null, aiDraft: data.aiDraft ?? null, sentText: data.sentText, qaIds: data.qaIds?.length ? data.qaIds : null, createdBy: user.id })
      .returning({ id: messages.id });
    out.push(r!.id);
    await writeAudit(tx, { userId: user.id, entity: 'message', entityId: r!.id, action: 'sent', after: { orderId: order?.id ?? null, customerId: customer?.id ?? null }, requestId });
    return out;
  });
  // a reply written without an AI draft was not checked yet
  const topics = data.aiDraft ? [] : sensitiveTopics(data.customerText);
  if (topics.length) await raiseFromChat(db, user, order, customer, redactPersonal(data.customerText, names), { escalate: false, tone: 'normal', sensitive: topics }, requestId);
  const proposal = await proposeFromChat(db, user, { customerText: data.customerText, aiDraft: data.aiDraft ?? null, sentText: data.sentText, customerName: customer?.name });
  return { messageIds: ids, proposal };
}

/** Conversation list: customers this user can see, most recent chat first. */
export async function listConversations(db: DB, user: SessionUser, q?: string) {
  if (!canUse(user)) throw forbidden();
  const scope = customerScope(user);
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%` : null;
  // Written out in full: in a one-table select drizzle prints ${customers.id} as just "id", which inside
  // these subqueries would mean the message's or order's own id (and show another customer's message).
  const custId = sql.raw('"customers"."id"');
  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      lastAt: sql<string | null>`(select max(m.created_at)::text from messages m where m.customer_id = ${custId})`,
      lastText: sql<string | null>`(select coalesce(m.sent_text, m.text) from messages m where m.customer_id = ${custId} order by m.id desc limit 1)`,
      openOrders: sql<number>`(select count(*)::int from orders o where o.customer_id = ${custId} and not o.cancelled and o.stage < 10)`,
    })
    .from(customers)
    .where(and(scope, sql`${customers.erasedAt} is null`, like ? ilike(customers.name, like) : sql`exists (select 1 from messages m where m.customer_id = ${customers.id})`))
    .orderBy(sql`3 desc nulls last`, asc(customers.name))
    .limit(60);
  return rows;
}

export async function listMessages(db: DB, user: SessionUser, customerId: number) {
  if (!canUse(user)) throw forbidden();
  const { customer } = await resolveTarget(db, user, null, customerId);
  const msgs = await db
    .select({ id: messages.id, direction: messages.direction, text: messages.text, sentText: messages.sentText, aiDraft: messages.aiDraft, imageFileId: messages.imageFileId, orderId: messages.orderId, createdAt: messages.createdAt, byName: users.name })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.createdBy))
    .where(eq(messages.customerId, customerId))
    .orderBy(asc(messages.id))
    .limit(300);
  const scope = orderScope(user);
  const ords = await db
    .select({ id: orders.id, orderNo: orders.orderNo, productName: products.name, stage: orders.stage, currency: orders.currency, cancelled: orders.cancelled })
    .from(orders)
    .leftJoin(products, eq(products.id, orders.productId))
    .where(and(eq(orders.customerId, customerId), scope))
    .orderBy(desc(orders.orderDate), desc(orders.id))
    .limit(30);
  return { customer, messages: msgs.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })), orders: ords };
}

/* ---------- 告诉 AI: "Tan Ah Kow paid" ---------- */

export interface PaymentCandidate {
  orderId: number;
  orderNo: string;
  customerName: string;
  productName: string | null;
  currency: 'RM' | 'RMB';
  total: string;
  balance: string;
  staffName: string | null;
}

export async function interpretCommand(db: DB, user: SessionUser, text: string) {
  if (!canUse(user)) throw forbidden();
  const t = z.string().trim().min(2).max(300).parse(text);
  const cmd = parseCommand(t);
  if (!cmd) {
    return { understood: false as const, help: '我现在会做的：「<客户名字> paid」或「<客户名字> paid RM 500」，也可以写「已付 / 付了」。I can do: "<name> paid" or "<name> paid RM 500".' };
  }
  const like = `%${cmd.name.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const scope = orderScope(user);
  const rows = (await db.execute(sql`
    select o.id, o.order_no, c.name as customer, p.name as product, o.currency, u.staff_name,
           (o.sell_price + o.extra_fee)::text as total,
           (o.sell_price + o.extra_fee - coalesce(r.received, 0))::text as balance
    from orders o
    join customers c on c.id = o.customer_id
    left join products p on p.id = o.product_id
    left join users u on u.id = o.staff_user_id
    left join lateral (select sum(case when x.kind = 'refund' then -x.amount else x.amount end) as received
                       from payments x where x.order_id = o.id and x.kind <> 'reversal' and x.reversed_by_payment_id is null) r on true
    where c.name ilike ${like} and c.erased_at is null and not o.cancelled
      and o.sell_price + o.extra_fee - coalesce(r.received, 0) > 0
      ${scope ? sql`and o.staff_user_id = ${user.id}` : sql``}
      ${cmd.currency ? sql`and o.currency = ${cmd.currency}` : sql``}
    order by o.order_date desc, o.id desc limit 20`)) as unknown as { id: number; order_no: string; customer: string; product: string | null; currency: 'RM' | 'RMB'; staff_name: string | null; total: string; balance: string }[];
  const candidates: PaymentCandidate[] = rows.map((r) => ({ orderId: r.id, orderNo: r.order_no, customerName: r.customer, productName: r.product, currency: r.currency, total: r.total, balance: r.balance, staffName: r.staff_name }));
  const accounts = await db.select({ id: moneyAccounts.id, name: moneyAccounts.name, currency: moneyAccounts.currency }).from(moneyAccounts).where(eq(moneyAccounts.active, true)).orderBy(asc(moneyAccounts.name));
  return { understood: true as const, command: cmd, candidates, accounts };
}

export async function messageImageOwnerCheck(db: DB, user: SessionUser, fileId: number) {
  const [f] = await db.select({ id: files.id, owner: files.ownerUserId }).from(files).where(eq(files.id, fileId)).limit(1);
  if (!f) throw notFound();
  if (user.role === 'boss' || f.owner === user.id) return;
  // staff may also see screenshots stored on their own customers' messages
  const [m] = await db
    .select({ id: messages.id })
    .from(messages)
    .innerJoin(customers, eq(customers.id, messages.customerId))
    .where(and(eq(messages.imageFileId, fileId), customerScope(user)))
    .limit(1);
  if (!m) throw notFound();
}

