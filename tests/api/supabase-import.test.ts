/** Importing the current system's Supabase CSV exports without creating anything twice. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { closeDb, getDb } from '@/server/db/client';
import { customers, orders, payouts, products, reminders } from '@/server/db/schema';
import { nextOrderNo } from '@/server/services/orders';
import * as Sb from '@/app/api/import/supabase/route';
import { BASE, makeUser } from './helpers';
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
});
