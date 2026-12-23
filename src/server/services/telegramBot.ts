/**
 * Telegram: linking a user's chat (one-time deep link), the webhook (Boss Approve/Reject buttons),
 * and the scheduled messages (overdue decisions, Boss daily summary, staff morning reminders).
 */
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { authTokens, settings, users } from '../db/schema';
import type { Role, SessionUser } from '../auth/session';
import { hashToken, newToken } from '../auth/tokens';
import { HttpError } from '../http';
import { todayKL } from '../time';
import { tgCall, tgSend, appUrl } from '../telegram/send';
import { writeAudit } from './audit';
import { decideEscalation, openEscalationCount, resendOverdue } from './escalations';
import { owedByCurrency } from './money';
import { listReminders } from './reminders';

const LINK_MINUTES = 60;

/** One-time link that connects the user's Telegram chat when they press Start. */
export async function createTelegramLink(db: DB, user: SessionUser) {
  const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '').trim();
  if (!bot || !process.env.TELEGRAM_BOT_TOKEN) throw new HttpError(503, 'Telegram 还没设置 Telegram is not set up yet');
  const token = newToken().slice(0, 32); // Telegram start parameters are at most 64 characters
  await db.insert(authTokens).values({ tokenHash: hashToken(token), userId: user.id, purpose: 'telegram_link', expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000) });
  return { url: `https://t.me/${bot}?start=${token}`, expiresInMinutes: LINK_MINUTES };
}

export async function unlinkTelegram(db: DB, user: SessionUser, requestId?: string) {
  await db.update(users).set({ telegramChatId: null }).where(eq(users.id, user.id));
  await writeAudit(db, { userId: user.id, entity: 'user', entityId: user.id, action: 'telegram_unlink', requestId });
}

interface TgUpdate {
  message?: { chat?: { id?: number; type?: string }; from?: { id?: number }; text?: string };
  callback_query?: { id: string; from?: { id?: number }; data?: string; message?: { chat?: { id?: number }; message_id?: number; text?: string } };
}

async function userByChat(db: DB, chatId: string) {
  const [u] = await db
    .select({ id: users.id, name: users.name, username: users.username, role: users.role, staffName: users.staffName })
    .from(users)
    .where(and(eq(users.telegramChatId, chatId), eq(users.active, true)))
    .limit(1);
  return u;
}

/** Handles one webhook update. The caller has already checked the secret header. */
export async function handleTelegramUpdate(db: DB, update: TgUpdate): Promise<void> {
  const msg = update.message;
  if (msg?.text && msg.chat?.id) {
    const chatId = String(msg.chat.id);
    const m = /^\/start(?:\s+(\S+))?/.exec(msg.text.trim());
    if (m?.[1] && msg.chat.type === 'private') {
      const [t] = await db
        .update(authTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(authTokens.tokenHash, hashToken(m[1])), eq(authTokens.purpose, 'telegram_link'), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
        .returning({ userId: authTokens.userId });
      if (!t) {
        await tgSend(chatId, '链接无效或已过期，请在系统「我的设置」重新生成。This link is invalid or expired.');
        return;
      }
      // a chat belongs to one user only
      await db.update(users).set({ telegramChatId: null }).where(eq(users.telegramChatId, chatId));
      const [u] = await db.update(users).set({ telegramChatId: chatId }).where(eq(users.id, t.userId)).returning({ name: users.name });
      await writeAudit(db, { userId: t.userId, entity: 'user', entityId: t.userId, action: 'telegram_link' });
      await tgSend(chatId, `✅ 已连接 ${u?.name ?? ''}。以后的上报、决定和提醒会发到这里。Connected.`);
      return;
    }
    const u = await userByChat(db, chatId);
    await tgSend(chatId, u ? `你好 ${u.name}。请在系统里操作：${appUrl('/')}` : '请先在 CX 系统「我的设置」里连接 Telegram。Please link Telegram from the app first.');
    return;
  }

  const cb = update.callback_query;
  const snooze = cb?.data ? /^snz:(\d+)$/.exec(cb.data) : null;
  if (cb && snooze && cb.from?.id) {
    const { snoozeAlert } = await import('./liveAlerts');
    await snoozeAlert(db, Number(snooze[1]), String(cb.from.id), cb.id, cb.message?.chat?.id && cb.message.message_id ? { chatId: cb.message.chat.id, messageId: cb.message.message_id, text: cb.message.text ?? '' } : undefined);
    return;
  }
  if (cb?.data && cb.from?.id) {
    const m = /^esc:(\d+):([ar])$/.exec(cb.data);
    if (!m) return void (await tgCall('answerCallbackQuery', { callback_query_id: cb.id }));
    // only a Boss whose linked chat is this Telegram user may decide (private chat id = user id)
    const u = await userByChat(db, String(cb.from.id));
    if (!u || u.role !== 'boss') {
      await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: '只有老板可以决定 Only the Boss can decide', show_alert: true });
      return;
    }
    const boss: SessionUser = { ...u, role: u.role as Role, mustChangePassword: false, sessionId: 0 };
    let note: string;
    try {
      const r = await decideEscalation(db, boss, Number(m[1]), { decision: m[2] === 'a' ? 'approved' : 'rejected' });
      note = `${m[2] === 'a' ? '✅ 已批准 Approved' : '❌ 已拒绝 Rejected'}${r.applied.length ? '：' + r.applied.join('；') : ''}`;
    } catch (err) {
      note = `⚠️ ${err instanceof HttpError ? err.message : '出错了 Error'}`;
    }
    await tgCall('answerCallbackQuery', { callback_query_id: cb.id, text: note.slice(0, 190) });
    if (cb.message?.chat?.id && cb.message.message_id) {
      await tgCall('editMessageText', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: `${cb.message.text ?? ''}\n\n${note}`.slice(0, 4000) });
    }
  }
}

