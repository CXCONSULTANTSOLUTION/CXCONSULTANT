/**
 * 导入 Reminder Hub. Reads the CSV that the team's old Reminder Hub exports ("导出 CSV"), which
 * holds only the last 4 passport characters. Each row is a case:
 *  - the customer is matched by name + passport last 4 (or a unique name) or created; the visa
 *    and passport expiry dates are filled in (the later date wins, so a renewal is kept)
 *  - the case is matched to the customer's existing order (same product, opened within 120 days
 *    before the submission date) and gets its submission time; or, with no match, a new order is
 *    created with its deposit and, when 尾款已付, its balance payment (receipts IMP-<order>-D/-B)
 * Preview first, then apply. Running it again changes nothing new (rows are keyed).
 */
import { createHash } from 'node:crypto';
import { and, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import type { DB, DbOrTx } from '../db/client';
import { agents, customers, orders, payments, products, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { importReceiptNo } from '../domain/numbering';
import { similarity } from '../ai/text';
import { forbidden, HttpError } from '../http';
import { writeAudit } from './audit';
import { nextOrderNo } from './orders';

export interface RhRow {
  line: number;
  submitAt: Date;
  name: string;
  last4: string | null;
  project: string;
  agent: string | null;
  passportExpiry: string | null;
  visaExpiry: string | null;
  deposit: string;
  balance: string;
  payMethod: string | null;
  balancePaid: boolean;
  done: boolean;
  createdBy: string | null;
  key: string;
}

/** RFC 4180 CSV (quotes, doubled quotes, CR/LF), UTF-8 BOM allowed. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const REQUIRED = ['提交时间', '姓名', '护照号（后4位）', '项目', '代理', '护照有效期', '签证到期日', '已付押金', '尾款', '支付方式', '尾款已付', '已提交'];
// their export prefixes ' to cells starting with = + - @ (Excel formula guard)
const unguard = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v).trim();
const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const amount = (v: string) => {
  const n = Number(v.replace(/,/g, ''));
  return v && Number.isFinite(n) && n >= 0 ? n.toFixed(2) : '0.00';
};

export function readRows(csv: string): { rows: RhRow[]; errors: string[] } {
  const table = parseCsv(csv);
  if (!table.length) throw new HttpError(400, '文件是空的 The file is empty');
  const head = table[0]!.map((h) => h.trim());
  const missing = REQUIRED.filter((h) => !head.includes(h));
  if (missing.length) throw new HttpError(400, `这不是 Reminder Hub 导出的 CSV，缺少：${missing.join('、')} Not a Reminder Hub export`);
  const col = (r: string[], h: string) => unguard(r[head.indexOf(h)] ?? '');
  const rows: RhRow[] = [];
  const errors: string[] = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const when = col(r, '提交时间');
    const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(when);
    const name = col(r, '姓名').toUpperCase();
    if (!m || !name) return void errors.push(`第 ${line} 行：没有提交时间或姓名 Row ${line}: missing time or name`);
    const last4 = col(r, '护照号（后4位）').replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() || null;
    const submitAt = new Date(`${m[1]}T${m[2]}:00+08:00`);
    const project = col(r, '项目');
    rows.push({
      line,
      submitAt,
      name,
      last4: last4 && last4.length === 4 ? last4 : null,
      project,
      agent: col(r, '代理') || null,
      passportExpiry: date(col(r, '护照有效期')),
      visaExpiry: date(col(r, '签证到期日')),
      deposit: amount(col(r, '已付押金')),
      balance: amount(col(r, '尾款')),
      payMethod: col(r, '支付方式') || null,
      balancePaid: col(r, '尾款已付') === '是',
      done: col(r, '已提交') === '是',
      createdBy: col(r, '录入人') || null,
      key: 'rh:' + createHash('sha256').update(`${name}|${last4 ?? ''}|${project}|${submitAt.toISOString()}`).digest('hex').slice(0, 20),
    });
  });
  return { rows, errors };
}

export interface PlanItem {
  line: number;
  name: string;
  last4: string | null;
  project: string;
  submitAt: string;
  action: 'already' | 'match' | 'new';
  customer: 'existing' | 'new';
  orderNo: string | null;
  note: string;
}

const laterOf = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const klDay = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);

async function findCustomer(tx: DbOrTx, r: RhRow) {
  if (r.last4) {
    const [c] = await tx.select().from(customers).where(and(sql`upper(${customers.name}) = ${r.name}`, eq(customers.passportLast4, r.last4), isNull(customers.erasedAt))).limit(1);
    if (c) return c;
  }
  const same = await tx.select().from(customers).where(and(sql`upper(${customers.name}) = ${r.name}`, isNull(customers.erasedAt), r.last4 ? or(isNull(customers.passportLast4), eq(customers.passportLast4, r.last4)) : undefined)).limit(2);
  return same.length === 1 ? same[0]! : null;
}

async function findOrder(tx: DbOrTx, customerId: number, r: RhRow, used: Set<number>) {
  const day = klDay(r.submitAt);
  const cands = (await tx.execute(sql`
    select o.id, o.order_no, o.stage, o.submit_by, o.order_date::text as order_date, p.name as product
    from orders o left join products p on p.id = o.product_id
    where o.customer_id = ${customerId} and not o.cancelled
      and o.order_date between (${day}::date - 120) and (${day}::date + 7)`)) as unknown as { id: number; order_no: string; stage: number; submit_by: Date | null; order_date: string; product: string | null }[];
  const scored = cands
    .filter((c) => !used.has(c.id))
    // same product (or an order without a product); sharing one word ("东马", "签证") is not enough
    .map((c) => ({ c, score: !c.product || !r.project ? 0.7 : c.product.trim().toUpperCase() === r.project.trim().toUpperCase() ? 1 : similarity(c.product, r.project) }))
    .filter((x) => x.score >= 0.7)
    .sort((a, b) => b.score - a.score || b.c.order_date.localeCompare(a.c.order_date));
  return scored[0]?.c ?? null;
}

/** Preview (apply=false) or import (apply=true). Boss only. */
export async function importReminderHub(db: DB, user: SessionUser, csv: string, apply: boolean, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  if (csv.length > 5_000_000) throw new HttpError(413, '文件太大 File too large');
  const { rows, errors } = readRows(csv);
  const plan: PlanItem[] = [];
  const counts = { already: 0, match: 0, new: 0, newCustomers: 0, payments: 0 };

  const newNames = new Set<string>();
  const usedOrders = new Set<number>();
  const run = async (tx: DbOrTx) => {
    const staff = await tx.select({ id: users.id, name: users.name, staffName: users.staffName }).from(users);
    const staffOf = (n: string | null) => (n ? staff.find((u) => [u.name, u.staffName].some((x) => x && x.toUpperCase() === n.toUpperCase()))?.id ?? null : null);
    for (const r of rows) {
      const base = { line: r.line, name: r.name, last4: r.last4, project: r.project, submitAt: `${klDay(r.submitAt)} ${new Date(r.submitAt.getTime() + 8 * 3600_000).toISOString().slice(11, 16)}` };
      const [done] = await tx.select({ orderNo: orders.orderNo }).from(orders).where(eq(orders.importKey, r.key)).limit(1);
      if (done) {
        counts.already++;
        plan.push({ ...base, action: 'already', customer: 'existing', orderNo: done.orderNo, note: '已经导入过 Already imported' });
        continue;
      }
      let cust = await findCustomer(tx, r);
      const isNewCustomer = !cust;
      if (apply) {
        if (!cust) {
          const [created] = await tx.insert(customers).values({ name: r.name, passportLast4: r.last4, passExpiry: r.visaExpiry, passportExpiry: r.passportExpiry, ownerUserId: staffOf(r.createdBy) }).returning();
          cust = created!;
          await writeAudit(tx, { userId: user.id, entity: 'customer', entityId: cust!.id, action: 'import_rh', after: { name: r.name }, requestId });
        } else {
          const set = { passExpiry: laterOf(cust.passExpiry, r.visaExpiry), passportExpiry: laterOf(cust.passportExpiry, r.passportExpiry) };
          if (set.passExpiry !== cust.passExpiry || set.passportExpiry !== cust.passportExpiry) {
            await tx.update(customers).set(set).where(eq(customers.id, cust.id));
            await writeAudit(tx, { userId: user.id, entity: 'customer', entityId: cust.id, action: 'import_rh', before: { passExpiry: cust.passExpiry, passportExpiry: cust.passportExpiry }, after: set, requestId });
          }
        }
      }
      if (isNewCustomer && !newNames.has(`${r.name}|${r.last4 ?? ''}`)) { newNames.add(`${r.name}|${r.last4 ?? ''}`); counts.newCustomers++; }
      const match = cust && !isNewCustomer ? await findOrder(tx, cust.id, r, usedOrders) : null;
      if (match) {
        usedOrders.add(match.id);
        counts.match++;
        plan.push({ ...base, action: 'match', customer: 'existing', orderNo: match.order_no, note: r.done ? '已提交 → 阶段至少 07' : '加上递交时间 Adds the submit time' });
        if (apply) {
          const set: Partial<typeof orders.$inferInsert> = {};
          if (!match.submit_by) set.submitBy = r.submitAt;
          if (r.done && match.stage < 6) set.stage = 6;
          if (Object.keys(set).length) {
            await tx.update(orders).set({ ...set, updatedAt: new Date(), updatedBy: user.id }).where(eq(orders.id, match.id));
            await writeAudit(tx, { userId: user.id, entity: 'order', entityId: match.id, action: 'import_rh', after: { ...set, from: r.key }, requestId });
          }
        }
        continue;
      }
      counts.new++;
      counts.payments += (Number(r.deposit) > 0 ? 1 : 0) + (r.balancePaid && Number(r.balance) > 0 ? 1 : 0);
      const total = (Number(r.deposit) + Number(r.balance)).toFixed(2);
      let orderNo: string | null = null;
      if (apply && cust) {
        const [prod] = r.project ? await tx.select({ id: products.id }).from(products).where(ilike(products.name, r.project)).limit(1) : [];
        const [ag] = r.agent ? await tx.select({ id: agents.id }).from(agents).where(ilike(agents.name, r.agent)).limit(1) : [];
        const orderDate = klDay(r.submitAt);
        orderNo = await nextOrderNo(tx, orderDate);
        const notes = [`Reminder Hub 导入 第 ${r.line} 行`, `项目 ${r.project}`, r.agent && !ag ? `代理 ${r.agent}` : '', r.payMethod ? `支付方式 ${r.payMethod}` : ''].filter(Boolean).join(' · ');
        const [o] = await tx
          .insert(orders)
          .values({
            orderNo,
            customerId: cust.id,
            productId: prod?.id ?? null,
            agentId: ag?.id ?? null,
            staffUserId: staffOf(r.createdBy),
            currency: 'RM',
            sellPrice: total,
            stage: r.done ? 6 : Number(r.deposit) > 0 ? 4 : 2,
            orderDate,
            submitBy: r.submitAt,
            notes,
            source: 'import',
            importKey: r.key,
            createdBy: user.id,
            updatedBy: user.id,
          })
          .returning({ id: orders.id });
        await writeAudit(tx, { userId: user.id, entity: 'order', entityId: o!.id, action: 'import_rh', after: { orderNo, key: r.key }, requestId });
        const pays: { kind: 'deposit' | 'balance'; amount: string }[] = [];
        if (Number(r.deposit) > 0) pays.push({ kind: 'deposit', amount: r.deposit });
        if (r.balancePaid && Number(r.balance) > 0) pays.push({ kind: 'balance', amount: r.balance });
        for (const p of pays) {
          await tx.insert(payments).values({ orderId: o!.id, kind: p.kind, amount: p.amount, method: r.payMethod, paidOn: orderDate, receiptNo: importReceiptNo(orderNo, p.kind), createdBy: user.id });
        }
      }
      plan.push({ ...base, action: 'new', customer: isNewCustomer ? 'new' : 'existing', orderNo, note: `新订单 RM ${total}${r.balancePaid ? ' · 尾款已付' : Number(r.balance) > 0 ? ` · 尾款未付 RM ${r.balance}` : ''}` });
    }
  };

  if (apply) await db.transaction(run);
  else await db.transaction(async (tx) => { await run(tx); });
  return { apply, rows: rows.length, errors, counts, plan };
}
