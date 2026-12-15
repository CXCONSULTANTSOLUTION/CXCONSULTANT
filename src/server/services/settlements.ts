/**
 * 结算 Settlements with agents (their 分成利润 share) and suppliers (order cost), per month and per currency.
 *  owed        = agent share (or cost) on the month's non-cancelled orders
 *  paid        = agent-share (or supplier) payouts recorded for that month
 *                (a payout's "for month"; if none was given, the month it was paid)
 *  outstanding = owed − paid, unless the Boss marked the month "settled outside the app"
 * Status per party and month: open → agreed (statement agreed with them) → paid.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agents, settlements, suppliers } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { d } from '../domain/money';
import type { Currency } from '../domain/orderMath';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { writeAudit } from './audit';

export type PartyType = 'agent' | 'supplier';
const period = z.string().regex(/^\d{4}-\d{2}$/);
const partyType = z.enum(['agent', 'supplier']);

function assertMoneyRole(user: SessionUser) {
  if (user.role !== 'boss' && user.role !== 'finance') throw forbidden();
}

const owedCol = (t: PartyType) => sql.raw(t === 'agent' ? 'o.profit_share' : 'o.cost');
const partyCol = (t: PartyType) => sql.raw(t === 'agent' ? 'agent_id' : 'supplier_id');
const payoutKind = (t: PartyType) => (t === 'agent' ? 'agent_share' : 'supplier');

type Row = { party_id: number; name: string; period: string; currency: Currency; owed: string; paid: string; orders: number };

async function rawRows(db: DB, t: PartyType, opts: { period?: string; partyId?: number }) {
  const pf = opts.period ? sql`and p.per = ${opts.period}` : sql``;
  const pid = opts.partyId ? sql`and p.party_id = ${opts.partyId}` : sql``;
  const party = t === 'agent' ? sql`agents` : sql`suppliers`;
  return (await db.execute(sql`
    with owed as (
      select o.${partyCol(t)} as party_id, to_char(o.order_date, 'YYYY-MM') as per, o.currency, sum(${owedCol(t)}) as owed, count(*)::int as n
      from orders o where not o.cancelled and o.${partyCol(t)} is not null and ${owedCol(t)} > 0 group by 1, 2, 3
    ), paid as (
      select ${partyCol(t)} as party_id, coalesce(period, to_char(paid_on, 'YYYY-MM')) as per, currency, sum(amount) as paid
      from payouts where kind = ${payoutKind(t)} and reverses_payout_id is null and reversed_by_payout_id is null and ${partyCol(t)} is not null
      group by 1, 2, 3
    ), p as (
      select coalesce(owed.party_id, paid.party_id) as party_id, coalesce(owed.per, paid.per) as per, coalesce(owed.currency, paid.currency) as currency,
             coalesce(owed.owed, 0) as owed, coalesce(paid.paid, 0) as paid, coalesce(owed.n, 0) as n
      from owed full join paid on paid.party_id = owed.party_id and paid.per = owed.per and paid.currency = owed.currency
    )
    select p.party_id, x.name, p.per as period, p.currency, p.owed::text as owed, p.paid::text as paid, p.n as orders
    from p join ${party} x on x.id = p.party_id where true ${pf} ${pid}
    order by p.per desc, x.name`)) as unknown as Row[];
}

async function statusMap(db: DB, t: PartyType) {
  const rows = await db.select().from(settlements).where(eq(settlements.partyType, t));
  return new Map(rows.map((r) => [`${r.period}:${r.partyId}`, r]));
}

function status(owed: ReturnType<typeof d>, paid: ReturnType<typeof d>, stored?: { status: string; paidAmount: string | null }) {
  if (stored?.status === 'paid' && stored.paidAmount === null) return { status: 'settled_outside' as const, outstanding: d(0) };
  const outstanding = owed.minus(paid);
  if (outstanding.lte(0) && owed.gt(0)) return { status: 'paid' as const, outstanding };
  return { status: (stored?.status === 'agreed' ? 'agreed' : 'open') as 'agreed' | 'open', outstanding };
}

/** One line per party, month and currency. */
export async function settlementSummary(db: DB, user: SessionUser, input: { type: string; period?: string; onlyOutstanding?: boolean }) {
  assertMoneyRole(user);
  const t = partyType.parse(input.type);
  const per = input.period ? period.parse(input.period) : undefined;
  const [rows, st] = await Promise.all([rawRows(db, t, { period: per }), statusMap(db, t)]);
  const lines = rows.map((r) => {
    const s = status(d(r.owed), d(r.paid), st.get(`${r.period}:${r.party_id}`));
    return { partyId: r.party_id, name: r.name, period: r.period, currency: r.currency, orders: r.orders, owed: d(r.owed).toFixed(2), paid: d(r.paid).toFixed(2), outstanding: s.outstanding.toFixed(2), status: s.status };
  });
  const shown = input.onlyOutstanding ? lines.filter((l) => d(l.outstanding).gt(0)) : lines;
  const totals = { RM: d(0), RMB: d(0) };
  for (const l of shown) if (d(l.outstanding).gt(0)) totals[l.currency] = totals[l.currency].plus(l.outstanding);
  return { type: t, period: per ?? null, lines: shown, outstanding: { RM: totals.RM.toFixed(2), RMB: totals.RMB.toFixed(2) } };
}

/** Statement for one agent or supplier for one month: the orders behind it and the payments made. */
export async function settlementStatement(db: DB, user: SessionUser, input: { type: string; partyId: number; period: string }) {
  assertMoneyRole(user);
  return statementFor(db, partyType.parse(input.type), input.partyId, period.parse(input.period));
}

