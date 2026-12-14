/**
 * 导出 Exports. Each export is a header plus rows; the route sends it as Excel (.xlsx) or CSV.
 * Staff may export only their own orders, and never the cost, agent share or profit columns.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import type { SessionUser } from '../auth/session';
import { stageLabel } from '../domain/stages';
import { forbidden } from '../http';
import { PAYOUT_KIND_LABELS } from './money';
import { profitAndLoss } from './pnl';
import { settlementSummary } from './settlements';

export const EXPORT_KINDS = {
  orders: '订单 Orders',
  payments: '收款 Payments in',
  payouts: '支出 Money out',
  pnl: '损益 P&L',
  settlements_agent: '代理结算 Agent settlements',
  settlements_supplier: '供应商结算 Supplier settlements',
} as const;
export type ExportKind = keyof typeof EXPORT_KINDS;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const exportQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });

export interface ExportTable {
  filename: string;
  sheet: string;
  header: string[];
  rows: (string | number | null | undefined)[][];
  /** columns holding money, so Excel gets numbers */
  moneyCols: number[];
}

const PAY_KIND: Record<string, string> = { deposit: '押金 Deposit', balance: '尾款 Balance', refund: '退款 Refund', reversal: '冲销 Reversal' };

export async function buildExport(db: DB, user: SessionUser, kind: ExportKind, input: Record<string, unknown>): Promise<ExportTable> {
  const q = exportQuerySchema.parse(input);
  const isStaff = user.role === 'staff';
  if (user.role === 'agent' || (isStaff && kind !== 'orders')) throw forbidden();
  const tag = `${q.from ?? 'all'}_${q.to ?? 'now'}`;
  const dr = (col: string) => sql.raw(`${q.from ? ` and ${col} >= '${q.from}'` : ''}${q.to ? ` and ${col} <= '${q.to}'` : ''}`); // validated dates

  if (kind === 'orders') {
    const rows = (await db.execute(sql`
      select o.order_no, o.order_date::text, c.name as customer, c.passport_last4, p.name as product, u.staff_name, a.name as agent, s.name as supplier,
             o.currency, o.sell_price::text, o.extra_fee::text, (o.sell_price + o.extra_fee)::text as total,
             coalesce(r.received, 0)::text as received, case when o.cancelled then 0 else o.sell_price + o.extra_fee - coalesce(r.received, 0) end::text as owed,
             o.cost::text, o.profit_share::text, case when o.cancelled then 0 else o.sell_price + o.extra_fee - o.cost - o.profit_share end::text as profit,
             o.stage, o.follow_up_date::text, o.balance_due_date::text, o.cancelled, o.notes
      from orders o join customers c on c.id = o.customer_id left join products p on p.id = o.product_id left join users u on u.id = o.staff_user_id
      left join agents a on a.id = o.agent_id left join suppliers s on s.id = o.supplier_id
      left join lateral (select sum(case when x.kind = 'refund' then -x.amount else x.amount end) as received from payments x
                         where x.order_id = o.id and x.kind <> 'reversal' and x.reversed_by_payment_id is null) r on true
      where true ${isStaff ? sql`and o.staff_user_id = ${user.id}` : sql``} ${dr('o.order_date')}
      order by o.order_date, o.id`)) as unknown as Record<string, string | number | boolean | null>[];
    const header = ['订单 Order', '日期 Date', '客户 Customer', '护照尾号 Passport last 4', '产品 Product', '跟进 Staff', '代理 Agent', '供应商 Supplier', '币种 Currency', '售价 Price', '额外 Extra', '总额 Total', '已收 Received', '还欠 Owed'];
    const money = [9, 10, 11, 12, 13];
    if (!isStaff) { header.push('成本 Cost', '代理分成 Agent share', '利润 Profit'); money.push(14, 15, 16); }
    header.push('阶段 Stage', '跟进日 Follow-up', '尾款到期 Balance due', '取消 Cancelled', '备注 Notes');
    return {
      filename: `orders_${tag}`, sheet: 'Orders', header, moneyCols: money,
      rows: rows.map((r) => [
        r.order_no, r.order_date, r.customer, r.passport_last4, r.product, r.staff_name, r.agent, r.supplier, r.currency, r.sell_price, r.extra_fee, r.total, r.received, r.owed,
        ...(isStaff ? [] : [r.cost, r.profit_share, r.profit]),
        stageLabel(Number(r.stage)), r.follow_up_date, r.balance_due_date, r.cancelled ? '是 Yes' : '', r.notes,
      ] as (string | number | null)[]),
    };
  }
  if (kind === 'payments') {
    const rows = (await db.execute(sql`
      select x.receipt_no, x.paid_on::text, x.kind, o.currency, x.amount::text, coalesce(m.name, '') as account, x.method, x.reference,
             o.order_no, c.name as customer, case when x.reversed_by_payment_id is not null then '已冲销 Reversed' else '' end as reversed, x.reversal_reason
      from payments x join orders o on o.id = x.order_id join customers c on c.id = o.customer_id left join money_accounts m on m.id = x.account_id
      where true ${dr('x.paid_on')} order by x.paid_on, x.id`)) as unknown as Record<string, string | null>[];
    return {
      filename: `payments_${tag}`, sheet: 'Payments', moneyCols: [4],
      header: ['收据 Receipt', '日期 Date', '类型 Kind', '币种 Currency', '金额 Amount', '账户 Account', '方式 Method', '参考 Reference', '订单 Order', '客户 Customer', '状态 Status', '冲销原因 Reason'],
      rows: rows.map((r) => [r.receipt_no, r.paid_on, PAY_KIND[r.kind!] ?? r.kind, r.currency, r.amount, r.account, r.method, r.reference, r.order_no, r.customer, r.reversed, r.reversal_reason]),
    };
  }
  if (kind === 'payouts') {
    const rows = (await db.execute(sql`
      select x.id, x.paid_on::text, x.kind, x.currency, x.amount::text, coalesce(m.name, '') as account, coalesce(s.name, a.name, '') as party,
             x.category, x.period, x.reference, x.note, case when x.reversed_by_payout_id is not null then '已冲销 Reversed' when x.reverses_payout_id is not null then '冲销记录 Reversal' else '' end as st
      from payouts x left join money_accounts m on m.id = x.account_id left join suppliers s on s.id = x.supplier_id left join agents a on a.id = x.agent_id
      where true ${dr('x.paid_on')} order by x.paid_on, x.id`)) as unknown as Record<string, string | number | null>[];
    return {
      filename: `money_out_${tag}`, sheet: 'Money out', moneyCols: [4],
      header: ['编号 No.', '日期 Date', '类型 Type', '币种 Currency', '金额 Amount', '账户 Account', '对象 Party', '类别 Category', '月份 For month', '参考 Reference', '备注 Note', '状态 Status'],
      rows: rows.map((r) => [r.id, r.paid_on, PAYOUT_KIND_LABELS[String(r.kind)] ?? r.kind, r.currency, r.amount, r.account, r.party, r.category, r.period, r.reference, r.note, r.st]),
    };
  }
  if (kind === 'pnl') {
    const p = await profitAndLoss(db, user, { from: q.from?.slice(0, 7), to: q.to?.slice(0, 7) });
    const rows: (string | number | null)[][] = [];
    for (const m of [...p.months, { month: '合计 Total', ...p.total }]) {
      for (const c of ['RM', 'RMB'] as const) {
        const l = m[c];
        if (l.orders === 0 && Number(l.expenses) === 0 && Number(l.bonus) === 0) continue;
        rows.push([m.month, c, l.orders, l.revenue, l.cost, l.agentShare, l.grossProfit, l.expenses, l.bonus, l.netProfit, l.ownerDrawings, l.margin]);
      }
    }
    return {
      filename: `pnl_${tag}`, sheet: 'P&L', moneyCols: [3, 4, 5, 6, 7, 8, 9, 10],
      header: ['月份 Month', '币种 Currency', '单数 Orders', '收入 Revenue', '成本 Cost', '代理分成 Agent share', '毛利 Gross profit', '开销 Expenses', '奖金 Bonus', '净利 Net profit', '老板提取 Owner drawings', '毛利率 Margin %'],
      rows,
    };
  }
  const type = kind === 'settlements_agent' ? 'agent' : 'supplier';
  const s = await settlementSummary(db, user, { type });
  const inRange = s.lines.filter((l) => (!q.from || l.period >= q.from.slice(0, 7)) && (!q.to || l.period <= q.to.slice(0, 7)));
  return {
    filename: `settlements_${type}_${tag}`, sheet: type === 'agent' ? 'Agents' : 'Suppliers', moneyCols: [4, 5, 6],
    header: ['月份 Month', type === 'agent' ? '代理 Agent' : '供应商 Supplier', '币种 Currency', '单数 Orders', type === 'agent' ? '应付分成 Share owed' : '应付成本 Cost owed', '已付 Paid', '未付 Outstanding', '状态 Status'],
    rows: inRange.map((l) => [l.period, l.name, l.currency, l.orders, l.owed, l.paid, l.outstanding, l.status]),
  };
}

export async function toXlsx(t: ExportTable): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t.sheet);
  ws.addRow(t.header).font = { bold: true };
  const money = new Set(t.moneyCols);
  for (const r of t.rows) ws.addRow(r.map((v, i) => (money.has(i) && v !== null && v !== undefined && v !== '' ? Number(v) : (v ?? null))));
  for (const i of t.moneyCols) ws.getColumn(i + 1).numFmt = '#,##0.00';
  ws.columns.forEach((c, i) => { c.width = Math.min(40, Math.max(10, t.header[i]!.length + 2)); });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}
