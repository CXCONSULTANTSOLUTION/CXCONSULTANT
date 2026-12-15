/** Agent portal: an agent sees only its own orders, share and statements; never price, cost or profit. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { agents, customers, escalations, settlements, users } from '@/server/db/schema';
import { createSession } from '@/server/auth/session';
import { createOrder } from '@/server/services/orders';
import * as Users from '@/app/api/users/route';
import * as AOrders from '@/app/api/agent/orders/route';
import * as ASummary from '@/app/api/agent/summary/route';
import * as AStatement from '@/app/api/agent/statement/route';
import * as AAgree from '@/app/api/agent/agree/route';
import * as AQuestion from '@/app/api/agent/question/route';
import * as Orders from '@/app/api/orders/route';
import * as Customers from '@/app/api/customers/route';
import * as Settle from '@/app/api/settlements/route';
import * as Esc from '@/app/api/escalations/route';
import * as Draft from '@/app/api/assistant/draft/route';
import * as Kb from '@/app/api/kb/route';
import { makeUser, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U;
let agentToken = '', agentAId = 0, agentBId = 0;
const M = '2031-02';
const post = (path: string, token: string, body: unknown) => req(path, token, { method: 'POST', body: JSON.stringify(body) });

beforeAll(async () => {
  boss = await makeUser('ag_boss', 'boss');
  staff = await makeUser('ag_staff', 'staff', 'AGS');
  const db = getDb();
  agentAId = (await db.insert(agents).values({ name: 'AG ALPHA' }).returning())[0]!.id;
  agentBId = (await db.insert(agents).values({ name: 'AG BETA' }).returning())[0]!.id;
  const [c] = await db.insert(customers).values({ name: 'AG CUSTOMER', passportLast4: '8642', contact: '+60 12-777 8888', ownerUserId: staff.id }).returning();
  await createOrder(db, boss.session, { customerId: c!.id, staffUserId: staff.id, agentId: agentAId, sellPrice: '9876.54', cost: '5555.55', profitShare: '432.10', currency: 'RM', orderDate: `${M}-03` });
  await createOrder(db, boss.session, { customerId: c!.id, staffUserId: staff.id, agentId: agentAId, sellPrice: '700', cost: '300', profitShare: '50', currency: 'RMB', orderDate: `${M}-04` });
  await createOrder(db, boss.session, { customerId: c!.id, staffUserId: staff.id, agentId: agentBId, sellPrice: '4000', cost: '1000', profitShare: '999.99', currency: 'RM', orderDate: `${M}-05` });

  // the Boss creates the agent login
  const r = await Users.POST(post('/api/users', boss.token, { name: 'Alpha', username: 'ag_alpha', role: 'agent', agentId: agentAId }));
  expect(r.status).toBe(201);
  const id = ((await r.json()) as { user: { id: number } }).user.id;
  await db.update(users).set({ mustChangePassword: false }).where(eq(users.id, id));
  agentToken = await createSession(db, id);
});
afterAll(async () => { await closeDb(); });

describe('agent portal', () => {
  it('an agent account must name its agent', async () => {
    expect((await Users.POST(post('/api/users', boss.token, { name: 'X', username: 'ag_x', role: 'agent' }))).status).toBe(400);
    expect((await Users.POST(post('/api/users', staff.token, { name: 'X', username: 'ag_y', role: 'agent', agentId: agentAId }))).status).toBe(403);
  });

  it('shows only its own orders and share, never price, cost, profit or contact details', async () => {
    const res = await AOrders.GET(req(`/api/agent/orders?month=${M}`, agentToken));
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as { items: { share: string; currency: string }[] };
    expect(body.items.map((i) => i.share).sort()).toEqual(['432.10', '50.00']);
    for (const bad of ['9876.54', '9,876', '5555.55', '4000', '999.99', '8642', '777 8888', 'sellPrice', 'cost', 'profit"', 'AG BETA']) expect(text).not.toContain(bad);
  });

  it('summary and statement are per currency and without the sell price', async () => {
    const sum = (await (await ASummary.GET(req('/api/agent/summary', agentToken))).json()) as { outstanding: { RM: string; RMB: string } };
    expect(sum.outstanding.RM).toBe('432.10');
    expect(sum.outstanding.RMB).toBe('50.00');
    const st = await AStatement.GET(req(`/api/agent/statement?period=${M}`, agentToken));
    const text = await st.text();
    expect(text).not.toContain('9876.54');
    expect(text).not.toContain('"total"');
    expect((JSON.parse(text) as { orders: unknown[] }).orders).toHaveLength(2);
  });

  it('agrees once; the Boss sees it was the agent', async () => {
    expect((await AAgree.POST(post('/api/agent/agree', agentToken, { period: M }))).status).toBe(200);
    expect((await AAgree.POST(post('/api/agent/agree', agentToken, { period: M }))).status).toBe(409);
    const [row] = await getDb().select().from(settlements).where(eq(settlements.partyId, agentAId));
    expect(row!.status).toBe('agreed');
    const [who] = await getDb().select({ role: users.role }).from(users).where(eq(users.id, row!.agreedBy!));
    expect(who!.role).toBe('agent');
    // cannot agree a month with nothing in it
    expect((await AAgree.POST(post('/api/agent/agree', agentToken, { period: '2031-09' }))).status).toBe(400);
  });

  it('a question goes to the Boss decision list', async () => {
    const r = await AQuestion.POST(post('/api/agent/question', agentToken, { period: M, text: '分成少了 RM 20' }));
    expect(r.status).toBe(201);
    const id = ((await r.json()) as { id: number }).id;
    const [e] = await getDb().select().from(escalations).where(eq(escalations.id, id));
    expect(e!.reason).toContain('AG ALPHA');
    const list = (await (await Esc.GET(req('/api/escalations', boss.token))).json()) as { items: { id: number }[] };
    expect(list.items.some((i) => i.id === id)).toBe(true);
  });

  it('cannot use any staff or Boss API', async () => {
    expect((await Orders.GET(req('/api/orders', agentToken))).status).toBe(403);
    expect((await Customers.GET(req('/api/customers', agentToken))).status).toBe(403);
    expect((await Settle.GET(req('/api/settlements?type=agent', agentToken))).status).toBe(403);
    expect((await Esc.POST(post('/api/escalations', agentToken, { reason: 'hi' }))).status).toBe(403);
    expect((await Draft.POST(post('/api/assistant/draft', agentToken, { text: 'hi' }))).status).toBe(403);
    expect((await Kb.GET(req('/api/kb', agentToken))).status).toBe(403);
    // and staff cannot use the agent API
    expect((await AOrders.GET(req('/api/agent/orders', staff.token))).status).toBe(403);
  });
});