/** Month lines (owed, paid, outstanding, status) for one agent or supplier. No role check: callers check. */
export async function partyLines(db: DB, t: PartyType, partyId: number) {
  const [rows, st] = await Promise.all([rawRows(db, t, { partyId }), statusMap(db, t)]);
  return rows.map((r) => {
    const s = status(d(r.owed), d(r.paid), st.get(`${r.period}:${r.party_id}`));
    return { period: r.period, currency: r.currency, orders: r.orders, owed: d(r.owed).toFixed(2), paid: d(r.paid).toFixed(2), outstanding: s.outstanding.toFixed(2), status: s.status };
  });
}

/** The statement itself. No role check: callers check and strip what their reader may not see. */
export async function statementFor(db: DB, t: PartyType, partyId: number, per: string) {
  const input = { partyId };
  const party = t === 'agent'
    ? (await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.id, input.partyId)))[0]
    : (await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, input.partyId)))[0];
  if (!party) throw notFound();
  const orders = (await db.execute(sql`
    select o.id, o.order_no, o.order_date::text as order_date, c.name as customer, p.name as product, o.currency,
           (o.sell_price + o.extra_fee)::text as total, ${owedCol(t)}::text as amount
    from orders o join customers c on c.id = o.customer_id left join products p on p.id = o.product_id
    where not o.cancelled and o.${partyCol(t)} = ${input.partyId} and ${owedCol(t)} > 0 and to_char(o.order_date, 'YYYY-MM') = ${per}
    order by o.order_date, o.id`)) as unknown as { id: number; order_no: string; order_date: string; customer: string; product: string | null; currency: Currency; total: string; amount: string }[];
  const pays = (await db.execute(sql`
    select id, paid_on::text as paid_on, currency, amount::text as amount, reference, note
    from payouts where kind = ${payoutKind(t)} and ${partyCol(t)} = ${input.partyId} and reverses_payout_id is null and reversed_by_payout_id is null
      and coalesce(period, to_char(paid_on, 'YYYY-MM')) = ${per} order by paid_on`)) as unknown as { id: number; paid_on: string; currency: Currency; amount: string; reference: string | null; note: string | null }[];
  const [stored] = await db.select().from(settlements).where(and(eq(settlements.period, per), eq(settlements.partyType, t), eq(settlements.partyId, input.partyId)));
  const byCur = (['RM', 'RMB'] as const).map((c) => {
    const owed = orders.filter((o) => o.currency === c).reduce((s, o) => s.plus(o.amount), d(0));
    const paid = pays.filter((p) => p.currency === c).reduce((s, p) => s.plus(p.amount), d(0));
    const s = status(owed, paid, stored);
    return { currency: c, owed: owed.toFixed(2), paid: paid.toFixed(2), outstanding: s.outstanding.toFixed(2), status: s.status };
  }).filter((x) => d(x.owed).gt(0) || d(x.paid).gt(0));
  return { type: t, party, period: per, orders, payouts: pays, totals: byCur, stored: stored ?? null };
}

export const setStatusSchema = z.object({
  type: partyType,
  partyId: z.number().int().positive(),
  period,
  action: z.enum(['agree', 'reopen', 'settled_outside']),
});

/** Boss: mark a statement as agreed, re-open it, or record that it was settled outside the app (no money movement). */
export async function setSettlementStatus(db: DB, user: SessionUser, input: z.input<typeof setStatusSchema>, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const v = setStatusSchema.parse(input);
  const key = and(eq(settlements.period, v.period), eq(settlements.partyType, v.type), eq(settlements.partyId, v.partyId));
  const [before] = await db.select().from(settlements).where(key);
  const values =
    v.action === 'agree' ? { status: 'agreed' as const, agreedAt: new Date(), agreedBy: user.id, paidAmount: null, paidOn: null }
    : v.action === 'settled_outside' ? { status: 'paid' as const, paidAmount: null, paidOn: todayKL(), agreedAt: before?.agreedAt ?? new Date(), agreedBy: before?.agreedBy ?? user.id }
    : { status: 'open' as const, agreedAt: null, agreedBy: null, paidAmount: null, paidOn: null };
  const [after] = await db
    .insert(settlements)
    .values({ period: v.period, partyType: v.type, partyId: v.partyId, ...values })
    .onConflictDoUpdate({ target: [settlements.period, settlements.partyType, settlements.partyId], set: values })
    .returning();
  await writeAudit(db, { userId: user.id, entity: 'settlement', entityId: `${v.type}:${v.partyId}:${v.period}`, action: v.action, before, after, requestId });
  return after!;
}

/**
 * Boss: history clean-up. Every month before `before` that still shows money owed to an agent or
 * supplier is marked "settled outside the app", so only new months show as outstanding.
 */
export async function markSettledBefore(db: DB, user: SessionUser, input: { type: string; before: string }, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const t = partyType.parse(input.type);
  const before = period.parse(input.before);
  if (before > todayKL().slice(0, 7)) throw new HttpError(400, '不能选未来的月份 Month cannot be in the future');
  const { lines } = await settlementSummary(db, user, { type: t });
  const targets = [...new Set(lines.filter((l) => l.period < before && (l.status === 'open' || l.status === 'agreed') && d(l.outstanding).gt(0)).map((l) => `${l.period}|${l.partyId}`))];
  for (const k of targets) {
    const [per, id] = k.split('|');
    await setSettlementStatus(db, user, { type: t, partyId: Number(id), period: per!, action: 'settled_outside' }, requestId);
  }
  return { marked: targets.length };
}
