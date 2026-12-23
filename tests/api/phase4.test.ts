/** Phase 4: AI assistant (mocked), knowledge base, escalations, Telegram (mocked). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { aiUsage, customers, escalations, jobRuns, messages, moneyAccounts, payments, products, qa, settings, users } from '@/server/db/schema';
import { setAiProvider, type AiRequest } from '@/server/ai/provider';
import { setTelegramTransport } from '@/server/telegram/send';
import { listConversations } from '@/server/services/assistant';
import { createCustomer, createOrder, getOrder, listOrders, updateCustomer, updateOrder } from '@/server/services/orders';
import { recordPayment } from '@/server/services/payments';
import { hashToken } from '@/server/auth/tokens';
import { authTokens } from '@/server/db/schema';
import { resetRateLimits } from '@/server/auth/rateLimit';
import * as Draft from '@/app/api/assistant/draft/route';
import * as Sent from '@/app/api/assistant/sent/route';
import * as Command from '@/app/api/assistant/command/route';
import * as Pay from '@/app/api/orders/[id]/payments/route';
import * as Esc from '@/app/api/escalations/route';
import * as Decide from '@/app/api/escalations/[id]/decide/route';
import * as Kb from '@/app/api/kb/route';
import * as KbDecide from '@/app/api/kb/[id]/route';
import * as Webhook from '@/app/api/telegram/webhook/route';
import * as Tick from '@/app/api/cron/tick/route';
import { BASE, makeCustomer, makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U, other: U;
let custId = 0, otherCustId = 0, orderId = 0, otherOrderId = 0, productId = 0;
const post = (path: string, token: string, body: unknown) => req(path, token, { method: 'POST', body: JSON.stringify(body) });

const calls: AiRequest[] = [];
let replies: string[] = [];
const okDraft = (o: Partial<Record<string, unknown>> = {}) =>
  JSON.stringify({ customer_text: '多久批？', reply: '您好，一般约 30 个工作日，仅供参考。', product_guess: 'P4 PVP', next_stage: 5, follow_up_days: 3, escalate: false, escalate_reason: null, tone: 'normal', ...o });
const tg: { method: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'test-webhook-secret-123';
  process.env.CRON_SECRET = 'test-cron-secret-12345';
  setAiProvider(async (r) => {
    calls.push(r);
    return { text: replies.shift() ?? okDraft(), model: 'mock', inputTokens: 100, outputTokens: 20 };
  });
  setTelegramTransport(async (method, body) => {
    tg.push({ method, body });
    return { ok: true };
  });
  boss = await makeUser('p4_boss', 'boss');
  staff = await makeUser('p4_staff', 'staff', 'P4S');
  other = await makeUser('p4_other', 'staff', 'P4O');
  const db = getDb();
  productId = (await db.insert(products).values({ name: 'P4 PVP', currency: 'RM', approvedPrice: '3200', referenceCost: '1111.11', processingTime: '30 个工作日' }).returning())[0]!.id;
  custId = await makeCustomer('TAN AH KOW', staff.id);
  otherCustId = await makeCustomer('TAN AH KOW', other.id); // same name, someone else's customer
  orderId = (await createOrder(db, boss.session, { customerId: custId, staffUserId: staff.id, productId, sellPrice: '3200', cost: '777.77', profitShare: '333.33', currency: 'RM', orderDate: '2030-03-01' })).id;
  otherOrderId = (await createOrder(db, boss.session, { customerId: otherCustId, staffUserId: other.id, productId, sellPrice: '3200', cost: '100', currency: 'RM', orderDate: '2030-03-01' })).id;
  await recordPayment(db, staff.session, { orderId, kind: 'deposit', amount: '1000' });
});
afterAll(async () => {
  setAiProvider(null);
  setTelegramTransport(null);
  await closeDb();
});
beforeEach(() => {
  calls.length = 0;
  replies = [];
  resetRateLimits();
});

describe('AI draft', () => {
  it('sends no cost, share, profit, passport or phone numbers, and quotes the approved price', async () => {
    const res = await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '你好 我护照 A12345678 电话 012-345 6789，PVP 多少钱多久批？' }));
    expect(res.status).toBe(200);
    const all = calls.map((c) => c.system + c.user).join('\n');
    for (const bad of ['777.77', '333.33', '1111.11', '1,111', 'A12345678', '012-345 6789', 'TAN AH KOW']) expect(all).not.toContain(bad);
    expect(all).toContain('P4 PVP：RM 3,200');
    const body = (await res.json()) as { draft: { reply: string; next_stage: number }; escalationIds: number[] };
    expect(body.draft.next_stage).toBe(5);
    expect(body.escalationIds).toEqual([]);
  });

  it('retries once on invalid JSON, then fails clearly', async () => {
    const before = (await getDb().select().from(aiUsage).where(eq(aiUsage.userId, staff.id))).length;
    replies = ['not json', okDraft()];
    expect((await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '多久' }))).status).toBe(200);
    replies = ['bad', '{"reply":1}'];
    const r = await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '多久' }));
    expect(r.status).toBe(502);
    expect((await getDb().select().from(aiUsage).where(eq(aiUsage.userId, staff.id))).length - before).toBe(4);
  });

  it('escalate / complaint create escalations once and tell the Boss on Telegram', async () => {
    await getDb().update(users).set({ telegramChatId: '9001' }).where(eq(users.id, boss.id));
    tg.length = 0;
    replies = [okDraft({ escalate: true, escalate_reason: '客户要求退款', tone: 'complaint' })];
    const r = (await (await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '太慢了我要退款！' }))).json()) as { escalationIds: number[] };
    expect(r.escalationIds).toHaveLength(2);
    const kinds = (await getDb().select().from(escalations).where(and(eq(escalations.orderId, orderId), eq(escalations.status, 'open')))).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['ai_flag', 'complaint']));
    expect(tg.filter((t) => t.method === 'sendMessage' && t.body.chat_id === '9001')).toHaveLength(2);
    replies = [okDraft({ escalate: true, tone: 'complaint' })];
    const again = (await (await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '还是很慢' }))).json()) as { escalationIds: number[] };
    expect(again.escalationIds).toEqual([]); // never a duplicate open one
  });

  it("staff cannot draft on another staff member's order or customer", async () => {
    expect((await Draft.POST(post('/api/assistant/draft', staff.token, { orderId: otherOrderId, text: 'hi' }))).status).toBe(404);
    expect((await Draft.POST(post('/api/assistant/draft', staff.token, { customerId: otherCustId, text: 'hi' }))).status).toBe(404);
  });
});

describe('save sent reply and knowledge base (decisions 14, 15)', () => {
  it('asks to save only when staff changed the draft, and strips personal data', async () => {
    const same = (await (await Sent.POST(post('/api/assistant/sent', staff.token, { orderId, customerText: '多久批？', aiDraft: '您好，一般约 30 个工作日。', sentText: '您好，一般约 30 个工作日。' }))).json()) as { proposal: unknown };
    expect(same.proposal).toBeNull();
    const changed = (await (await Sent.POST(post('/api/assistant/sent', staff.token, { orderId, customerText: 'TAN AH KOW 问：PVP 要准备什么资料？', aiDraft: '我跟同事确认后回复您。', sentText: '需要护照首页、近照和公司信，电话 012-9876543 联系我。' }))).json()) as { proposal: { question: string; answer: string; hasPrice: boolean; needsBoss: boolean } };
    expect(changed.proposal.question).not.toContain('TAN AH KOW');
    expect(changed.proposal.answer).not.toContain('012-9876543');
    expect(changed.proposal.hasPrice).toBe(false);
    const msgs = await getDb().select().from(messages).where(eq(messages.orderId, orderId));
    expect(msgs.length).toBe(4);
  });

  it('staff: a non-price fact goes live; a price goes to the Boss; only the Boss approves it', async () => {
    const fact = (await (await Kb.POST(post('/api/kb', staff.token, { question: 'PVP 要准备什么资料？', answer: '护照首页、近照、公司信' }))).json()) as { id: number; status: string };
    expect(fact.status).toBe('approved');
    const price = (await (await Kb.POST(post('/api/kb', staff.token, { question: 'Sarawak MM2H 多少钱？', answer: '现在 RM 3,200' }))).json()) as { id: number; status: string; needsBoss: boolean };
    expect(price).toMatchObject({ status: 'suggested', needsBoss: true });
    expect((await KbDecide.POST(post(`/api/kb/${price.id}`, staff.token, { action: 'approve' }), params({ id: String(price.id) }))).status).toBe(403);
    // staff list never shows the waiting price entry of someone else, only approved + own suggestions
    const staffList = (await (await Kb.GET(req('/api/kb?status=approved', staff.token))).json()) as { items: { id: number }[] };
    expect(staffList.items.map((i) => i.id)).not.toContain(price.id);
    expect((await KbDecide.POST(post(`/api/kb/${price.id}`, boss.token, { action: 'approve' }), params({ id: String(price.id) }))).status).toBe(200);
    // the Boss can undo what staff made live
    expect((await KbDecide.POST(post(`/api/kb/${fact.id}`, boss.token, { action: 'reject' }), params({ id: String(fact.id) }))).status).toBe(200);
    const rows = await getDb().select().from(qa).where(eq(qa.id, price.id));
    expect(rows[0]!.status).toBe('approved');
  });

  it('a replacing entry retires the old one when approved', async () => {
    const a = (await (await Kb.POST(post('/api/kb', boss.token, { question: 'DP10 多久？', answer: '约 2 个月' }))).json()) as { id: number };
    const b = (await (await Kb.POST(post('/api/kb', boss.token, { question: 'DP10 要多久？', answer: '现在约 6 周', replacesQaId: a.id }))).json()) as { id: number; status: string };
    expect(b.status).toBe('approved');
    expect((await getDb().select().from(qa).where(eq(qa.id, a.id)))[0]!.status).toBe('rejected');
    // undo brings the old one back
    await KbDecide.POST(post(`/api/kb/${b.id}`, boss.token, { action: 'reject' }), params({ id: String(b.id) }));
    expect((await getDb().select().from(qa).where(eq(qa.id, a.id)))[0]!.status).toBe('approved');
  });
});

describe('"Tan Ah Kow paid"', () => {
  it('finds only my own open orders, then the confirm records the balance and a receipt', async () => {
    const r = (await (await Command.POST(post('/api/assistant/command', staff.token, { text: 'Tan Ah Kow paid' }))).json()) as { understood: boolean; candidates: { orderId: number; balance: string }[] };
    expect(r.understood).toBe(true);
    expect(r.candidates.map((c) => c.orderId)).toEqual([orderId]); // not the other staff's TAN AH KOW
    expect(Number(r.candidates[0]!.balance)).toBe(2200);
    // nothing is saved until the confirm
    expect((await getDb().select().from(payments).where(eq(payments.orderId, orderId))).length).toBe(1);
    const acc = (await getDb().insert(moneyAccounts).values({ name: 'P4 Maybank', currency: 'RM', kind: 'bank' }).returning())[0]!;
    const pay = await Pay.POST(post(`/api/orders/${orderId}/payments`, staff.token, { kind: 'balance', accountId: acc.id }), params({ id: String(orderId) }));
    expect(pay.status).toBe(201);
    const p = (await pay.json()) as { receiptNo: string; amount: string };
    expect(p.receiptNo).toMatch(/^CXR-\d{5}$/);
    expect(p.amount).toBe('2200.00');
    const again = (await (await Command.POST(post('/api/assistant/command', staff.token, { text: 'Tan Ah Kow paid' }))).json()) as { candidates: unknown[] };
    expect(again.candidates).toEqual([]);
  });
  it('explains what it understands otherwise', async () => {
    const r = (await (await Command.POST(post('/api/assistant/command', staff.token, { text: '帮我查一下' }))).json()) as { understood: boolean; help: string };
    expect(r.understood).toBe(false);
    expect(r.help).toContain('paid');
  });
});

describe('escalations', () => {
  it('staff raise one and a refund request; Boss decides; the refund is recorded', async () => {
    const m = await Esc.POST(post('/api/escalations', staff.token, { orderId, reason: '客户想改日期', note: '可以吗？' }));
    expect(m.status).toBe(201);
    const dup = await Esc.POST(post('/api/escalations', staff.token, { orderId, reason: '再问一次' }));
    expect(dup.status).toBe(409);
    const ref = (await (await Esc.POST(post('/api/escalations', staff.token, { orderId, kind: 'refund', reason: '客户取消', amount: '500' }))).json()) as { id: number };
    expect((await Decide.POST(post(`/api/escalations/${ref.id}/decide`, staff.token, { decision: 'approved' }), params({ id: String(ref.id) }))).status).toBe(403);
    const d = await Decide.POST(post(`/api/escalations/${ref.id}/decide`, boss.token, { decision: 'approved' }), params({ id: String(ref.id) }));
    expect(d.status).toBe(200);
    const refunds = await getDb().select().from(payments).where(and(eq(payments.orderId, orderId), eq(payments.kind, 'refund')));
    expect(refunds.map((p) => p.amount)).toEqual(['500.00']);
  });

  it('a Boss answer in words leads to "save to knowledge base?"', async () => {
    const [e] = await getDb().select().from(escalations).where(and(eq(escalations.orderId, orderId), eq(escalations.kind, 'ai_flag'), eq(escalations.status, 'open')));
    const r = (await (await Decide.POST(post(`/api/escalations/${e!.id}/decide`, boss.token, { decision: 'approved', text: '退款按合同扣除已产生的费用后退回' }), params({ id: String(e!.id) }))).json()) as { proposal: { answer: string; needsBoss: boolean } | null };
    expect(r.proposal?.answer).toContain('退款');
    expect(r.proposal?.needsBoss).toBe(false);
  });

  it("staff never see the profit figure in a negative-profit reason, nor others' escalations", async () => {
    const neg = (await createOrder(getDb(), boss.session, { customerId: custId, staffUserId: staff.id, productId, sellPrice: '3200', cost: '9999', currency: 'RM', orderDate: '2030-03-02' })).id;
    const list = (await (await Esc.GET(req('/api/escalations?status=all', staff.token))).json()) as { items: { orderId: number; kind: string; reason: string }[] };
    const item = list.items.find((i) => i.orderId === neg && i.kind === 'negative_profit');
    expect(item).toBeTruthy();
    expect(item!.reason).not.toMatch(/-?\d{3,}/);
    expect(list.items.some((i) => i.orderId === otherOrderId)).toBe(false);
  });
});

describe('Telegram', () => {
  const hook = (body: unknown, secret = 'test-webhook-secret-123') =>
    new Request(BASE + '/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(body) });

  it('rejects requests without the secret', async () => {
    expect((await Webhook.POST(hook({}, 'wrong'))).status).toBe(403);
  });

  it('links a chat with a one-time /start token', async () => {
    const token = 'p4linktoken1234567890';
    await getDb().insert(authTokens).values({ tokenHash: hashToken(token), userId: staff.id, purpose: 'telegram_link', expiresAt: new Date(Date.now() + 3600_000) });
    await Webhook.POST(hook({ message: { chat: { id: 7001, type: 'private' }, from: { id: 7001 }, text: `/start ${token}` } }));
    expect((await getDb().select().from(users).where(eq(users.id, staff.id)))[0]!.telegramChatId).toBe('7001');
    // used once only
    await Webhook.POST(hook({ message: { chat: { id: 7002, type: 'private' }, from: { id: 7002 }, text: `/start ${token}` } }));
    expect((await getDb().select().from(users).where(eq(users.id, staff.id)))[0]!.telegramChatId).toBe('7001');
  });

  it('Approve buttons work only from the Boss chat', async () => {
    const created = (await (await Esc.POST(post('/api/escalations', staff.token, { reason: '能不能周日办？' }))).json()) as { id: number };
    await Webhook.POST(hook({ callback_query: { id: 'cb1', from: { id: 7001 }, data: `esc:${created.id}:a` } })); // staff chat
    expect((await getDb().select().from(escalations).where(eq(escalations.id, created.id)))[0]!.status).toBe('open');
    await Webhook.POST(hook({ callback_query: { id: 'cb2', from: { id: 9001 }, data: `esc:${created.id}:a`, message: { chat: { id: 9001 }, message_id: 5, text: 'x' } } }));
    expect((await getDb().select().from(escalations).where(eq(escalations.id, created.id)))[0]!.status).toBe('approved');
    // the staff member is told
    expect(tg.some((t) => t.method === 'sendMessage' && t.body.chat_id === '7001' && String(t.body.text).includes(`#${created.id}`))).toBe(true);
  });

  it('cron tick needs the secret and sends the daily summary once', async () => {
    const tick = (secret: string) => Tick.POST(new Request(BASE + '/api/cron/tick', { method: 'POST', headers: { authorization: `Bearer ${secret}` } }));
    expect((await tick('nope')).status).toBe(403);
    await getDb().update(settings).set({ dailySummaryTime: '00:00' }).where(eq(settings.id, 1));
    await getDb().delete(jobRuns);
    tg.length = 0;
    const r1 = (await (await tick('test-cron-secret-12345')).json()) as { summarySent: boolean };
    const r2 = (await (await tick('test-cron-secret-12345')).json()) as { summarySent: boolean };
    expect(r1.summarySent).toBe(true);
    expect(r2.summarySent).toBe(false);
    const summary = tg.find((t) => t.body.chat_id === '9001' && String(t.body.text).includes('今日总结'));
    expect(summary).toBeTruthy();
    expect(String(summary!.body.text)).toMatch(/RM .*RMB/);
  });
});

describe('chat list', () => {
  it("previews each customer's own last message and open orders", async () => {
    const db = getDb();
    const a = await makeCustomer('LIST CUSTOMER A', staff.id);
    const b = await makeCustomer('LIST CUSTOMER B', staff.id);
    await createOrder(db, boss.session, { customerId: a, staffUserId: staff.id, productId, sellPrice: '3200', cost: '100', currency: 'RM', orderDate: '2030-03-01' });
    await db.insert(messages).values([
      { customerId: a, direction: 'customer', text: 'first from A' },
      { customerId: b, direction: 'customer', text: 'only from B' },
      { customerId: a, direction: 'staff', sentText: 'last to A' },
    ]);
    const items = await listConversations(db, staff.session, 'LIST CUSTOMER');
    expect(items.find((c) => c.id === a)).toMatchObject({ lastText: 'last to A', openOrders: 1 });
    expect(items.find((c) => c.id === b)).toMatchObject({ lastText: 'only from B', openOrders: 0 });
  });
});

describe('合规复核 products', () => {
  it('asks the Boss once for a new order and not again on later edits', async () => {
    const db = getDb();
    const [p] = await db.insert(products).values({ name: 'P4 REVIEW', currency: 'RM', approvedPrice: '900', status: 'compliance_review' }).returning();
    const o = await createOrder(db, staff.session, { customerId: custId, staffUserId: staff.id, productId: p!.id, sellPrice: '900', currency: 'RM', orderDate: '2030-03-01' });
    const kinds = async () => (await db.select().from(escalations).where(and(eq(escalations.orderId, o.id), eq(escalations.kind, 'compliance')))).length;
    expect(await kinds()).toBe(1);
    await db.update(escalations).set({ status: 'approved' }).where(eq(escalations.orderId, o.id));
    await updateOrder(db, staff.session, o.id, { stage: 1 });
    expect(await kinds()).toBe(1);
  });
});

describe('sensitive cases (R08)', () => {
  const open = async (id: number) => (await getDb().select().from(escalations).where(and(eq(escalations.orderId, id), eq(escalations.kind, 'sensitive')))).length;
  const order = async (extra: object = {}) => (await createOrder(getDb(), staff.session, { customerId: custId, productId, sellPrice: '3200', currency: 'RM', orderDate: '2030-03-01', ...extra })).id;

  it('goes to the Boss even when the AI does not ask, and only once', async () => {
    const id = await order();
    const text = '我已经逾期三个月了，怎么办？';
    replies = [okDraft({ customer_text: text }), okDraft({ customer_text: text })];
    for (let i = 0; i < 2; i++) expect((await Draft.POST(post('/api/assistant/draft', staff.token, { orderId: id, text }))).status).toBe(200);
    expect(await open(id)).toBe(1);
    expect(calls[0]!.user).toContain('敏感个案');
  });
  it('is caught in a screenshot the AI reads', async () => {
    const id = await order();
    replies = [okDraft({ customer_text: 'My friend was arrested yesterday' })];
    await Draft.POST(post('/api/assistant/draft', staff.token, { orderId: id, text: '看截图' }));
    expect(await open(id)).toBe(1);
  });
  it('is caught when staff reply without the AI, and without an order', async () => {
    const id = await order();
    await Sent.POST(post('/api/assistant/sent', staff.token, { orderId: id, customerText: '我在黑名单', sentText: '请稍等' }));
    expect(await open(id)).toBe(1);
    const c = await makeCustomer('NO ORDER SENSITIVE', staff.id);
    for (let i = 0; i < 2; i++) await Sent.POST(post('/api/assistant/sent', staff.token, { customerId: c, customerText: '我被捕过', sentText: '请稍等' }));
    expect((await getDb().select().from(escalations).where(eq(escalations.kind, 'sensitive'))).filter((e) => e.note?.includes('NO ORDER SENSITIVE'))).toHaveLength(1);
  });
  it('is caught in order notes once, and "未逾期" is not a case', async () => {
    const id = await order({ notes: '客户逾期 20 天' });
    expect(await open(id)).toBe(1);
    await getDb().update(escalations).set({ status: 'approved' }).where(eq(escalations.orderId, id));
    await updateOrder(getDb(), staff.session, id, { stage: 5 });
    expect(await open(id)).toBe(1);
    expect(await open(await order({ notes: '未逾期，没有黑名单' }))).toBe(0);
  });
});

describe('learning from staff replies', () => {
  it('shows the AI how staff changed similar drafts, without prices, sensitive cases or names', async () => {
    const c = await makeCustomer('LEARN CUSTOMER', other.id);
    const say = (customerText: string, aiDraft: string, sentText: string) => Sent.POST(post('/api/assistant/sent', other.token, { customerId: c, customerText, aiDraft, sentText }));
    await say('照片要什么背景颜色？', '照片需要白色背景。', 'LEARN CUSTOMER 您好～ 照片白底就可以哦，手机拍也行');
    await say('照片背景颜色拍照多少钱？', '不清楚', '照片 RM 25 一套');
    await say('照片背景颜色，我逾期了可以拍吗？', '可以', '逾期也能拍照片哦');
    await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '请问照片背景颜色要什么？' }));
    const u = calls[0]!.user;
    expect(u).toContain('AI 草稿：照片需要白色背景。');
    expect(u).toContain('照片白底就可以哦，手机拍也行');
    for (const bad of ['LEARN CUSTOMER', 'RM 25', '逾期也能拍']) expect(u).not.toContain(bad);
  });
});

describe('申请号, age and location', () => {
  it('saves them, dates the age, and finds an order by its application number', async () => {
    const db = getDb();
    const c = await createCustomer(db, staff.session, { name: 'field test', age: 25, location: '古晋' });
    const o = await createOrder(db, staff.session, { customerId: c.id, sellPrice: '1', orderDate: '2030-03-01', applicationNo: 'APP-7788' });
    expect((await listOrders(db, staff.session, { q: 'app-7788' })).items.map((x) => x.id)).toEqual([o.id]);
    expect((await listOrders(db, other.session, { q: 'app-7788' })).items).toHaveLength(0);
    await updateOrder(db, staff.session, o.id, { applicationNo: 'APP-9900' });
    expect((await getOrder(db, staff.session, o.id)).applicationNo).toBe('APP-9900');
    await db.update(customers).set({ ageNotedOn: '2020-01-01' }).where(eq(customers.id, c.id));
    expect(await updateCustomer(db, staff.session, c.id, { age: 25, location: '吉隆坡' })).toMatchObject({ age: 25, ageNotedOn: '2020-01-01', location: '吉隆坡' });
    expect((await updateCustomer(db, staff.session, c.id, { age: 26 })).ageNotedOn).not.toBe('2020-01-01');
  });
});
