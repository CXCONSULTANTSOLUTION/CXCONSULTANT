/**
 * 即时提醒 Live reminders.
 *  - Telegram alerts at the right moment (checked every 15 minutes, each alert sent once per person):
 *    submission due in 24 h, in 2 h, and late; balance due today and the day after; follow-up today;
 *    and, straight away, "paid in full" to the Boss. Quiet hours hold alerts until the morning.
 *    "⏰ 1 小时后再提醒" sends the same alert again an hour later.
 *  - The live bell in the app (liveItems): what needs doing now, refreshed every minute.
 */
import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { DB, DbOrTx } from '../db/client';
import { alertLog, users } from '../db/schema';
import type { Role, SessionUser } from '../auth/session';
import { todayKL } from '../time';
import { appUrl, tgCall, tgSend } from '../telegram/send';
import { UNCONFIRMED_SQL } from './money';
import { listEscalations } from './escalations';

export type AlertPrefs = { submit: boolean; collect: boolean; follow: boolean; paid: boolean; quietStart: string; quietEnd: string };
export const DEFAULT_PREFS: AlertPrefs = { submit: true, collect: true, follow: true, paid: true, quietStart: '22:00', quietEnd: '08:00' };

const klHHMM = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(11, 16);
const klWhen = (d: Date) => {
  const k = new Date(d.getTime() + 8 * 3600_000);
  return `${k.toISOString().slice(5, 10)} ${k.toISOString().slice(11, 16)} ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][k.getUTCDay()]}`;
};
const fmt = (v: string | number) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** True when `now` (KL time) is inside the quiet hours; handles overnight ranges like 22:00–08:00. */
export function inQuietHours(now: Date, start: string, end: string): boolean {
  if (!start || !end || start === end) return false;
  const t = klHHMM(now);
  return start < end ? t >= start && t < end : t >= start || t < end;
}

export function leftText(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  const span = m < 60 ? `${Math.max(1, m)} 分钟` : m < 1440 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分钟` : ''}` : `${Math.floor(m / 1440)} 天`;
  return ms < 0 ? `已逾期 ${span}` : `还有 ${span}`;
}

type SubmitRow = { id: number; order_no: string; submit_by: Date | string; staff_user_id: number | null; customer: string; product: string | null };
type CollectRow = { id: number; order_no: string; due: string; staff_user_id: number | null; customer: string; currency: 'RM' | 'RMB'; owed: string };
type FollowRow = { id: number; order_no: string; staff_user_id: number | null; customer: string; stage: number };

async function submitRows(db: DbOrTx, staffId?: number): Promise<SubmitRow[]> {
  return (await db.execute(sql`
    select o.id, o.order_no, o.submit_by, o.staff_user_id, c.name as customer, p.name as product
    from orders o join customers c on c.id = o.customer_id left join products p on p.id = o.product_id
    where not o.cancelled and o.stage < 6 and o.submit_by between now() - interval '7 days' and now() + interval '24 hours'
      ${staffId ? sql`and o.staff_user_id = ${staffId}` : sql``}
    order by o.submit_by limit 500`)) as unknown as SubmitRow[];
}

async function collectRows(db: DbOrTx, from: string, to: string, staffId?: number): Promise<CollectRow[]> {
  return (await db.execute(sql`
    select o.id, o.order_no, o.balance_due_date::text as due, o.staff_user_id, c.name as customer, o.currency,
           (o.sell_price + o.extra_fee - coalesce(r.received, 0))::text as owed
    from orders o join customers c on c.id = o.customer_id
    left join lateral (select sum(case when p.kind = 'refund' then -p.amount else p.amount end) as received
                       from payments p where p.order_id = o.id and p.kind <> 'reversal' and p.reversed_by_payment_id is null) r on true
    where not o.cancelled and o.balance_due_date between ${from} and ${to}
      and o.sell_price + o.extra_fee - coalesce(r.received, 0) > 0 and not ${UNCONFIRMED_SQL}
      ${staffId ? sql`and o.staff_user_id = ${staffId}` : sql``}
    order by o.balance_due_date limit 500`)) as unknown as CollectRow[];
}

async function followRows(db: DbOrTx, today: string, staffId?: number): Promise<FollowRow[]> {
  return (await db.execute(sql`
    select o.id, o.order_no, o.staff_user_id, c.name as customer, o.stage
    from orders o join customers c on c.id = o.customer_id
    where not o.cancelled and o.stage < 10 and o.follow_up_date = ${today}
      ${staffId ? sql`and o.staff_user_id = ${staffId}` : sql``}
    limit 500`)) as unknown as FollowRow[];
}

