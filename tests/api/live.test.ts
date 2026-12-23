/** Live reminders: Telegram alerts at the right time (once), quiet hours, snooze, paid-in-full, the bell. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { alertLog, users } from '@/server/db/schema';
import { setTelegramTransport } from '@/server/telegram/send';
import { createOrder } from '@/server/services/orders';
import { recordPayment } from '@/server/services/payments';
import { inQuietHours, liveItems, sendLiveAlerts } from '@/server/services/liveAlerts';
import { todayKL } from '@/server/time';
import * as Live from '@/app/api/live/route';
import * as Webhook from '@/app/api/telegram/webhook/route';
import { BASE, makeCustomer, makeUser, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U, other: U;
let dueOrder = 0;
const tg: { method: string; body: Record<string, unknown> }[] = [];
const STAFF_CHAT = '880001', OTHER_CHAT = '880002', BOSS_CHAT = '880003';
const toChat = (c: string) => tg.filter((t) => t.method === 'sendMessage' && t.body.chat_id === c);
const noQuiet = { submit: true, collect: true, follow: true, paid: true, quietStart: '00:00', quietEnd: '00:00' };
const klLocal = (msFromNow: number) => new Date(Date.now() + msFromNow + 8 * 3600_000).toISOString().slice(0, 16);

beforeAll(async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'test-webhook-secret-123';
  setTelegramTransport(async (method, body) => { tg.push({ method, body }); return { ok: true }; });
  boss = await makeUser('lv_boss', 'boss');
  staff = await makeUser('lv_staff', 'staff', 'LVS');
  other = await makeUser('lv_other', 'staff', 'LVO');
  const db = getDb();
  await db.update(users).set({ telegramChatId: STAFF_CHAT, alertPrefs: noQuiet }).where(eq(users.id, staff.id));
  await db.update(users).set({ telegramChatId: OTHER_CHAT, alertPrefs: noQuiet }).where(eq(users.id, other.id));
  await db.update(users).set({ telegramChatId: BOSS_CHAT, alertPrefs: noQuiet }).where(eq(users.id, boss.id));
  const c = await makeCustomer('LV CUSTOMER', staff.id);
  await createOrder(db, boss.session, { customerId: c, staffUserId: staff.id, sellPrice: '1000', currency: 'RM', stage: 3, submitBy: klLocal(90 * 60_000), orderDate: '2031-07-01' });
  dueOrder = (await createOrder(db, boss.session, { customerId: c, staffUserId: staff.id, sellPrice: '2000', currency: 'RM', stage: 9, balanceDueDate: todayKL(), followUpDate: todayKL(), orderDate: '2031-07-01' })).id;
});
afterAll(async () => { setTelegramTransport(null); await closeDb(); });
beforeEach(() => { tg.length = 0; });

describe('quiet hours', () => {
  it('handles overnight ranges in KL time', () => {
    const at = (hhmm: string) => new Date(`2031-01-01T${hhmm}:00+08:00`);
    expect(inQuietHours(at('23:30'), '22:00', '08:00')).toBe(true);
    expect(inQuietHours(at('07:59'), '22:00', '08:00')).toBe(true);
    expect(inQuietHours(at('08:00'), '22:00', '08:00')).toBe(false);
    expect(inQuietHours(at('13:00'), '12:00', '14:00')).toBe(true);
    expect(inQuietHours(at('13:00'), '00:00', '00:00')).toBe(false);
  });
});

describe('Telegram live alerts', () => {
  it('sends each alert once, to the order’s own staff member only', async () => {
    await sendLiveAlerts(getDb());
    const mine = toChat(STAFF_CHAT).map((t) => String(t.body.text));
    expect(mine.some((t) => t.startsWith('📮 2 小时内要递交') && t.includes('LV CUSTOMER'))).toBe(true);
    expect(mine.some((t) => t.startsWith('💰 今天要收尾款') && t.includes('RM 2,000.00'))).toBe(true);
    expect(mine.some((t) => t.startsWith('📞 今天要跟进'))).toBe(true);
    expect(toChat(OTHER_CHAT).some((t) => String(t.body.text).includes('LV CUSTOMER'))).toBe(false);
    tg.length = 0;
    await sendLiveAlerts(getDb());
    expect(toChat(STAFF_CHAT).filter((t) => String(t.body.text).includes('LV CUSTOMER'))).toHaveLength(0);
  });

  it('holds alerts during quiet hours', async () => {
    await getDb().update(users).set({ alertPrefs: { ...noQuiet, quietStart: '00:00', quietEnd: '23:59' } }).where(eq(users.id, other.id));
    const c = await makeCustomer('LV QUIET', other.id);
    await createOrder(getDb(), boss.session, { customerId: c, staffUserId: other.id, sellPrice: '1', currency: 'RM', stage: 3, submitBy: klLocal(3600_000), orderDate: '2031-07-01' });
    await sendLiveAlerts(getDb(), new Date(`${todayKL()}T12:00:00+08:00`));
    expect(toChat(OTHER_CHAT)).toHaveLength(0);
  });

  it('snooze: only the person it was sent to; it comes back after an hour', async () => {
    const [a] = await getDb().select().from(alertLog).where(eq(alertLog.userId, staff.id)).limit(1);
    const hook = (from: string) => Webhook.POST(new Request(BASE + '/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'test-webhook-secret-123' }, body: JSON.stringify({ callback_query: { id: 'c1', from: { id: Number(from) }, data: `snz:${a!.id}` } }) }));
    await hook(OTHER_CHAT);
    expect((await getDb().select().from(alertLog).where(eq(alertLog.id, a!.id)))[0]!.resendAt).toBeNull();
    await hook(STAFF_CHAT);
    const after = (await getDb().select().from(alertLog).where(eq(alertLog.id, a!.id)))[0]!;
    expect(after.resendAt!.getTime()).toBeGreaterThan(Date.now() + 55 * 60_000);
    tg.length = 0;
    const r = await sendLiveAlerts(getDb(), new Date(Date.now() + 61 * 60_000));
    expect(r.resent).toBeGreaterThanOrEqual(1);
    expect(toChat(STAFF_CHAT).some((t) => String(t.body.text).startsWith('⏰ 再提醒'))).toBe(true);
  });

  it('tells the Boss straight away when an order is paid in full', async () => {
    await recordPayment(getDb(), staff.session, { orderId: dueOrder, kind: 'deposit', amount: '500' });
    expect(toChat(BOSS_CHAT).some((t) => String(t.body.text).startsWith('✅ 付清'))).toBe(false);
    await recordPayment(getDb(), staff.session, { orderId: dueOrder, kind: 'balance' });
    expect(toChat(BOSS_CHAT).some((t) => String(t.body.text).startsWith('✅ 付清') && String(t.body.text).includes('RM 2,000.00'))).toBe(true);
  });
});

describe('live bell', () => {
  it('shows staff only their own items, with an exact time to count down to', async () => {
    const mine = await liveItems(getDb(), staff.session);
    const sub = mine.items.find((i) => i.kind === 'submit' && i.title.includes('LV CUSTOMER'));
    expect(sub?.at).toBeTruthy();
    const theirs = await liveItems(getDb(), other.session);
    expect(theirs.items.some((i) => i.title.includes('LV CUSTOMER'))).toBe(false);
    expect((await Live.GET(req('/api/live', staff.token))).status).toBe(200);
  });
});
