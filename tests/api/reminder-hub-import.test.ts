/** Importing the old Reminder Hub CSV export. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { customers, orders, payments, products } from '@/server/db/schema';
import { createOrder } from '@/server/services/orders';
import * as Imp from '@/app/api/import/reminder-hub/route';
import { makeUser, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U;
let existingCust = 0, matchOrder = 0;
const HEAD = '提交时间,星期,姓名,护照号（后4位）,项目,代理,护照有效期,签证到期日,已付押金,尾款,支付方式,尾款已付,已提交,递交状态,签证状态,护照状态,录入人';
const csv = [
  HEAD,
  '2031-05-10 14:30,周六,RHI EXISTING,••••4321,RHI PVP,,2032-01-31,2031-08-01,1000.00,2000.00,银行转账,否,是,已提交,签证有效,护照有效,RHIS',
  '2031-05-12 10:00,周一,RHI EXISTING,••••4321,RHI DP10,,2032-01-31,2031-09-01,500.00,1500.00,"支付宝, 现金",是,否,还有 2 天,签证有效,护照有效,RHIS',
  '2031-05-20 09:00,周二,"rhi new person",••••9999,RHI PVP,,2031-10-01,2031-07-01,0,3000,,否,否,还有 10 天,签证有效,护照预警,',
].join('\r\n');
const post = (token: string, body: unknown) => Imp.POST(req('/api/import/reminder-hub', token, { method: 'POST', body: JSON.stringify(body) }));
type R = { counts: { already: number; match: number; new: number; newCustomers: number; payments: number }; plan: { line: number; action: string; orderNo: string | null }[] };

beforeAll(async () => {
  boss = await makeUser('rhi_boss', 'boss');
  staff = await makeUser('rhi_staff', 'staff', 'RHIS');
  const db = getDb();
  const p = (await db.insert(products).values({ name: 'RHI PVP', currency: 'RM' }).returning())[0]!.id;
  existingCust = (await db.insert(customers).values({ name: 'RHI EXISTING', passportLast4: '4321', passExpiry: '2031-12-31', ownerUserId: staff.id }).returning())[0]!.id;
  matchOrder = (await createOrder(db, boss.session, { customerId: existingCust, productId: p, staffUserId: staff.id, sellPrice: '3000', currency: 'RM', stage: 4, orderDate: '2031-04-20' })).id;
});
afterAll(async () => { await closeDb(); });

describe('Reminder Hub import', () => {
  it('is Boss-only and refuses other files', async () => {
    expect((await post(staff.token, { csv, apply: false })).status).toBe(403);
    expect((await post(boss.token, { csv: 'a,b\n1,2', apply: false })).status).toBe(400);
  });

  it('preview changes nothing', async () => {
    const r = (await (await post(boss.token, { csv, apply: false })).json()) as R;
    expect(r.counts).toMatchObject({ match: 1, new: 2, newCustomers: 1, payments: 2 });
    expect((await getDb().select().from(customers).where(eq(customers.name, 'RHI NEW PERSON'))).length).toBe(0);
    expect((await getDb().select().from(orders).where(eq(orders.id, matchOrder)))[0]!.submitBy).toBeNull();
  });

  it('imports: matches, creates, records payments, keeps the later expiry, never duplicates', async () => {
    const r = (await (await post(boss.token, { csv, apply: true })).json()) as R;
    expect(r.counts).toMatchObject({ match: 1, new: 2 });
    const [o] = await getDb().select().from(orders).where(eq(orders.id, matchOrder));
    expect(o!.submitBy!.toISOString()).toBe('2031-05-10T06:30:00.000Z');
    expect(o!.stage).toBe(6); // 已提交
    const [c] = await getDb().select().from(customers).where(eq(customers.id, existingCust));
    expect(c!.passExpiry).toBe('2031-12-31'); // app date was later than the sheet's
    expect(c!.passportExpiry).toBe('2032-01-31');
    const [n] = await getDb().select().from(customers).where(eq(customers.name, 'RHI NEW PERSON'));
    expect(n!.passportLast4).toBe('9999');
    const created = r.plan.filter((p) => p.action === 'new').map((p) => p.orderNo!);
    const pays = await getDb().select().from(payments).where(like(payments.receiptNo, `IMP-${created[0]}%`));
    expect(pays.map((p) => `${p.kind}:${p.amount}`).sort()).toEqual(['balance:1500.00', 'deposit:500.00']);
    const [dp] = await getDb().select().from(orders).where(eq(orders.orderNo, created[0]!));
    expect(dp!.notes).toContain('支付宝, 现金');
    expect(dp!.staffUserId).toBe(staff.id);

    const again = (await (await post(boss.token, { csv, apply: true })).json()) as R;
    expect(again.counts).toMatchObject({ already: 2, new: 0 });
    expect((await getDb().select().from(payments).where(like(payments.receiptNo, `IMP-${created[0]}%`))).length).toBe(2);
  });
});
