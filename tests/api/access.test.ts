/**
 * Role-access matrix: permissions are enforced on the server. Staff never receive cost, share or
 * profit, never see another staff member's orders, and cannot reach money or admin endpoints.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/server/db/client';
import { STAFF_FORBIDDEN_KEYS } from '@/server/dto/views';
import { createOrder } from '@/server/services/orders';
import { recordPayment } from '@/server/services/payments';
import * as Orders from '@/app/api/orders/route';
import * as OrderById from '@/app/api/orders/[id]/route';
import * as Products from '@/app/api/products/route';
import * as Customers from '@/app/api/customers/route';
import * as Flow from '@/app/api/money/flow/route';
import * as Movements from '@/app/api/money/movements/route';
import * as Balances from '@/app/api/money/balances/route';
import * as Payouts from '@/app/api/money/payouts/route';
import * as Accounts from '@/app/api/money/accounts/route';
import * as Review from '@/app/api/reports/review/route';
import * as Recon from '@/app/api/reports/reconciliation/route';
import * as Users from '@/app/api/users/route';
import { makeCustomer, makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staffA: U, staffB: U, finance: U;
let orderA = 0, orderB = 0;
type Flow = { total: Record<'RM' | 'RMB', { in: string; out: string; net: string }> };
let base: Flow;
const flow = async () => (await (await Flow.GET(req('/api/money/flow', boss.token))).json()) as Flow;
const delta = (a: string, b: string) => (Number(a) - Number(b)).toFixed(2);

beforeAll(async () => {
  boss = await makeUser('t_boss', 'boss');
  staffA = await makeUser('t_staffa', 'staff', 'STAFF_A');
  staffB = await makeUser('t_staffb', 'staff', 'STAFF_B');
  finance = await makeUser('t_fin', 'finance');
  const db = getDb();
  const cA = await makeCustomer('CUSTOMER A', staffA.id);
  const cB = await makeCustomer('CUSTOMER B', staffB.id);
  orderA = (await createOrder(db, boss.session, { customerId: cA, staffUserId: staffA.id, sellPrice: '1000', cost: '700', profitShare: '50', currency: 'RM' })).id;
  orderB = (await createOrder(db, boss.session, { customerId: cB, staffUserId: staffB.id, sellPrice: '800', cost: '900', currency: 'RMB' })).id;
  base = await flow();
  await recordPayment(db, boss.session, { orderId: orderA, kind: 'deposit', amount: '300' });
});
afterAll(async () => { await closeDb(); });

const hasForbidden = (body: string) => STAFF_FORBIDDEN_KEYS.filter((k) => body.includes(`"${k}"`));

describe('anonymous', () => {
  it.each([['orders', Orders.GET], ['money flow', Flow.GET], ['users', Users.GET], ['products', Products.GET]])('%s → 401', async (_n, h) => {
    expect((await h(req('/api/x'))).status).toBe(401);
  });
});

describe('staff', () => {
  it('sees only own orders, without cost/share/profit', async () => {
    const res = await Orders.GET(req('/api/orders?pageSize=100', staffA.token));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(hasForbidden(body)).toEqual([]);
    const j = JSON.parse(body) as { items: { id: number }[] };
    expect(j.items.map((o) => o.id)).toEqual([orderA]);
  });
  it('cannot open another staff member’s order (404, not 403, so it does not reveal it exists)', async () => {
    expect((await OrderById.GET(req(`/api/orders/${orderB}`, staffA.token), params({ id: String(orderB) }))).status).toBe(404);
    const own = await OrderById.GET(req(`/api/orders/${orderA}`, staffA.token), params({ id: String(orderA) }));
    expect(own.status).toBe(200);
    expect(hasForbidden(await own.text())).toEqual([]);
  });
  it('cannot filter by negative profit', async () => {
    const body = await (await Orders.GET(req('/api/orders?negativeProfit=1', staffA.token))).text();
    expect(hasForbidden(body)).toEqual([]);
  });
  it('product list has no reference cost', async () => {
    expect(hasForbidden(await (await Products.GET(req('/api/products', staffA.token))).text())).toEqual([]);
  });
  it('customer list only has own customers', async () => {
    const j = (await (await Customers.GET(req('/api/customers', staffA.token))).json()) as { items: { name: string }[] };
    expect(j.items.map((c) => c.name)).toContain('CUSTOMER A');
    expect(j.items.map((c) => c.name)).not.toContain('CUSTOMER B');
  });
  it.each([
    ['money flow', () => Flow.GET(req('/api/money/flow', staffA.token))],
    ['movements', () => Movements.GET(req('/api/money/movements', staffA.token))],
    ['balances', () => Balances.GET(req('/api/money/balances', staffA.token))],
    ['accounts', () => Accounts.GET(req('/api/money/accounts', staffA.token))],
    ['review', () => Review.GET(req('/api/reports/review', staffA.token))],
    ['reconciliation', () => Recon.GET(req('/api/reports/reconciliation', staffA.token))],
    ['users', () => Users.GET(req('/api/users', staffA.token))],
    ['payout', () => Payouts.POST(req('/api/money/payouts', staffA.token, { method: 'POST', body: JSON.stringify({ kind: 'bonus', currency: 'RM', amount: '1' }) }))],
  ])('%s → 403', async (_n, call) => expect((await call()).status).toBe(403));
});

describe('finance', () => {
  it('sees all orders with profit, but cannot record payouts or manage users', async () => {
    const j = (await (await Orders.GET(req('/api/orders?pageSize=100', finance.token))).json()) as { items: { profit?: string }[]; total: number };
    const all = (await (await Orders.GET(req('/api/orders?pageSize=1', boss.token))).json()) as { total: number };
    expect(j.total).toBe(all.total);
    expect(j.total).toBeGreaterThanOrEqual(2);
    expect(j.items.every((o) => o.profit !== undefined)).toBe(true);
    expect((await Flow.GET(req('/api/money/flow', finance.token))).status).toBe(200);
    expect((await Payouts.POST(req('/api/money/payouts', finance.token, { method: 'POST', body: JSON.stringify({ kind: 'bonus', currency: 'RM', amount: '1' }) }))).status).toBe(403);
    expect((await Users.GET(req('/api/users', finance.token))).status).toBe(403);
  });
});

describe('boss', () => {
  it('money flow keeps RM and RMB apart', async () => {
    const j = await flow();
    expect(delta(j.total.RM.in, base.total.RM.in)).toBe('300.00');
    expect(delta(j.total.RMB.in, base.total.RMB.in)).toBe('0.00');
  });
  it('records a payout; account currency must match', async () => {
    const acc = (await (await Accounts.POST(req('/api/money/accounts', boss.token, { method: 'POST', body: JSON.stringify({ name: 'Bank RM', kind: 'bank', currency: 'RM' }) }))).json()) as { id: number };
    const bad = await Payouts.POST(req('/api/money/payouts', boss.token, { method: 'POST', body: JSON.stringify({ kind: 'bonus', currency: 'RMB', amount: '10', accountId: acc.id }) }));
    expect(bad.status).toBe(400);
    const ok = await Payouts.POST(req('/api/money/payouts', boss.token, { method: 'POST', body: JSON.stringify({ kind: 'expense', category: '房租 Rent', currency: 'RM', amount: '100', accountId: acc.id }) }));
    expect(ok.status).toBe(201);
    const j = await flow();
    expect(delta(j.total.RM.out, base.total.RM.out)).toBe('100.00');
    expect(delta(j.total.RM.net, base.total.RM.net)).toBe('200.00');
  });
  it('writes without a same-origin header are refused (CSRF)', async () => {
    const r = new Request('http://localhost:3000/api/money/accounts', { method: 'POST', headers: { cookie: `cx_session=${boss.token}`, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    expect((await Accounts.POST(r)).status).toBe(403);
  });
});