/* ---------- scheduled jobs (called every ~15 minutes by /api/cron/tick) ---------- */

/** Runs a job at most once per KL day, once the time of day has passed. */
async function onceADay(db: DB, name: string, atHHMM: string, now: Date, fn: () => Promise<void>): Promise<boolean> {
  const today = todayKL(now);
  const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  if (hhmm < atHHMM) return false;
  // claim the run first so two ticks never both send
  const claimed = (await db.execute(sql`
    insert into job_runs (name, last_run_on, last_run_at) values (${name}, ${today}, now())
    on conflict (name) do update set last_run_on = excluded.last_run_on, last_run_at = now()
    where job_runs.last_run_on is distinct from excluded.last_run_on
    returning name`)) as unknown as unknown[];
  if (!claimed.length) return false;
  await fn();
  return true;
}

const fmt = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

export async function bossSummaryText(db: DB, boss: SessionUser, today: string): Promise<string> {
  const [cash] = (await db.execute(sql`
    select coalesce(sum(case when o.currency = 'RM' then (case when p.kind = 'refund' then -p.amount else p.amount end) end), 0)::text as rm,
           coalesce(sum(case when o.currency = 'RMB' then (case when p.kind = 'refund' then -p.amount else p.amount end) end), 0)::text as rmb
    from payments p join orders o on o.id = p.order_id
    where p.paid_on = ${today} and p.kind <> 'reversal' and p.reversed_by_payment_id is null`)) as unknown as { rm: string; rmb: string }[];
  const owed = await owedByCurrency(db, boss);
  const [neg] = (await db.execute(sql`select count(*)::int as n from orders o where not o.cancelled and o.sell_price > 0 and o.sell_price + o.extra_fee - o.cost - o.profit_share < 0 and o.created_at::date = ${today}`)) as unknown as { n: number }[];
  const [qa] = (await db.execute(sql`select count(*)::int as n from qa where status = 'suggested' and has_price`)) as unknown as { n: number }[];
  const open = await openEscalationCount(db, boss);
  const all = await listReminders(db, boss);
  const reminders = all.filter((r) => r.kind === 'collection' && r.dueOn <= today);
  const submits = all.filter((r) => r.kind === 'submit');
  return [
    `📊 CX 今日总结 ${today}`,
    `今天收款 Received today：RM ${fmt(cash?.rm ?? 0)} · RMB ${fmt(cash?.rmb ?? 0)}`,
    `客户还欠 Owed：RM ${fmt(owed.RM.owed)}（${owed.RM.orders} 单）· RMB ${fmt(owed.RMB.owed)}（${owed.RMB.orders} 单）`,
    `今天到期/逾期要收的款 Collections due：${reminders.length} 单`,
    `7 天内要递交 Submissions：${submits.length} 单（已逾期 ${submits.filter((r) => r.overdue).length}）`,
    `待你决定 Open decisions：${open}`,
    `今天新开的亏本单 New negative-profit orders：${neg?.n ?? 0}`,
    `待批的价格知识 Price entries waiting：${qa?.n ?? 0}`,
    appUrl('/'),
  ].join('\n');
}

