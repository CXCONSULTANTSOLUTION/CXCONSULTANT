/**
 * 代理入口 Agent portal. An agent account is linked to one agent (users.agent_id) and sees only:
 * the orders it referred (customer name, product, stage, whether the customer has paid), its own
 * share per order and per month, payments made to it, and its monthly statement, which it can
 * agree or question. Never sell price, cost, CX profit, other agents, customer contact details or
 * passport numbers. Every query here is filtered by the agent id from the database, not from the request.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agents, escalations, settlements, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { d } from '../domain/money';
import { STAGES } from '../domain/stages';
import { forbidden, HttpError } from '../http';
import { tgSend, appUrl } from '../telegram/send';
import { writeAudit } from './audit';
import { partyLines, statementFor } from './settlements';
import { notifyBossOfEscalations } from './escalations';

const period = z.string().regex(/^\d{4}-\d{2}$/, '月份格式 YYYY-MM');

export async function agentOf(db: DB, user: SessionUser): Promise<{ id: number; name: string }> {
  if (user.role !== 'agent') throw forbidden();
  const [row] = await db
    .select({ id: agents.id, name: agents.name })
    .from(users)
    .innerJoin(agents, eq(agents.id, users.agentId))
    .where(and(eq(users.id, user.id), eq(users.active, true)))
    .limit(1);
  if (!row) throw new HttpError(403, '这个账号还没连接代理，请联系老板 This account is not linked to an agent yet');
  return row;
}

export interface AgentOrder {
  id: number;
  orderNo: string;
  orderDate: string;
  customer: string;
  product: string | null;
  stage: number;
  stageLabel: string;
  currency: 'RM' | 'RMB';
  share: string;
  customerPaid: boolean;
  cancelled: boolean;
}

export async function agentOrders(db: DB, user: SessionUser, opts: { month?: string; page?: number } = {}) {
  const agent = await agentOf(db, user);
  const month = opts.month ? period.parse(opts.month) : undefined;
  const page = Math.max(1, opts.page ?? 1);
  const rows = (await db.execute(sql`
    select o.id, o.order_no, o.order_date::text as order_date, c.name as customer, p.name as product, o.stage, o.currency,
           o.profit_share::text as share, o.cancelled,
           (not o.cancelled and o.sell_price + o.extra_fee > 0 and o.sell_price + o.extra_fee - coalesce(r.received, 0) <= 0) as customer_paid
    from orders o
    join customers c on c.id = o.customer_id
    left join products p on p.id = o.product_id
    left join lateral (select sum(case when x.kind = 'refund' then -x.amount else x.amount end) as received
                       from payments x where x.order_id = o.id and x.kind <> 'reversal' and x.reversed_by_payment_id is null) r on true
    where o.agent_id = ${agent.id} ${month ? sql`and to_char(o.order_date, 'YYYY-MM') = ${month}` : sql``}
    order by o.order_date desc, o.id desc
    limit 100 offset ${(page - 1) * 100}`)) as unknown as { id: number; order_no: string; order_date: string; customer: string; product: string | null; stage: number; currency: 'RM' | 'RMB'; share: string; cancelled: boolean; customer_paid: boolean }[];
  const [{ n }] = (await db.execute(sql`select count(*)::int as n from orders o where o.agent_id = ${agent.id} ${month ? sql`and to_char(o.order_date, 'YYYY-MM') = ${month}` : sql``}`)) as unknown as [{ n: number }];
  const items: AgentOrder[] = rows.map((r) => ({
    id: r.id,
    orderNo: r.order_no,
    orderDate: r.order_date,
    customer: r.customer,
    product: r.product,
    stage: r.stage,
    stageLabel: `${String(r.stage + 1).padStart(2, '0')} ${STAGES[r.stage] ?? ''}`,
    currency: r.currency,
    share: r.share,
    customerPaid: r.customer_paid,
    cancelled: r.cancelled,
  }));
  return { agent, items, total: n, page, month: month ?? null };
}

/** Per month and currency: share owed, paid, outstanding and statement status. Plus totals still owed. */
export async function agentSummary(db: DB, user: SessionUser) {
  const agent = await agentOf(db, user);
  const lines = await partyLines(db, 'agent', agent.id);
  const owed = { RM: d(0), RMB: d(0) };
  for (const l of lines) if (d(l.outstanding).gt(0) && l.status !== 'settled_outside') owed[l.currency] = owed[l.currency].plus(l.outstanding);
  return { agent, lines, outstanding: { RM: owed.RM.toFixed(2), RMB: owed.RMB.toFixed(2) } };
}

