/** P&L, settlements and exports. Uses its own month (2030-01) so other test data doesn't interfere. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { closeDb, getDb } from '@/server/db/client';
import { agents, suppliers } from '@/server/db/schema';
import { createOrder } from '@/server/services/orders';
import { recordPayout } from '@/server/services/money';
import * as Pnl from '@/app/api/reports/pnl/route';
import * as Settle from '@/app/api/settlements/route';
import * as Statement from '@/app/api/settlements/statement/route';
import * as Status from '@/app/api/settlements/status/route';
import * as Exports from '@/app/api/exports/[kind]/route';
import { makeCustomer, makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U, finance: U;
let agentId = 0, supplierId = 0;
const M = '2030-01';
const post = (path: string, token: string, body: unknown) => req(path, token, { method: 'POST', body: JSON.stringify(body) });

beforeAll(async () => {
  boss = await makeUser('p3_boss', 'boss');
  staff = await makeUser('p3_staff', 'staff', 'P3S');
  finance = await makeUser('p3_fin', 'finance');
  const db = getDb();
  agentId = (await db.insert(agents).values({ name: 'P3 AGENT' }).returning())[0]!.id;
  supplierId = (await db.insert(suppliers).values({ name: 'P3 SUPPLIER' }).returning())[0]!.id;
  const c = await makeCustomer('P3 CUSTOMER', staff.id);
  const mk = (sell: string, extra: string, cost: string, share: string, currency: 'RM' | 'RMB') =>
    createOrder(db, boss.session, { customerId: c, staffUserId: staff.id, agentId, supplierId, sellPrice: sell, extraFee: extra, cost, profitShare: share, currency, orderDate: `${M}-15` });
  await mk('1000', '200', '600', '100', 'RM'); // gross 500
  await mk('3000', '0', '2000', '400', 'RM'); // gross 600
  await mk('800', '0', '500', '0', 'RMB'); // gross 300
  await recordPayout(db, boss.session, { kind: 'expense', category: '租金 Rent', currency: 'RM', amount: '250', paidOn: `${M}-20` });
  await recordPayout(db, boss.session, { kind: 'owner_drawing', currency: 'RM', amount: '1000', paidOn: `${M}-21` });
  await recordPayout(db, boss.session, { kind: 'agent_share', agentId, currency: 'RM', amount: '300', period: M, paidOn: '2030-02-05' });
});
afterAll(async () => { await closeDb(); });

describe('P&L', () => {
  it('gross = revenue − cost − agent share; net = gross − expenses; drawings are not an expense; RM and RMB apart', async () => {
    const p = (await (await Pnl.GET(req(`/api/reports/pnl?from=${M}&to=${M}`, finance.token))).json()) as { total: Record<string, Record<string, string | number>>; byStaff: { staff: string; RM: { bonusPool: string }; RMB: { bonusPool: string } }[] };
    expect(p.total.RM).toMatchObject({ orders: 2, revenue: '4200.00', cost: '2600.00', agentShare: '500.00', grossProfit: '1100.00', expenses: '250.00', netProfit: '850.00', ownerDrawings: '1000.00' });
    expect(p.total.RMB).toMatchObject({ orders: 1, revenue: '800.00', grossProfit: '300.00', netProfit: '300.00' });
    const s = p.byStaff.find((x) => x.staff === 'P3S')!;
    expect(s.RM.bonusPool).toBe('110.00');
    expect(s.RMB.bonusPool).toBe('30.00');
  });
  it('staff cannot see the P&L', async () => expect((await Pnl.GET(req('/api/reports/pnl', staff.token))).status).toBe(403));
});

describe('settlements', () => {
  it('agent: owed from orders, paid from payouts for that month, outstanding the difference', async () => {
    const s = (await (await Settle.GET(req(`/api/settlements?type=agent&period=${M}`, boss.token))).json()) as { lines: { partyId: number; currency: string; owed: string; paid: string; outstanding: string; status: string }[] };
    const l = s.lines.find((x) => x.partyId === agentId && x.currency === 'RM')!;
    expect(l).toMatchObject({ owed: '500.00', paid: '300.00', outstanding: '200.00', status: 'open' });
    expect(s.lines.some((x) => x.partyId === agentId && x.currency === 'RMB')).toBe(false); // no share on the RMB order
  });
  it('supplier statement lists the orders per currency', async () => {
    const st = (await (await Statement.GET(req(`/api/settlements/statement?type=supplier&partyId=${supplierId}&period=${M}`, finance.token))).json()) as { orders: unknown[]; totals: { currency: string; owed: string }[] };
    expect(st.orders).toHaveLength(3);
    expect(st.totals).toEqual(expect.arrayContaining([expect.objectContaining({ currency: 'RM', owed: '2600.00' }), expect.objectContaining({ currency: 'RMB', owed: '500.00' })]));
  });
  it('only the Boss changes status; "settled outside" clears the outstanding without money out', async () => {
    const body = { type: 'supplier', partyId: supplierId, period: M, action: 'settled_outside' };
    expect((await Status.POST(post('/api/settlements/status', finance.token, body))).status).toBe(403);
    expect((await Status.POST(post('/api/settlements/status', boss.token, body))).status).toBe(200);
    const s = (await (await Settle.GET(req(`/api/settlements?type=supplier&period=${M}`, boss.token))).json()) as { lines: { partyId: number; outstanding: string; status: string }[] };
    expect(s.lines.filter((x) => x.partyId === supplierId).every((x) => x.status === 'settled_outside' && x.outstanding === '0.00')).toBe(true);
    const p = (await (await Pnl.GET(req(`/api/reports/pnl?from=${M}&to=${M}`, boss.token))).json()) as { total: { RM: { netProfit: string } } };
    expect(p.total.RM.netProfit).toBe('850.00');
  });
});

describe('exports', () => {
  it('staff export only their own orders and no cost/profit columns; other exports are refused', async () => {
    const res = await Exports.GET(req(`/api/exports/orders?from=${M}-01&to=${M}-31&format=csv`, staff.token), params({ kind: 'orders' }));
    const text = await res.text();
    expect(text).not.toMatch(/成本|Cost|利润|Profit|分成/);
    expect(text.trim().split('\n')).toHaveLength(4);
    for (const k of ['payments', 'payouts', 'pnl', 'settlements_agent']) expect((await Exports.GET(req(`/api/exports/${k}`, staff.token), params({ kind: k }))).status).toBe(403);
  });
  it('boss gets a real Excel file with numbers in money columns', async () => {
    const res = await Exports.GET(req(`/api/exports/orders?from=${M}-01&to=${M}-31`, boss.token), params({ kind: 'orders' }));
    expect(res.headers.get('content-type')).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0]!;
    expect(ws.rowCount).toBe(4);
    expect(typeof ws.getRow(2).getCell(12).value).toBe('number');
  });
});