const addDays = (iso: string, n: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/* ---------------- the live bell ---------------- */

export interface LiveItem {
  key: string;
  kind: 'submit' | 'collect' | 'follow' | 'decision';
  title: string;
  detail: string;
  /** exact moment (submissions) so the browser can count down */
  at: string | null;
  overdue: boolean;
  href: string;
}

export async function liveItems(db: DB, user: SessionUser): Promise<{ items: LiveItem[]; count: number }> {
  if (user.role !== 'boss' && user.role !== 'staff') return { items: [], count: 0 };
  const staffId = user.role === 'staff' ? user.id : undefined;
  const today = todayKL();
  const now = Date.now();
  const items: LiveItem[] = [];
  for (const r of await submitRows(db, staffId)) {
    const at = new Date(r.submit_by);
    items.push({ key: `sub:${r.id}:${at.getTime()}`, kind: 'submit', title: `📮 递交 ${r.customer}${r.product ? ` · ${r.product}` : ''}`, detail: `${klWhen(at)} · ${r.order_no}`, at: at.toISOString(), overdue: at.getTime() < now, href: `/orders/${r.id}` });
  }
  for (const r of await collectRows(db, addDays(today, -7), today, staffId)) {
    items.push({ key: `col:${r.id}:${r.due}`, kind: 'collect', title: `💰 收尾款 ${r.customer} · ${r.currency} ${fmt(r.owed)}`, detail: `${r.due < today ? `已逾期 · 应在 ${r.due}` : '今天到期 Due today'} · ${r.order_no}`, at: null, overdue: r.due < today, href: `/orders/${r.id}` });
  }
  for (const r of await followRows(db, today, staffId)) {
    items.push({ key: `fu:${r.id}:${today}`, kind: 'follow', title: `📞 今天跟进 ${r.customer}`, detail: r.order_no, at: null, overdue: false, href: `/orders/${r.id}` });
  }
  if (user.role === 'boss') {
    for (const e of (await listEscalations(db, user, { status: 'open' })).filter((x) => x.overdue)) {
      items.push({ key: `esc:${e.id}`, kind: 'decision', title: `⏰ 待你决定 #${e.id} · ${e.kindLabel}`, detail: `${e.ageHours} 小时 · ${e.customerName ?? ''}`, at: null, overdue: true, href: `/escalations#e${e.id}` });
    }
  }
  // overdue first, then soonest
  items.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.at ?? '9').localeCompare(b.at ?? '9'));
  return { items: items.slice(0, 40), count: items.length };
}

/* ---------------- Telegram alerts ---------------- */

type Recipient = { id: number; chat: string; role: Role; prefs: AlertPrefs };

async function recipients(db: DbOrTx): Promise<{ byId: Map<number, Recipient>; bosses: Recipient[] }> {
  const rows = await db.select({ id: users.id, chat: users.telegramChatId, role: users.role, prefs: users.alertPrefs }).from(users).where(and(eq(users.active, true), isNotNull(users.telegramChatId)));
  const list = rows.map((r) => ({ id: r.id, chat: r.chat!, role: r.role as Role, prefs: { ...DEFAULT_PREFS, ...(r.prefs ?? {}) } }));
  return { byId: new Map(list.map((r) => [r.id, r])), bosses: list.filter((r) => r.role === 'boss') };
}

const buttons = (url: string, alertId: number) => [[{ text: '打开 Open', url }], [{ text: '⏰ 1 小时后再提醒 Snooze 1h', callback_data: `snz:${alertId}` }]];

/** Sends an alert once per (key, person). Returns false when held back by quiet hours or already sent. */
async function sendOnce(db: DbOrTx, to: Recipient, key: string, text: string, url: string, now: Date): Promise<boolean> {
  if (inQuietHours(now, to.prefs.quietStart, to.prefs.quietEnd)) return false;
  const [row] = await db.insert(alertLog).values({ key, userId: to.id, text, url }).onConflictDoNothing().returning({ id: alertLog.id });
  if (!row) return false;
  await tgSend(to.chat, text, buttons(url, row.id));
  return true;
}

