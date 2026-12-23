/**
 * 提醒 Reminders. Most are worked out from the orders themselves, so they can never go stale:
 *  - collection: money still owed whose balance due date is within 7 days or past, or the order has
 *    reached 收尾款 (balance) stage or later and is still owed
 *  - follow_up: follow-up date today or earlier
 *  - submit: 递交时间 within 7 days and not yet submitted (stage before 07 提交), or already late
 *  - pass_expiry: customer's visa/pass expires within 3 months (or has expired in the last 60 days)
 *  - passport_expiry: passport has less than 6 months left (or has expired)
 * (the same rules as the team's earlier Reminder Hub)
 * plus reminders people add by hand (supplier payments, agent payouts, anything else).
 * Old-sheet orders whose payment was simply never recorded are left out of collections.
 */
import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agents, customers, reminders, suppliers } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { writeAudit } from './audit';
import { UNCONFIRMED_SQL } from './money';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Adds months, keeping month ends valid (01-31 + 1 month = 02-28/29). */
const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y!, m! - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d!, last));
  return t.toISOString().slice(0, 10);
};
const addDays = (iso: string, n: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

export interface ReminderItem {
  key: string;
  kind: 'collection' | 'submit' | 'follow_up' | 'pass_expiry' | 'passport_expiry' | 'supplier_payment' | 'agent_payout' | 'custom';
  dueOn: string;
  overdue: boolean;
  title: string;
  detail: string | null;
  currency: 'RM' | 'RMB' | null;
  amount: string | null;
  orderId: number | null;
  orderNo: string | null;
  staffName: string | null;
  reminderId: number | null;
  /** exact moment (submissions), for a live countdown */
  at?: string;
  /** true when no due date is set (sorted after dated items) */
  noDate?: boolean;
}

export async function listReminders(db: DB, user: SessionUser): Promise<ReminderItem[]> {
  if (user.role === 'agent') throw forbidden();
  const today = todayKL();
  const soon = addDays(today, 7);
  const staffOnly = user.role === 'staff' ? sql`and o.staff_user_id = ${user.id}` : sql``;
  const out: ReminderItem[] = [];

  const coll = (await db.execute(sql`
    select o.id, o.order_no, o.currency, c.name as customer, u.staff_name, o.stage, o.balance_due_date::text as due,
           (o.sell_price + o.extra_fee - coalesce(r.received, 0))::text as owed
    from orders o join customers c on c.id = o.customer_id left join users u on u.id = o.staff_user_id
    left join lateral (select sum(case when p.kind = 'refund' then -p.amount else p.amount end) as received
                       from payments p where p.order_id = o.id and p.kind <> 'reversal' and p.reversed_by_payment_id is null) r on true
    where not o.cancelled and o.sell_price + o.extra_fee - coalesce(r.received, 0) > 0 and not ${UNCONFIRMED_SQL}
      and (o.balance_due_date <= ${soon} or (o.balance_due_date is null and o.stage >= 9)) ${staffOnly}
    order by o.balance_due_date nulls last limit 5000`)) as unknown as { id: number; order_no: string; currency: 'RM' | 'RMB'; customer: string; staff_name: string | null; stage: number; due: string | null; owed: string }[];
  for (const r of coll) {
    const due = r.due ?? '9999-12-31';
    out.push({ key: `col-${r.id}`, kind: 'collection', dueOn: due, noDate: !r.due, overdue: due < today, title: `收款 Collect from ${r.customer}`, detail: r.due ? null : '已到收尾款阶段，没有设到期日 At balance stage, no due date set', currency: r.currency, amount: r.owed, orderId: r.id, orderNo: r.order_no, staffName: r.staff_name, reminderId: null });
  }

  // 递交时间: within 7 days, or late, until the order reaches 07 提交 (stage index 6)
  const sub = (await db.execute(sql`
    select o.id, o.order_no, c.name as customer, p.name as product, u.staff_name, o.submit_by
    from orders o join customers c on c.id = o.customer_id left join products p on p.id = o.product_id left join users u on u.id = o.staff_user_id
    where not o.cancelled and o.stage < 6 and o.submit_by is not null and o.submit_by <= now() + interval '7 days' ${staffOnly}
    order by o.submit_by limit 5000`)) as unknown as { id: number; order_no: string; customer: string; product: string | null; staff_name: string | null; submit_by: Date | string }[];
  const nowMs = Date.now();
  for (const r of sub) {
    const at = new Date(r.submit_by);
    const diff = at.getTime() - nowMs;
    const kl = new Date(at.getTime() + 8 * 3600_000);
    const when = `${kl.toISOString().slice(0, 10)} ${kl.toISOString().slice(11, 16)} ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][kl.getUTCDay()]}`;
    const left = diff < 0
      ? `已逾期 ${diff > -3600_000 ? Math.max(1, Math.floor(-diff / 60_000)) + ' 分钟' : diff > -86_400_000 ? Math.floor(-diff / 3600_000) + ' 小时' : Math.floor(-diff / 86_400_000) + ' 天'} Late`
      : diff < 86_400_000 ? `还有 ${Math.max(1, Math.ceil(diff / 3600_000))} 小时 Hours left` : `还有 ${Math.floor(diff / 86_400_000)} 天 Days left`;
    out.push({ key: `sub-${r.id}`, kind: 'submit', at: at.toISOString(), dueOn: kl.toISOString().slice(0, 10), overdue: diff < 0, title: `递交 Submit: ${r.customer}${r.product ? ` · ${r.product}` : ''}`, detail: `${when} · ${left}`, currency: null, amount: null, orderId: r.id, orderNo: r.order_no, staffName: r.staff_name, reminderId: null });
  }

  const fu = (await db.execute(sql`
    select o.id, o.order_no, c.name as customer, u.staff_name, o.follow_up_date::text as due, o.stage
    from orders o join customers c on c.id = o.customer_id left join users u on u.id = o.staff_user_id
    where not o.cancelled and o.stage < 10 and o.follow_up_date <= ${today} ${staffOnly}
    order by o.follow_up_date limit 5000`)) as unknown as { id: number; order_no: string; customer: string; staff_name: string | null; due: string; stage: number }[];
  for (const r of fu) out.push({ key: `fu-${r.id}`, kind: 'follow_up', dueOn: r.due, overdue: r.due < today, title: `跟进 Follow up ${r.customer}`, detail: null, currency: null, amount: null, orderId: r.id, orderNo: r.order_no, staffName: r.staff_name, reminderId: null });

  const ownCust = user.role === 'staff' ? sql`and (c.owner_user_id = ${user.id} or exists (select 1 from orders o where o.customer_id = c.id and o.staff_user_id = ${user.id}))` : sql``;
  const px = (await db.execute(sql`
    select c.id, c.name, c.current_pass, c.pass_expiry::text as due, u.staff_name
    from customers c left join users u on u.id = c.owner_user_id
    where c.erased_at is null and c.pass_expiry between ${addDays(today, -60)} and ${addMonths(today, 3)} ${ownCust}
    order by c.pass_expiry limit 5000`)) as unknown as { id: number; name: string; current_pass: string | null; due: string; staff_name: string | null }[];
  for (const r of px) {
    const expired = r.due < today;
    out.push({ key: `px-${r.id}`, kind: 'pass_expiry', dueOn: r.due, overdue: expired, title: `${expired ? '签证已过期 Visa expired' : '签证快到期 Visa expiring'}: ${r.name}`, detail: `${r.due}${r.current_pass ? ` · ${r.current_pass}` : ''} · 可以推荐续签 Offer a renewal`, currency: null, amount: null, orderId: null, orderNo: null, staffName: r.staff_name, reminderId: null });
  }

  // passport with less than 6 months left (most visas need 6 months' validity)
  const pp = (await db.execute(sql`
    select c.id, c.name, c.passport_last4, c.passport_expiry::text as due, u.staff_name
    from customers c left join users u on u.id = c.owner_user_id
    where c.erased_at is null and c.passport_expiry <= ${addMonths(today, 6)} and c.passport_expiry >= ${addDays(today, -365)} ${ownCust}
    order by c.passport_expiry limit 5000`)) as unknown as { id: number; name: string; passport_last4: string | null; due: string; staff_name: string | null }[];
  for (const r of pp) {
    const expired = r.due < today;
    out.push({ key: `pp-${r.id}`, kind: 'passport_expiry', dueOn: r.due, overdue: expired, title: `${expired ? '护照已过期 Passport expired' : '护照不足 6 个月 Passport < 6 months'}: ${r.name}`, detail: `${r.due}${r.passport_last4 ? ` · 护照 ••••${r.passport_last4}` : ''} · 提醒客户换护照 Ask the customer to renew`, currency: null, amount: null, orderId: null, orderNo: null, staffName: r.staff_name, reminderId: null });
  }

  const mine = user.role === 'staff' ? or(eq(reminders.userId, user.id), eq(reminders.createdBy, user.id)) : undefined;
  const manual = await db
    .select({ r: reminders, supplier: suppliers.name, agent: agents.name, customer: customers.name })
    .from(reminders)
    .leftJoin(suppliers, eq(suppliers.id, reminders.supplierId))
    .leftJoin(agents, eq(agents.id, reminders.agentId))
    .leftJoin(customers, eq(customers.id, reminders.customerId))
    .where(and(isNull(reminders.doneAt), lte(reminders.dueOn, soon), sql`(${reminders.snoozedUntil} is null or ${reminders.snoozedUntil} <= ${today})`, mine))
    .orderBy(asc(reminders.dueOn));
  for (const { r, supplier, agent, customer } of manual) {
    const who = supplier ?? agent ?? customer;
    const label = r.kind === 'supplier_payment' ? '付供应商 Pay supplier' : r.kind === 'agent_payout' ? '付代理分成 Pay agent share' : '提醒 Reminder';
    out.push({ key: `rem-${r.id}`, kind: r.kind, dueOn: r.dueOn, overdue: r.dueOn < today, title: who ? `${label}: ${who}` : label, detail: r.note, currency: r.currency, amount: r.amount, orderId: r.orderId, orderNo: null, staffName: null, reminderId: r.id });
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export const createReminderSchema = z.object({
  kind: z.enum(['supplier_payment', 'agent_payout', 'custom', 'collection', 'follow_up']).default('custom'),
  dueOn: isoDate,
  note: z.string().trim().min(1).max(500),
  orderId: z.number().int().positive().nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  agentId: z.number().int().positive().nullable().optional(),
  currency: z.enum(['RM', 'RMB']).nullable().optional(),
  amount: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v)).nullable().optional(),
  userId: z.number().int().positive().nullable().optional(),
});

export async function createReminder(db: DB, user: SessionUser, input: z.input<typeof createReminderSchema>, requestId?: string) {
  if (user.role === 'agent') throw forbidden();
  const data = createReminderSchema.parse(input);
  if ((data.kind === 'supplier_payment' || data.kind === 'agent_payout') && user.role === 'staff') throw forbidden();
  if (data.amount && !data.currency) throw new HttpError(400, '请选币种 Choose RM or RMB');
  const [r] = await db
    .insert(reminders)
    .values({ ...data, amount: data.amount ?? null, currency: data.currency ?? null, userId: user.role === 'staff' ? user.id : (data.userId ?? null), createdBy: user.id })
    .returning();
  await writeAudit(db, { userId: user.id, entity: 'reminder', entityId: r!.id, action: 'create', after: r, requestId });
  return r!;
}

export async function updateReminder(db: DB, user: SessionUser, id: number, input: { done?: boolean; snoozeDays?: number }, requestId?: string) {
  const data = z.object({ done: z.boolean().optional(), snoozeDays: z.number().int().min(1).max(60).optional() }).parse(input);
  const [r] = await db.select().from(reminders).where(eq(reminders.id, id)).limit(1);
  if (!r) throw notFound();
  if (user.role === 'staff' && r.userId !== user.id && r.createdBy !== user.id) throw notFound();
  if (user.role === 'agent') throw forbidden();
  const set = data.done ? { doneAt: new Date(), doneBy: user.id } : data.snoozeDays ? { snoozedUntil: addDays(todayKL(), data.snoozeDays) } : {};
  const [after] = await db.update(reminders).set(set).where(eq(reminders.id, id)).returning();
  await writeAudit(db, { userId: user.id, entity: 'reminder', entityId: id, action: data.done ? 'done' : 'snooze', before: r, after, requestId });
  return after!;
}
