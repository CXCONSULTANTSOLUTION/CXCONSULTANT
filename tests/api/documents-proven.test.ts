/** Document checklist per order, and "proven" knowledge-base answers. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { products, qa } from '@/server/db/schema';
import { createOrder } from '@/server/services/orders';
import { recordPayment } from '@/server/services/payments';
import { setAiProvider, type AiRequest } from '@/server/ai/provider';
import { resetRateLimits } from '@/server/auth/rateLimit';
import * as Docs from '@/app/api/orders/[id]/documents/route';
import * as Draft from '@/app/api/assistant/draft/route';
import * as Sent from '@/app/api/assistant/sent/route';
import { makeCustomer, makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U, other: U;
let orderId = 0, qaId = 0;
const calls: AiRequest[] = [];
const post = (path: string, token: string, body: unknown) => req(path, token, { method: 'POST', body: JSON.stringify(body) });
type DocData = { items: { id: number; name: string; received: boolean }[]; received: number; total: number; missing: string[] };

beforeAll(async () => {
  boss = await makeUser('dp_boss', 'boss');
  staff = await makeUser('dp_staff', 'staff', 'DPS');
  other = await makeUser('dp_other', 'staff', 'DPO');
  const db = getDb();
  const p = (await db.insert(products).values({ name: 'DP PRODUCT', currency: 'RM', approvedPrice: '1000', documentsTemplate: ['护照首页', '白底近照', '雇主信'] }).returning())[0]!.id;
  const c = await makeCustomer('DP CUSTOMER', staff.id);
  orderId = (await createOrder(db, boss.session, { customerId: c, productId: p, staffUserId: staff.id, sellPrice: '1000', currency: 'RM', orderDate: '2031-06-01' })).id;
  qaId = (await db.insert(qa).values({ question: 'DP 要准备什么资料？', answer: '护照首页、白底近照和雇主信', status: 'approved' }).returning())[0]!.id;
  setAiProvider(async (r) => {
    calls.push(r);
    return { text: JSON.stringify({ customer_text: '要准备什么资料', reply: '需要护照首页、白底近照和雇主信。', product_guess: null, next_stage: null, follow_up_days: null, escalate: false, escalate_reason: null, tone: 'normal' }), model: 'mock', inputTokens: 1, outputTokens: 1 };
  });
});
afterAll(async () => { setAiProvider(null); await closeDb(); });
beforeEach(() => { calls.length = 0; resetRateLimits(); });

describe('document checklist', () => {
  const get = (token: string) => Docs.GET(req(`/api/orders/${orderId}/documents`, token), params({ id: String(orderId) }));
  const act = (token: string, body: unknown) => Docs.POST(post(`/api/orders/${orderId}/documents`, token, body), params({ id: String(orderId) }));

  it('starts from the product list; only the order’s own staff can see or change it', async () => {
    const d = (await (await get(staff.token)).json()) as DocData;
    expect(d.items.map((i) => i.name)).toEqual(['护照首页', '白底近照', '雇主信']);
    expect((await get(other.token)).status).toBe(404);
    expect((await act(other.token, { action: 'tick', id: d.items[0]!.id, received: true })).status).toBe(404);
  });

  it('tick, add, remove and reload', async () => {
    let d = (await (await get(staff.token)).json()) as DocData;
    d = (await (await act(staff.token, { action: 'tick', id: d.items[0]!.id, received: true })).json()) as DocData;
    expect(d).toMatchObject({ received: 1, total: 3 });
    d = (await (await act(staff.token, { action: 'add', name: 'EPF 记录' })).json()) as DocData;
    expect(d.total).toBe(4);
    expect((await act(staff.token, { action: 'add', name: 'EPF 记录' })).status).toBe(409);
    d = (await (await act(staff.token, { action: 'remove', id: d.items.find((i) => i.name === '雇主信')!.id })).json()) as DocData;
    expect(d.missing).toEqual(['白底近照', 'EPF 记录']);
    d = (await (await act(staff.token, { action: 'reload' })).json()) as DocData;
    expect(d.items.map((i) => i.name)).toContain('雇主信');
    expect(d.received).toBe(1); // reload never unticks
  });

  it('the AI is told what is still missing', async () => {
    expect((await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: '还要什么资料？' }))).status).toBe(200);
    const prompt = calls[0]!.user;
    expect(prompt).toContain('已收到资料：护照首页');
    expect(prompt).toMatch(/还缺资料：.*白底近照/);
  });
});

describe('proven answers', () => {
  it('an answer used with a customer is marked proven only when that order is paid in full', async () => {
    const d = (await (await Draft.POST(post('/api/assistant/draft', staff.token, { orderId, text: 'DP 要准备什么资料？' }))).json()) as { qaIds: number[]; draft: { reply: string } };
    expect(d.qaIds).toContain(qaId);
    await Sent.POST(post('/api/assistant/sent', staff.token, { orderId, customerText: 'DP 要准备什么资料？', aiDraft: d.draft.reply, sentText: d.draft.reply, qaIds: d.qaIds }));
    await recordPayment(getDb(), staff.session, { orderId, kind: 'deposit', amount: '300' });
    expect((await getDb().select().from(qa).where(eq(qa.id, qaId)))[0]!.proven).toBe(false);
    await recordPayment(getDb(), staff.session, { orderId, kind: 'balance' });
    expect((await getDb().select().from(qa).where(eq(qa.id, qaId)))[0]!.proven).toBe(true);
  });
});
