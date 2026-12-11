/** Orders, payments, receipts and reminders: rules enforced on the server. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/server/db/client';
import { customers } from '@/server/db/schema';
import { STAFF_FORBIDDEN_KEYS } from '@/server/dto/views';
import { todayKL } from '@/server/time';
import * as Orders from '@/app/api/orders/route';
import * as OrderById from '@/app/api/orders/[id]/route';
import * as Pay from '@/app/api/orders/[id]/payments/route';
import * as Reverse from '@/app/api/payments/[id]/reverse/route';
import * as Receipt from '@/app/api/payments/[id]/receipt/route';
import * as Customers from '@/app/api/customers/route';
import * as Reminders from '@/app/api/reminders/route';
import * as Accounts from '@/app/api/money/accounts/route';
import { makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staffA: U, staffB: U;
const post = (path: string, token: string, body: unknown) => req(path, token, { method: 'POST', body: JSON.stringify(body) });
const patch = (path: string, token: string, body: unknown) => req(path, token, { method: 'PATCH', body: JSON.stringify(body) });

beforeAll(async () => {
  boss = await makeUser('p2_boss', 'boss');
  staffA = await makeUser('p2_a', 'staff', 'P2A');
  staffB = await makeUser('p2_b', 'staff', 'P2B');
});
afterAll(async () => { await closeDb(); });

async function staffOrder(token: string, sellPrice = '1000', currency = 'RM') {
  const c = (await (await Customers.POST(post('/api/customers', token, { name: 'tan ah kow', passport: 'E12345678' }))).json()) as { id: number };
  const r = await Orders.POST(post('/api/orders', token, { customerId: c.id, sellPrice, currency, balanceDueDate: todayKL() }));
  expect(r.status).toBe(201);
  return { customerId: c.id, order: ((await r.json()) as { order: { id: number; orderNo: string } }).order };
}

describe('customers', () => {
  it('stores only the last 4 passport characters and upper-cases the name', async () => {
    const { customerId } = await staffOrder(staffA.token);
    const [c] = await getDb().select().from(customers).where(eq(customers.id, customerId));
    expect(c!.passportLast4).toBe('5678');
    expect(c!.name).toBe('TAN AH KOW');
    expect(JSON.stringify(c)).not.toContain('E12345678');
  });
});

describe('orders', () => {
  it('staff create an order for themselves; response has no cost/profit', async () => {
    const c = (await (await Customers.POST(post('/api/customers', staffA.token, { name: 'x' }))).json()) as { id: number };
    const r = await Orders.POST(post('/api/orders', staffA.token, { customerId: c.id, sellPrice: '500', staffUserId: boss.id }));
    const body = await r.text();
    expect(STAFF_FORBIDDEN_KEYS.filter((k) => body.includes(`"${k}"`))).toEqual([]);
    expect((JSON.parse(body) as { order: { staffUserId: number } }).order.staffUserId).toBe(staffA.id);
  });
  it('staff cannot set cost on create or edit, and cannot edit another staff member’s order', async () => {
    const { customerId, order } = await staffOrder(staffA.token);
    expect((await Orders.POST(post('/api/orders', staffA.token, { customerId, sellPrice: '1', cost: '1' }))).status).toBe(403);
    expect((await OrderById.PATCH(patch(`/api/orders/${order.id}`, staffA.token, { cost: '1' }), params({ id: String(order.id) }))).status).toBe(403);
    expect((await OrderById.PATCH(patch(`/api/orders/${order.id}`, staffB.token, { stage: 5 }), params({ id: String(order.id) }))).status).toBe(404);
    expect((await OrderById.PATCH(patch(`/api/orders/${order.id}`, staffA.token, { stage: 5, notes: 'ok' }), params({ id: String(order.id) }))).status).toBe(200);
  });
});

describe('payments and receipts', () => {
  it('full balance in one click, no overpaying, reversal brings the balance back', async () => {
    const { order } = await staffOrder(staffA.token, '1000');
    const id = String(order.id);
    const dep = await Pay.POST(post(`/api/orders/${id}/payments`, staffA.token, { kind: 'deposit', amount: '300' }), params({ id }));
    expect(dep.status).toBe(201);
    expect((await Pay.POST(post(`/api/orders/${id}/payments`, staffA.token, { kind: 'balance', amount: '701' }), params({ id }))).status).toBe(400);
    const bal = (await (await Pay.POST(post(`/api/orders/${id}/payments`, staffA.token, { kind: 'balance' }), params({ id }))).json()) as { id: number; amount: string };
    expect(bal.amount).toBe('700.00');
    const rec = (await (await Receipt.GET(req(`/api/payments/${bal.id}/receipt`, staffA.token), params({ id: String(bal.id) }))).json()) as { balanceAfter: string; passportLast4: string };
    expect(rec.balanceAfter).toBe('0.00');
    expect((await Receipt.GET(req(`/api/payments/${bal.id}/receipt`, staffB.token), params({ id: String(bal.id) }))).status).toBe(404);
    expect((await Reverse.POST(post(`/api/payments/${bal.id}/reverse`, staffA.token, { reason: 'wrong' }), params({ id: String(bal.id) }))).status).toBe(403);
    expect((await Reverse.POST(post(`/api/payments/${bal.id}/reverse`, boss.token, { reason: 'wrong amount' }), params({ id: String(bal.id) }))).status).toBe(201);
    const o = (await (await OrderById.GET(req(`/api/orders/${id}`, staffA.token), params({ id }))).json()) as { order: { balance: string } };
    expect(o.order.balance).toBe('700.00');
  });
  it('staff cannot refund or pay into another staff member’s order; account currency must match', async () => {
    const { order } = await staffOrder(staffA.token, '800', 'RMB');
    const id = String(order.id);
    expect((await Pay.POST(post(`/api/orders/${id}/payments`, staffA.token, { kind: 'refund', amount: '1' }), params({ id }))).status).toBe(403);
    expect((await Pay.POST(post(`/api/orders/${id}/payments`, staffB.token, { kind: 'deposit', amount: '1' }), params({ id }))).status).toBe(404);
    const acc = (await (await Accounts.POST(post('/api/money/accounts', boss.token, { name: 'Maybank P2', kind: 'bank', currency: 'RM' }))).json()) as { id: number };
    expect((await Pay.POST(post(`/api/orders/${id}/payments`, staffA.token, { kind: 'deposit', amount: '100', accountId: acc.id }), params({ id }))).status).toBe(400);
  });
});

describe('reminders', () => {
  it('collections show only the staff member’s own orders; staff cannot add supplier payment reminders', async () => {
    const { order } = await staffOrder(staffB.token, '999');
    const a = (await (await Reminders.GET(req('/api/reminders', staffA.token))).json()) as { items: { orderId: number | null; kind: string }[] };
    expect(a.items.some((i) => i.orderId === order.id)).toBe(false);
    const b = (await (await Reminders.GET(req('/api/reminders', staffB.token))).json()) as { items: { orderId: number | null; kind: string }[] };
    expect(b.items.some((i) => i.orderId === order.id && i.kind === 'collection')).toBe(true);
    expect((await Reminders.POST(post('/api/reminders', staffA.token, { kind: 'supplier_payment', dueOn: todayKL(), note: 'x' }))).status).toBe(403);
    expect((await Reminders.POST(post('/api/reminders', boss.token, { kind: 'supplier_payment', dueOn: todayKL(), note: 'pay 老大', currency: 'RM', amount: '500' }))).status).toBe(201);
  });
});