export async function staffDigestText(db: DB, staff: SessionUser, today: string): Promise<string | null> {
  const all = await listReminders(db, staff);
  const submits = all.filter((r) => r.kind === 'submit');
  const docs = all.filter((r) => r.kind === 'pass_expiry' || r.kind === 'passport_expiry');
  const items = all.filter((r) => r.kind !== 'submit' && r.kind !== 'pass_expiry' && r.kind !== 'passport_expiry' && r.dueOn <= today && !r.noDate);
  const open = await openEscalationCount(db, staff);
  if (!items.length && !submits.length && !docs.length && !open) return null;
  const line = (r: (typeof all)[number]) => `• ${r.overdue ? '⚠️逾期 ' : ''}${r.title}${r.amount ? ` · ${r.currency} ${fmt(r.amount)}` : ''}${r.orderNo ? ` · ${r.orderNo}` : ''}${r.kind === 'submit' && r.detail ? `\n   ${r.detail}` : ''}`;
  return [
    `☀️ 早安 ${staff.name}`,
    submits.length ? `📮 7 天内要递交 / 已逾期 Submissions：${submits.length}` : '',
    ...submits.slice(0, 10).map(line),
    items.length ? `📋 今天要做 To do today：${items.length}` : '',
    ...items.slice(0, 12).map(line),
    items.length > 12 ? `……还有 ${items.length - 12} 件` : '',
    docs.length ? `🛂 签证 3 个月内 / 护照 6 个月内到期：${docs.filter((d) => d.kind === 'pass_expiry').length} / ${docs.filter((d) => d.kind === 'passport_expiry').length} 位客户（可以推荐续签）` : '',
    open ? `你的上报还在等老板决定：${open}` : '',
    appUrl('/reminders'),
  ].filter(Boolean).join('\n');
}

export async function runScheduledJobs(db: DB, now = new Date()) {
  const [s] = await db.select({ summaryAt: settings.dailySummaryTime }).from(settings).where(eq(settings.id, 1)).limit(1);
  const today = todayKL(now);
  const linked = await db
    .select({ id: users.id, name: users.name, username: users.username, role: users.role, staffName: users.staffName, chat: users.telegramChatId })
    .from(users)
    .where(and(eq(users.active, true), sql`${users.telegramChatId} is not null`));
  const asSession = (u: (typeof linked)[number]): SessionUser => ({ id: u.id, name: u.name, username: u.username, role: u.role as Role, staffName: u.staffName, mustChangePassword: false, sessionId: 0 });

  const overdue = await resendOverdue(db, now);
  const live = await (await import('./liveAlerts')).sendLiveAlerts(db, now);
  const summary = await onceADay(db, 'boss_summary', s?.summaryAt ?? '20:00', now, async () => {
    for (const u of linked.filter((x) => x.role === 'boss')) await tgSend(u.chat!, await bossSummaryText(db, asSession(u), today));
  });
  const digest = await onceADay(db, 'staff_digest', '09:00', now, async () => {
    for (const u of linked.filter((x) => x.role === 'staff')) {
      const text = await staffDigestText(db, asSession(u), today);
      if (text) await tgSend(u.chat!, text);
    }
  });
  return { overdueResent: overdue, summarySent: summary, digestSent: digest, liveSent: live.sent, liveResent: live.resent };
}

/** Boss: point the bot's webhook at this app (uses TELEGRAM_WEBHOOK_SECRET). */
export async function setupWebhook(user: SessionUser) {
  if (user.role !== 'boss') throw new HttpError(403, '没有权限 Not allowed');
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!process.env.TELEGRAM_BOT_TOKEN || !secret || !process.env.APP_BASE_URL) throw new HttpError(503, '先在 Railway 设好 TELEGRAM_BOT_TOKEN、TELEGRAM_WEBHOOK_SECRET 和 APP_BASE_URL');
  const r = (await tgCall('setWebhook', { url: appUrl('/api/telegram/webhook'), secret_token: secret, allowed_updates: ['message', 'callback_query'] })) as { ok?: boolean; description?: string } | null;
  if (!r?.ok) throw new HttpError(502, `Telegram 设置失败 ${r?.description ?? ''}`.trim());
  return { ok: true };
}