/** The agent's own statement for a month, without the sell price. */
export async function agentStatement(db: DB, user: SessionUser, month: string) {
  const agent = await agentOf(db, user);
  const s = await statementFor(db, 'agent', agent.id, period.parse(month));
  return {
    agent,
    period: s.period,
    orders: s.orders.map((o) => ({ id: o.id, orderNo: o.order_no, orderDate: o.order_date, customer: o.customer, product: o.product, currency: o.currency, share: o.amount })),
    payouts: s.payouts.map((p) => ({ paidOn: p.paid_on, currency: p.currency, amount: p.amount, reference: p.reference })),
    totals: s.totals,
    agreedAt: s.stored?.agreedAt?.toISOString() ?? null,
  };
}

async function bossChats(db: DB) {
  return (await db.select({ chat: users.telegramChatId }).from(users).where(and(eq(users.role, 'boss'), eq(users.active, true), sql`${users.telegramChatId} is not null`))).map((r) => r.chat!);
}

/** The agent confirms the month's statement is right. Only an open statement with something owed. */
export async function agentAgree(db: DB, user: SessionUser, month: string, requestId?: string) {
  const agent = await agentOf(db, user);
  const per = period.parse(month);
  const s = await statementFor(db, 'agent', agent.id, per);
  if (!s.totals.length) throw new HttpError(400, '这个月没有对账单 No statement for this month');
  if (s.stored && s.stored.status !== 'open') throw new HttpError(409, '这个月已经确认过了 Already agreed or settled');
  const values = { status: 'agreed' as const, agreedAt: new Date(), agreedBy: user.id, paidAmount: null, paidOn: null };
  const [after] = await db
    .insert(settlements)
    .values({ period: per, partyType: 'agent', partyId: agent.id, ...values })
    .onConflictDoUpdate({ target: [settlements.period, settlements.partyType, settlements.partyId], set: values, setWhere: eq(settlements.status, 'open') })
    .returning();
  if (!after) throw new HttpError(409, '这个月已经确认过了 Already agreed or settled');
  await writeAudit(db, { userId: user.id, entity: 'settlement', entityId: `agent:${agent.id}:${per}`, action: 'agent_agree', before: s.stored, after, requestId });
  const total = s.totals.map((t) => `${t.currency} ${Number(t.owed).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join(' · ');
  for (const chat of await bossChats(db)) {
    await tgSend(chat, `✅ 代理 ${agent.name} 已确认 ${per} 对账单：${total}`, [[{ text: '打开 Open', url: appUrl(`/settlements/statement?type=agent&partyId=${agent.id}&period=${per}`) }]]);
  }
  return { status: 'agreed' };
}

/** "有问题": the agent's question goes to the Boss's decision list (and Telegram). */
export async function agentQuestion(db: DB, user: SessionUser, input: { period: string; text: string }, requestId?: string) {
  const agent = await agentOf(db, user);
  const per = period.parse(input.period);
  const text = z.string().trim().min(2).max(1000).parse(input.text);
  const [e] = await db
    .insert(escalations)
    .values({ orderId: null, kind: 'manual', reason: `代理 ${agent.name} 对 ${per} 对账单有疑问 Agent questions the statement`, ask: '请核对并回复 Please check and reply', note: text, createdBy: user.id })
    .returning();
  await writeAudit(db, { userId: user.id, entity: 'escalation', entityId: e!.id, action: 'create', after: e, requestId });
  await notifyBossOfEscalations(db, [e!.id]);
  return { id: e!.id };
}

/** The agent's own questions and the Boss's answers. */
export async function agentQuestions(db: DB, user: SessionUser) {
  await agentOf(db, user);
  return db
    .select({ id: escalations.id, reason: escalations.reason, note: escalations.note, status: escalations.status, decisionText: escalations.decisionText, createdAt: escalations.createdAt })
    .from(escalations)
    .where(eq(escalations.createdBy, user.id))
    .orderBy(sql`${escalations.id} desc`)
    .limit(50);
}