export async function sendLiveAlerts(db: DB, now = new Date()): Promise<{ sent: number; resent: number }> {
  const { byId, bosses } = await recipients(db);
  if (!byId.size) return { sent: 0, resent: 0 };
  const today = todayKL(now);
  // an order with no staff member goes to the Boss
  const to = (staffId: number | null, kind: keyof AlertPrefs) => (staffId && byId.get(staffId) ? [byId.get(staffId)!] : staffId ? [] : bosses).filter((r) => r.prefs[kind]);
  let sent = 0;

  for (const r of await submitRows(db)) {
    const at = new Date(r.submit_by);
    const ms = at.getTime() - now.getTime();
    const stage = ms <= 0 ? 'late' : ms <= 2 * 3600_000 ? '2h' : '24h';
    const head = stage === 'late' ? '⚠️ 递交已逾期' : stage === '2h' ? '📮 2 小时内要递交' : '📮 24 小时内要递交';
    const text = `${head}：${r.customer}${r.product ? ` · ${r.product}` : ''}\n${klWhen(at)}（${leftText(ms)}）\n订单 ${r.order_no}`;
    for (const p of to(r.staff_user_id, 'submit')) if (await sendOnce(db, p, `sub${stage}:${r.id}:${at.getTime()}`, text, appUrl(`/orders/${r.id}`), now)) sent++;
  }
  for (const r of await collectRows(db, addDays(today, -1), today)) {
    const late = r.due < today;
    const text = `${late ? '⚠️ 尾款昨天到期，还没收' : '💰 今天要收尾款'}：${r.customer} · ${r.currency} ${fmt(r.owed)}\n订单 ${r.order_no}`;
    for (const p of to(r.staff_user_id, 'collect')) if (await sendOnce(db, p, `${late ? 'collate' : 'coltoday'}:${r.id}:${r.due}`, text, appUrl(`/orders/${r.id}`), now)) sent++;
  }
  for (const r of await followRows(db, today)) {
    const text = `📞 今天要跟进：${r.customer}\n订单 ${r.order_no}`;
    for (const p of to(r.staff_user_id, 'follow')) if (await sendOnce(db, p, `fu:${r.id}:${today}`, text, appUrl(`/orders/${r.id}`), now)) sent++;
  }

  // snoozed alerts come back
  let resent = 0;
  const due = await db.select().from(alertLog).where(lte(alertLog.resendAt, now));
  for (const a of due) {
    const p = byId.get(a.userId);
    if (!p || inQuietHours(now, p.prefs.quietStart, p.prefs.quietEnd)) continue;
    await db.update(alertLog).set({ resendAt: null, sentAt: now }).where(eq(alertLog.id, a.id));
    await tgSend(p.chat, `⏰ 再提醒 Reminder again\n${a.text}`, buttons(a.url ?? appUrl('/reminders'), a.id));
    resent++;
  }
  return { sent, resent };
}

/** "⏰ 1 小时后再提醒": only the person the alert was sent to can snooze it. */
export async function snoozeAlert(db: DB, alertId: number, fromChatId: string, callbackId: string, message?: { chatId: number; messageId: number; text: string }) {
  const [a] = await db.select({ id: alertLog.id, chat: users.telegramChatId }).from(alertLog).innerJoin(users, eq(users.id, alertLog.userId)).where(eq(alertLog.id, alertId)).limit(1);
  if (!a || a.chat !== fromChatId) {
    await tgCall('answerCallbackQuery', { callback_query_id: callbackId, text: '不是你的提醒 Not your reminder' });
    return false;
  }
  const at = new Date(Date.now() + 3600_000);
  await db.update(alertLog).set({ resendAt: at }).where(eq(alertLog.id, alertId));
  await tgCall('answerCallbackQuery', { callback_query_id: callbackId, text: `好，${klHHMM(at)} 再提醒你 OK, again at ${klHHMM(at)}` });
  if (message) await tgCall('editMessageText', { chat_id: message.chatId, message_id: message.messageId, text: `${message.text}\n\n⏰ 已延后到 ${klHHMM(at)}`.slice(0, 4000) });
  return true;
}

/** Straight away when an order becomes paid in full: tell the Boss. */
export async function notifyPaidInFull(db: DB, orderId: number, receiptNo: string): Promise<void> {
  const { bosses } = await recipients(db);
  const list = bosses.filter((b) => b.prefs.paid);
  if (!list.length) return;
  const [o] = (await db.execute(sql`
    select o.order_no, c.name as customer, o.currency, (o.sell_price + o.extra_fee)::text as total, u.name as staff
    from orders o join customers c on c.id = o.customer_id left join users u on u.id = o.staff_user_id where o.id = ${orderId}`)) as unknown as { order_no: string; customer: string; currency: string; total: string; staff: string | null }[];
  if (!o) return;
  const text = `✅ 付清 Paid in full：${o.customer} · ${o.currency} ${fmt(o.total)}\n订单 ${o.order_no} · 收据 ${receiptNo}${o.staff ? ` · ${o.staff}` : ''}`;
  for (const b of list) {
    // paid alerts are not held for quiet hours' snooze; they are only skipped during quiet hours
    if (inQuietHours(new Date(), b.prefs.quietStart, b.prefs.quietEnd)) continue;
    await tgSend(b.chat, text, [[{ text: '打开 Open', url: appUrl(`/orders/${orderId}`) }]]);
  }
}
