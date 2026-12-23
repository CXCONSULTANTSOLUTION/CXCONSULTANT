/** Importing the current system's Supabase CSV exports without creating anything twice. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { customers, orders, payments, payouts, products, reminders } from '@/server/db/schema';
import { nextOrderNo } from '@/server/services/orders';
import * as Sb from '@/app/api/import/supabase/route';
import * as ConfirmOld from '@/app/api/payments/confirm-old/route';
import { reversePayment } from '@/server/services/payments';
import { BASE, makeUser, req } from './helpers';
import { SESSION_COOKIE } from '@/server/auth/session';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U;
const H = 'id,name,passport,followup,agent,project,submit_date,pass_to,extra_fee,deposit,cost_type,price,cost,payment,visa_date,progress,status,month,note,created_at,customer_no,remark,share_profit,deleted_at,payment_confirmed_at';
const CUSTOMERS = [
  H,
  'u1,SB EXISTING,A11112222,SBS,,SB PVP,2031-08-01,,0,500,RM,3000,2000,银行转账,,审批中,未完成,,changed in supabase,2031-08-01 10:00:00+00,9001,,0,,',
  'u2,SB NEW,E12345678,SBS,,SB PVP,2031-08-03,,0,1000,RM,4000,2500,支付宝,2032-01-01,待递交,未完成,,,2031-08-03 10:00:00+00,9002,vip,100,,2031-08-10 09:00:00+00',
  'u3,SB GONE,X99998888,SBS,,SB PVP,2031-08-04,,0,0,RM,100,50,,,待递交,未完成,,,2031-08-04 10:00:00+00,9003,,0,2031-08-05 00:00:00+00,',
].join('\n');
const PROJECTS = ['id,name,cost,status,sort_order,created_at,deleted_at', 'p1,SB PVP,-800,已启用,1,2031-01-01,', 'p2,SB NEW PROJECT,1200,已启用,2,2031-01-01,', 'p3,SB OLD,10,已启用,3,2031-01-01,2031-02-01'].join('\n');
const FINANCE = [
  'id,date,category,description,amount,payment,person,note,status,created_at,deleted_at',
  'f1,2031-08-01,租金,八月房租,3500,银行转账,ADAM,,已付款,2031-08-01,',
  'f2,2031-08-02,代理分成,乐乐 7月,1200,,ADAM,,已付款,2031-08-02,',
  'f3,2031-08-03,水电,"电费, 网费",420.50,,,,待付款,2031-08-03,',
  'f4,2031-08-04,租金,删掉的,1,,,,已付款,2031-08-04,2031-08-05',
].join('\n');
const CLAIMS = ['id,date,person,category,description,amount,note,created_at,deleted_at,deleted_by,delete_reason,created_by', 'c1,2031-08-05,静香,交通,Grab 去移民局,35.5,,2031-08-05,,,,'].join('\n');

function upload(token: string, files: [string, string][], apply: boolean) {
  const fd = new FormData();
  for (const [name, text] of files) fd.append('files', new File([text], name));
  fd.append('apply', apply ? '1' : '0');
  return Sb.POST(new Request(BASE + '/api/import/supabase', { method: 'POST', body: fd, headers: { cookie: `${SESSION_COOKIE}=${token}`, origin: BASE } }));
}
type R = { apply: boolean; plan: { customers?: { updates: number; news: number; deleted: number; nameMismatch: number }; projects?: { matched: number; news: number; rmb: number; deleted: number }; finance?: { expenses: number; unpaid: number; skippedProfitSide: number; already: number; deleted: number }; claims?: { claims: number; already: number } }; customers: { created?: number; updated?: number }; warnings: string[] };

beforeAll(async () => {
  boss = await makeUser('sb_boss', 'boss');
  staff = await makeUser('sb_staff', 'staff', 'SBS');
  const db = getDb();
  await db.insert(products).values({ name: 'SB PVP', currency: 'RM' }).onConflictDoNothing();
  const [c] = await db.insert(customers).values({ name: 'SB EXISTING', passportLast4: '2222' }).returning();
  await db.insert(orders).values({ orderNo: await nextOrderNo(db, '2031-08-01'), customerId: c!.id, currency: 'RM', sellPrice: '3000', orderDate: '2031-08-01', source: 'import', importKey: 'export:9001' });
});
afterAll(async () => { await closeDb(); });

describe('Supabase import', () => {
  it('is Boss-only and accepts only the four tables', async () => {
    expect((await upload(staff.token, [['customers.csv', CUSTOMERS]], false)).status).toBe(403);
    expect((await upload(boss.token, [['users.csv', 'a']], false)).status).toBe(400);
  });

  it('preview: counts updates, new orders and deleted rows, and changes nothing', async () => {
    const r = (await (await upload(boss.token, [['customers_rows.csv', CUSTOMERS], ['projects.csv', PROJECTS], ['finance.csv', FINANCE], ['claims.csv', CLAIMS]], false)).json()) as R;
    expect(r.plan.customers).toMatchObject({ updates: 1, news: 1, deleted: 1, nameMismatch: 0 });
    expect(r.plan.projects).toMatchObject({ matched: 1, news: 1, rmb: 1, deleted: 1 });
    expect(r.plan.finance).toMatchObject({ expenses: 1, unpaid: 1, skippedProfitSide: 1, deleted: 1 });
    expect(r.plan.claims).toMatchObject({ claims: 1 });
    expect((await getDb().select().from(orders).where(eq(orders.importKey, 'export:9002'))).length).toBe(0);
    expect((await getDb().select().from(payouts).where(like(payouts.reference, 'sb:%'))).length).toBe(0);
  });

  it('imports once: new order with last-4 passport only, expenses, claims, products; re-running adds nothing', async () => {
    const files: [string, string][] = [['customers.csv', CUSTOMERS], ['projects.csv', PROJECTS], ['finance.csv', FINANCE], ['claims.csv', CLAIMS]];
    const r = (await (await upload(boss.token, files, true)).json()) as R;
    expect(r.customers.created).toBe(1);
    const [o] = await getDb().select().from(orders).where(eq(orders.importKey, 'export:9002'));
    expect(o!.sellPrice).toBe('4000.00');
    expect(JSON.stringify(o!.importRef)).not.toContain('E12345678');
    const [c] = await getDb().select().from(customers).where(eq(customers.id, o!.customerId));
    expect(c!.passportLast4).toBe('5678');
    expect((await getDb().select().from(orders).where(eq(orders.importKey, 'export:9003'))).length).toBe(0); // deleted
    const [p] = await getDb().select().from(products).where(eq(products.name, 'SB PVP'));
    expect(p).toMatchObject({ currency: 'RMB', referenceCost: '800.00' });
    expect((await getDb().select().from(products).where(eq(products.name, 'SB NEW PROJECT'))).length).toBe(1);
    const sbPay = await getDb().select().from(payouts).where(like(payouts.reference, 'sb:%'));
    expect(sbPay.map((x) => `${x.category}:${x.amount}`).sort()).toEqual(['报销 Claims:35.50', '租金:3500.00']);
    expect((await getDb().select().from(reminders).where(like(reminders.note, '%[sb:finance:f3]%'))).length).toBe(1);

    const again = (await (await upload(boss.token, files, true)).json()) as R;
    expect(again.customers.created).toBe(0);
    expect(again.plan.finance).toMatchObject({ expenses: 0, already: 2 });
    expect(again.plan.claims).toMatchObject({ claims: 0, already: 1 });
    expect((await getDb().select().from(payouts).where(like(payouts.reference, 'sb:%'))).length).toBe(2);
    expect((await getDb().select().from(orders).where(eq(orders.importKey, 'export:9002'))).length).toBe(1);
  });

  it('refuses to import orders when the numbers point at different customers', async () => {
    const bad = [H, 'u9,SOMEONE ELSE,A1,SBS,,SB PVP,2031-08-01,,0,0,RM,1,1,,,待递交,未完成,,,2031-08-01,9001,,0,,'].join('\n');
    const r = (await (await upload(boss.token, [['customers.csv', bad]], true)).json()) as R;
    expect(r.plan.customers!.nameMismatch).toBe(1);
    expect(r.warnings.join(' ')).toContain('没有导入订单');
    const [c] = await getDb().select({ name: customers.name }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.importKey, 'export:9001'));
    expect(c!.name).toBe('SB EXISTING');
  });

  const row = (no: string, name: string, pass: string, product: string, deposit: string, paidAt = '') =>
    `x${no},${name},${pass},SBS,,${product},2031-08-03,,0,${deposit},RM,4000,2500,x,,待付款,未完成,,,2031-08-03,${no},,0,,${paidAt}`;
  const importRows = async (rows: string[], anyway: string[] = []) => {
    const fd = new FormData();
    fd.append('files', new File([[H, ...rows].join('\n')], 'customers.csv'));
    fd.append('apply', '1');
    for (const k of anyway) fd.append('importAnyway', k);
    const res = await Sb.POST(new Request(BASE + '/api/import/supabase', { method: 'POST', body: fd, headers: { cookie: `${SESSION_COOKIE}=${boss.token}`, origin: BASE } }));
    expect(res.status).toBe(200);
    return (await res.json()) as { plan: { customers: { possibleDuplicates: { no: string; existingOrderNo: string }[] } }; warnings: string[] };
  };
  const order = async (no: string) => (await getDb().select().from(orders).where(eq(orders.importKey, `export:${no}`)))[0];
  const paidOn = async (no: string) => (await getDb().select().from(payments).where(eq(payments.orderId, (await order(no))!.id)).orderBy(payments.id)).map((p) => `${p.kind}:${p.amount}:${p.paidOn}`);
  const appOrder = async (name: string, last4: string, orderDate: string) => {
    const db = getDb();
    const [c] = await db.insert(customers).values({ name, passportLast4: last4, contact: 'typed in app' }).returning();
    const [o] = await db.insert(orders).values({ orderNo: await nextOrderNo(db, orderDate), customerId: c!.id, sellPrice: '4000', orderDate }).returning();
    return { c: c!, o: o! };
  };

  it('adds only the money received since the last import', async () => {
    await importRows([row('9100', 'LATER PAY', 'E12345100', 'SB PVP', '1000')]);
    await importRows([row('9100', 'LATER PAY', 'E12345100', 'SB PVP', '4000', '2031-08-10 09:00:00+00')]);
    await importRows([row('9100', 'LATER PAY', 'E12345100', 'SB PVP', '4000', '2031-08-10 09:00:00+00')]);
    expect(await paidOn('9100')).toEqual(['deposit:1000.00:2031-08-03', 'balance:3000.00:2031-08-10']);
  });

  it('does not add money the app already has, and reports differences instead of guessing', async () => {
    await importRows([row('9101', 'BOTH PAY', 'E12345101', 'SB PVP', '1000')]);
    const id = (await order('9101'))!.id;
    await getDb().insert(payments).values({ orderId: id, kind: 'balance', amount: '3000', paidOn: '2031-08-09', receiptNo: 'T-9101' });
    await importRows([row('9101', 'BOTH PAY', 'E12345101', 'SB PVP', '4000')]);
    expect(await paidOn('9101')).toHaveLength(2);
    await getDb().insert(payments).values({ orderId: id, kind: 'refund', amount: '500', paidOn: '2031-08-11', receiptNo: 'T-9101R' });
    const r = await importRows([row('9101', 'BOTH PAY', 'E12345101', 'SB PVP', '4000')]);
    expect(await paidOn('9101')).toHaveLength(3);
    expect(r.warnings.join(' ')).toContain('NO 9101');
  });

  it('uses a customer already in the app, also when the passport column is masked to the last 4', async () => {
    const { c } = await appOrder('IN APP', '5102', '2031-01-01'); // old order: not the same one
    await importRows([row('9102', 'IN APP', '5102', 'SB PVP', '1000')]);
    expect((await order('9102'))!.customerId).toBe(c.id);
    const same = await getDb().select().from(customers).where(eq(customers.name, 'IN APP'));
    expect(same.map((x) => x.contact)).toEqual(['typed in app']);
  });

  it('leaves out an order that looks like one in the app until the Boss says it is different', async () => {
    const { c, o } = await appOrder('SAME ORDER', '5103', '2031-08-05');
    const rows = [row('9103', 'SAME ORDER', 'E12345103', 'SB PVP', '1000'), row('9104', 'SAME ORDER', 'E12345103', 'SB PVP', '0')];
    const r = await importRows(rows);
    expect(r.plan.customers.possibleDuplicates).toMatchObject([{ no: '9103', existingOrderNo: o.orderNo }]);
    expect(await order('9103')).toBeUndefined();
    expect(await order('9104')).toBeDefined(); // one order in the app stands for one row only
    await importRows(rows, ['export:9103']);
    expect((await order('9103'))!.customerId).toBe(c.id);
  });

  it('never makes a second product for another spelling of the same service', async () => {
    await importRows([row('9105', 'SPELLING', 'E12345105', '西马学生证两年(1年+1年)', '0')]);
    await upload(boss.token, [['projects.csv', 'id,name,cost,status,sort_order,created_at,deleted_at\np9,西马学生证两年(1年+1年),100,已启用,1,2031-01-01,']], true);
    expect((await getDb().select().from(products).where(like(products.name, '西马学生证%'))).length).toBe(1);
  });

  it('reads "null" from the SQL Editor export as empty, not as a deletion date', async () => {
    await importRows([row('9106', 'NULL CELLS', '5106', 'SB PVP', '1000').replace(/,,0,,$/, ',null,0,null,null')]);
    expect(await order('9106')).toBeDefined();
    expect(await paidOn('9106')).toEqual(['deposit:1000.00:2031-08-03']);
  });

  it('records the missing balance only for completed old orders the Boss ticks', async () => {
    const done = (no: string) => row(no, `OLD ${no}`, `E1234${no}`, 'SB PVP', '1000').replace('待付款,未完成', '审批中,已完成');
    const rows = [done('9107'), done('9108'), row('9109', 'OLD 9109', 'E12349109', 'SB PVP', '1000')];
    await importRows(rows);
    const id = async (no: string) => (await order(no))!.id;
    const confirm = async (nos: string[], token = boss.token) => ConfirmOld.POST(req('/api/payments/confirm-old', token, { method: 'POST', body: JSON.stringify({ orderIds: await Promise.all(nos.map(id)) }) }));
    expect((await confirm(['9107'], staff.token)).status).toBe(403);
    // 9109 is not completed, so it is skipped even when sent
    expect(await (await confirm(['9107', '9109'])).json()).toMatchObject({ confirmed: 1, skipped: 1, RM: '3000.00', RMB: '0.00' });
    expect(await paidOn('9107')).toEqual(['deposit:1000.00:2031-08-03', 'balance:3000.00:2031-08-03']);
    expect(await paidOn('9108')).toHaveLength(1);
    expect(await paidOn('9109')).toHaveLength(1);
    expect(await (await confirm(['9107'])).json()).toMatchObject({ confirmed: 0, skipped: 1 }); // twice adds nothing
    const again = await importRows(rows);
    expect(await paidOn('9107')).toHaveLength(2);
    expect(again.warnings.join(' ')).not.toContain('NO 9107');
    // a mistake can be reversed and confirmed again
    const [p] = await getDb().select().from(payments).where(like(payments.receiptNo, 'IMP-%-C'));
    await reversePayment(getDb(), boss.session, p!.id, 'was not paid');
    expect(await (await confirm(['9107'])).json()).toMatchObject({ confirmed: 1 });
  });
});
