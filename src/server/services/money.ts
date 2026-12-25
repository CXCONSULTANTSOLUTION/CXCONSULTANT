/**
 * 资金流水 Money in / money out. RM and RMB are kept apart in every total.
 *  - in:  customer deposits and balance payments
 *  - out: refunds to customers, supplier payments, agent profit-share payouts, expenses,
 *         bonus pool payouts and owner drawings (transfers between accounts are neither)
 * Reversed records and the reversal records themselves are left out.
 */
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agents, customers, moneyAccounts, orders, payments, payouts, settings, suppliers } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { d, toMoney } from '../domain/money';
import { CURRENCIES, type Currency } from '../domain/orderMath';
import { forbidden, HttpError, notFound } from '../http';
import { todayKL } from '../time';
import { writeAudit } from './audit';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function assertCanSeeMoney(user: SessionUser) {
  if (user.role !== 'boss' && user.role !== 'finance') throw forbidden();
}

export const PAYOUT_KIND_LABELS: Record<string, string> = {
  supplier: '付供应商 Supplier',
  agent_share: '代理分成 Agent share',
  expense: '开销 Expense',
  bonus: '奖金 Bonus',
  transfer: '转账 Transfer',
  owner_drawing: '老板提取 Owner drawing',
  refund: '退款 Refund',
};

export interface Movement {
  date: string;
  direction: 'in' | 'out' | 'transfer';
  type: string;
  currency: Currency;
  amount: string;
  account: string | null;
  party: string | null;
  orderNo: string | null;
  reference: string | null;
  note: string | null;
  recordNo: string;
}

export const flowQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  groupBy: z.enum(['day', 'month']).default('month'),
});

type Bucket = { in: ReturnType<typeof d>; out: ReturnType<typeof d> };

/**
 * The money account a payment belongs to. Normally that is the account picked when the payment was
 * recorded (account_id). Historical imports from the old system carry the account only as free text
 * in `method` (e.g. "10/20 SEPADUJAYA RM62090"), so when there is no account_id we match that text
 * against each account's aliases, within the same currency. Resolved at read time so the immutable
 * payment ledger is never edited. A bare "-" placeholder counts as not recorded.
 */
const resolvedAccountName = sql<string | null>`(
  select a.name from money_accounts a
  where (${payments.accountId} is not null and a.id = ${payments.accountId})
     or (${payments.accountId} is null and a.currency = ${orders.currency}
         and exists (select 1 from unnest(a.aliases) al where ${payments.method} ilike '%' || al || '%'))
  order by (a.id = ${payments.accountId}) desc nulls last, a.id
  limit 1)`;
const cleanMethod = sql<string | null>`nullif(nullif(btrim(${payments.method}), ''), '-')`;

/** Totals per period and currency, plus where money came from and went to. */
export async function moneyFlow(db: DB, user: SessionUser, input: Record<string, unknown>) {
  assertCanSeeMoney(user);
  const q = flowQuerySchema.parse(input);
  const fmt = q.groupBy === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';
  const payWhere = and(
    sql`${payments.kind} <> 'reversal'`,
    sql`${payments.reversedByPaymentId} is null`,
    q.from ? gte(payments.paidOn, q.from) : undefined,
    q.to ? lte(payments.paidOn, q.to) : undefined,
  );
  const payRows = await db
    .select({
      period: sql<string>`to_char(${payments.paidOn}, ${fmt})`,
      currency: orders.currency,
      kind: payments.kind,
      via: sql<string>`coalesce(${resolvedAccountName}, ${cleanMethod}, '未记录 Not recorded')`,
      amount: sql<string>`sum(${payments.amount})::text`,
      n: sql<number>`count(*)::int`,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(payWhere)
    .groupBy(sql`1`, orders.currency, payments.kind, sql`4`);

  const outWhere = and(
    sql`${payouts.reversesPayoutId} is null`,
    sql`${payouts.reversedByPayoutId} is null`,
    q.from ? gte(payouts.paidOn, q.from) : undefined,
    q.to ? lte(payouts.paidOn, q.to) : undefined,
  );
  const outRows = await db
    .select({
      period: sql<string>`to_char(${payouts.paidOn}, ${fmt})`,
      currency: payouts.currency,
      kind: payouts.kind,
      category: sql<string>`coalesce(${payouts.category}, '')`,
      amount: sql<string>`sum(${payouts.amount})::text`,
      n: sql<number>`count(*)::int`,
    })
    .from(payouts)
    .where(outWhere)
    .groupBy(sql`1`, payouts.currency, payouts.kind, sql`4`);

  const periods = new Map<string, Record<Currency, Bucket>>();
  const bucket = (p: string, c: Currency) => {
    let row = periods.get(p);
    if (!row) periods.set(p, (row = { RM: { in: d(0), out: d(0) }, RMB: { in: d(0), out: d(0) } }));
    return row[c];
  };
  const inBy = new Map<string, Record<Currency, ReturnType<typeof d>>>();
  const outBy = new Map<string, Record<Currency, ReturnType<typeof d>>>();
  const add = (m: typeof inBy, k: string, c: Currency, v: string) => {
    const row = m.get(k) ?? { RM: d(0), RMB: d(0) };
    row[c] = row[c].plus(v);
    m.set(k, row);
  };
  for (const r of payRows) {
    const b = bucket(r.period, r.currency);
    if (r.kind === 'refund') {
      b.out = b.out.plus(r.amount);
      add(outBy, PAYOUT_KIND_LABELS.refund!, r.currency, r.amount);
    } else {
      b.in = b.in.plus(r.amount);
      add(inBy, r.via, r.currency, r.amount);
    }
  }
  for (const r of outRows) {
    if (r.kind === 'transfer') continue;
    const b = bucket(r.period, r.currency);
    b.out = b.out.plus(r.amount);
    add(outBy, r.kind === 'expense' && r.category ? `${PAYOUT_KIND_LABELS.expense} · ${r.category}` : (PAYOUT_KIND_LABELS[r.kind] ?? r.kind), r.currency, r.amount);
  }
  const rows = [...periods.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([period, v]) => ({
      period,
      RM: { in: v.RM.in.toFixed(2), out: v.RM.out.toFixed(2), net: v.RM.in.minus(v.RM.out).toFixed(2) },
      RMB: { in: v.RMB.in.toFixed(2), out: v.RMB.out.toFixed(2), net: v.RMB.in.minus(v.RMB.out).toFixed(2) },
    }));
  const total = { RM: { in: d(0), out: d(0) }, RMB: { in: d(0), out: d(0) } };
  for (const v of periods.values()) for (const c of CURRENCIES) {
    total[c].in = total[c].in.plus(v[c].in);
    total[c].out = total[c].out.plus(v[c].out);
  }
  const breakdown = (m: typeof inBy) =>
    [...m.entries()]
      .map(([label, v]) => ({ label, RM: v.RM.toFixed(2), RMB: v.RMB.toFixed(2) }))
      .sort((a, b) => Number(b.RM) - Number(a.RM) || Number(b.RMB) - Number(a.RMB));
  return {
    groupBy: q.groupBy,
    rows,
    total: Object.fromEntries(CURRENCIES.map((c) => [c, { in: total[c].in.toFixed(2), out: total[c].out.toFixed(2), net: total[c].in.minus(total[c].out).toFixed(2) }])) as Record<
      Currency,
      { in: string; out: string; net: string }
    >,
    inBy: breakdown(inBy),
    outBy: breakdown(outBy),
  };
}

/** Recent money movements, newest first (in and out together). */
export async function movements(db: DB, user: SessionUser, opts: { from?: string; to?: string; limit?: number } = {}): Promise<Movement[]> {
  assertCanSeeMoney(user);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const pay = await db
    .select({
      date: payments.paidOn,
      kind: payments.kind,
      currency: orders.currency,
      amount: payments.amount,
      account: sql<string | null>`coalesce(${resolvedAccountName}, ${cleanMethod})`,
      party: customers.name,
      orderNo: orders.orderNo,
      reference: payments.reference,
      recordNo: payments.receiptNo,
      id: payments.id,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(
      and(
        sql`${payments.kind} <> 'reversal'`,
        sql`${payments.reversedByPaymentId} is null`,
        opts.from ? gte(payments.paidOn, opts.from) : undefined,
        opts.to ? lte(payments.paidOn, opts.to) : undefined,
      ),
    )
    .orderBy(desc(payments.paidOn), desc(payments.id))
    .limit(limit);
  const out = await db
    .select({
      date: payouts.paidOn,
      kind: payouts.kind,
      currency: payouts.currency,
      amount: payouts.amount,
      account: moneyAccounts.name,
      supplier: suppliers.name,
      agent: agents.name,
      category: payouts.category,
      reference: payouts.reference,
      note: payouts.note,
      id: payouts.id,
    })
    .from(payouts)
    .leftJoin(moneyAccounts, eq(moneyAccounts.id, payouts.accountId))
    .leftJoin(suppliers, eq(suppliers.id, payouts.supplierId))
    .leftJoin(agents, eq(agents.id, payouts.agentId))
    .where(
      and(
        sql`${payouts.reversesPayoutId} is null`,
        sql`${payouts.reversedByPayoutId} is null`,
        opts.from ? gte(payouts.paidOn, opts.from) : undefined,
        opts.to ? lte(payouts.paidOn, opts.to) : undefined,
      ),
    )
    .orderBy(desc(payouts.paidOn), desc(payouts.id))
    .limit(limit);
  const list: Movement[] = [
    ...pay.map((p) => ({
      date: p.date,
      direction: (p.kind === 'refund' ? 'out' : 'in') as Movement['direction'],
      type: p.kind === 'deposit' ? '押金 Deposit' : p.kind === 'balance' ? '尾款 Balance' : PAYOUT_KIND_LABELS.refund!,
      currency: p.currency,
      amount: p.amount,
      account: p.account,
      party: p.party,
      orderNo: p.orderNo,
      reference: p.reference,
      note: null,
      recordNo: p.recordNo,
    })),
    ...out.map((o) => ({
      date: o.date,
      direction: (o.kind === 'transfer' ? 'transfer' : 'out') as Movement['direction'],
      type: (PAYOUT_KIND_LABELS[o.kind] ?? o.kind) + (o.category ? ` · ${o.category}` : ''),
      currency: o.currency,
      amount: o.amount,
      account: o.account,
      party: o.supplier ?? o.agent ?? null,
      orderNo: null,
      reference: o.reference,
      note: o.note,
      recordNo: `OUT-${String(o.id).padStart(5, '0')}`,
    })),
  ];
  return list.sort((a, b) => b.date.localeCompare(a.date) || b.recordNo.localeCompare(a.recordNo)).slice(0, limit);
}

export const payoutSchema = z
  .object({
    kind: z.enum(['supplier', 'agent_share', 'expense', 'bonus', 'transfer', 'owner_drawing']),
    currency: z.enum(['RM', 'RMB']),
    amount: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0, '金额必须大于 0 Amount must be > 0'),
    paidOn: isoDate.optional(),
    accountId: z.number().int().positive().nullable().optional(),
    toAccountId: z.number().int().positive().nullable().optional(),
    supplierId: z.number().int().positive().nullable().optional(),
    agentId: z.number().int().positive().nullable().optional(),
    category: z.string().trim().max(60).nullable().optional(),
    period: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .nullable()
      .optional(),
    reference: z.string().trim().max(200).nullable().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'supplier' && !v.supplierId) ctx.addIssue({ code: 'custom', path: ['supplierId'], message: '请选择供应商 Choose a supplier' });
    if (v.kind === 'agent_share' && !v.agentId) ctx.addIssue({ code: 'custom', path: ['agentId'], message: '请选择代理 Choose an agent' });
    if (v.kind === 'expense' && !v.category) ctx.addIssue({ code: 'custom', path: ['category'], message: '请选择开销类别 Choose a category' });
    if (v.kind === 'transfer' && (!v.accountId || !v.toAccountId)) ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: '转账需要两个账户 A transfer needs both accounts' });
  });

/** Boss records money going out. */
export async function recordPayout(db: DB, user: SessionUser, input: z.input<typeof payoutSchema>, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const v = payoutSchema.parse(input);
  return db.transaction(async (tx) => {
    for (const id of [v.accountId, v.toAccountId]) {
      if (!id) continue;
      const [acc] = await tx.select().from(moneyAccounts).where(eq(moneyAccounts.id, id)).limit(1);
      if (!acc) throw new HttpError(400, '账户不存在 Unknown account');
      if (acc.currency !== v.currency) throw new HttpError(400, `账户 ${acc.name} 是 ${acc.currency}，不能记 ${v.currency} Account currency differs`);
    }
    const [row] = await tx
      .insert(payouts)
      .values({
        kind: v.kind,
        currency: v.currency,
        amount: toMoney(v.amount),
        paidOn: v.paidOn ?? todayKL(),
        accountId: v.accountId ?? null,
        toAccountId: v.toAccountId ?? null,
        supplierId: v.supplierId ?? null,
        agentId: v.agentId ?? null,
        category: v.category ?? null,
        period: v.period ?? null,
        reference: v.reference ?? null,
        note: v.note ?? null,
        createdBy: user.id,
      })
      .returning();
    await writeAudit(tx, { userId: user.id, entity: 'payout', entityId: row!.id, action: 'create', after: row, requestId });
    return row!;
  });
}

export async function reversePayout(db: DB, user: SessionUser, payoutId: number, reason: string, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const why = z.string().trim().min(3).max(500).parse(reason);
  return db.transaction(async (tx) => {
    const [orig] = await tx.select().from(payouts).where(eq(payouts.id, payoutId)).for('update').limit(1);
    if (!orig) throw notFound();
    if (orig.reversesPayoutId || orig.reversedByPayoutId) throw new HttpError(400, '这笔已冲销 Already reversed');
    const { id: _id, createdAt: _c, reversedByPayoutId: _r, ...copy } = orig;
    const [rev] = await tx
      .insert(payouts)
      .values({ ...copy, paidOn: todayKL(), reversesPayoutId: orig.id, reversalReason: why, createdBy: user.id })
      .returning();
    await tx.update(payouts).set({ reversedByPayoutId: rev!.id }).where(eq(payouts.id, orig.id));
    await writeAudit(tx, { userId: user.id, entity: 'payout', entityId: orig.id, action: 'reverse', before: orig, after: rev, requestId });
    return rev!;
  });
}

export const accountSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(['bank', 'ewallet', 'cash', 'other']),
  currency: z.enum(['RM', 'RMB']),
  holder: z.string().trim().max(100).nullable().optional(),
  aliases: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  openingBalance: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^-?\d{1,10}(\.\d{1,2})?$/.test(v))
    .optional(),
  openingDate: isoDate.nullable().optional(),
});

export async function createAccount(db: DB, user: SessionUser, input: z.input<typeof accountSchema>, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const v = accountSchema.parse(input);
  try {
    const [row] = await db
      .insert(moneyAccounts)
      .values({ ...v, holder: v.holder ?? null, aliases: v.aliases ?? [], openingBalance: toMoney(v.openingBalance ?? 0), openingDate: v.openingDate ?? null })
      .returning();
    await writeAudit(db, { userId: user.id, entity: 'money_account', entityId: row!.id, action: 'create', after: row, requestId });
    return row!;
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, '账户名已存在 Account name already used');
    throw err;
  }
}

/**
 * Balance per account = opening balance + money in − money out (transfers move money between
 * accounts). Payments recorded without an account are listed under "not recorded".
 */
export async function accountBalances(db: DB, user: SessionUser) {
  assertCanSeeMoney(user);
  const accounts = await db.select().from(moneyAccounts).orderBy(asc(moneyAccounts.currency), asc(moneyAccounts.name));
  const inRows = (await db.execute(sql`
    select t.account_id, sum(case when t.kind = 'refund' then -t.amount else t.amount end)::text as amt
    from (
      select p.kind, p.amount, p.paid_on,
        (select a.id from money_accounts a
           where (p.account_id is not null and a.id = p.account_id)
              or (p.account_id is null and a.currency = o.currency
                  and exists (select 1 from unnest(a.aliases) al where p.method ilike '%' || al || '%'))
           order by (a.id = p.account_id) desc nulls last, a.id limit 1) as account_id
      from payments p join orders o on o.id = p.order_id
      where p.kind <> 'reversal' and p.reversed_by_payment_id is null
    ) t
    where t.account_id is not null
      and t.paid_on >= coalesce((select opening_date from money_accounts a where a.id = t.account_id), '1900-01-01')
    group by 1`)) as unknown as { account_id: number; amt: string }[];
  const outRows = (await db.execute(sql`
    select account_id, to_account_id, kind, sum(amount)::text as amt from payouts
    where reverses_payout_id is null and reversed_by_payout_id is null group by 1, 2, 3`)) as unknown as {
    account_id: number | null;
    to_account_id: number | null;
    kind: string;
    amt: string;
  }[];
  const bal = new Map(accounts.map((a) => [a.id, d(a.openingBalance)]));
  for (const r of inRows) bal.set(r.account_id, (bal.get(r.account_id) ?? d(0)).plus(r.amt));
  for (const r of outRows) {
    if (r.account_id) bal.set(r.account_id, (bal.get(r.account_id) ?? d(0)).minus(r.amt));
    if (r.kind === 'transfer' && r.to_account_id) bal.set(r.to_account_id, (bal.get(r.to_account_id) ?? d(0)).plus(r.amt));
  }
  const unassigned = (await db.execute(sql`
    select o.currency, sum(case when p.kind = 'refund' then -p.amount else p.amount end)::text as amt, count(*)::int as n
    from payments p join orders o on o.id = p.order_id
    where p.kind <> 'reversal' and p.reversed_by_payment_id is null and p.account_id is null
      and not exists (select 1 from money_accounts a where a.currency = o.currency
          and exists (select 1 from unnest(a.aliases) al where p.method ilike '%' || al || '%'))
    group by 1`)) as unknown as { currency: Currency; amt: string; n: number }[];
  return {
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, holder: a.holder, active: a.active, balance: (bal.get(a.id) ?? d(0)).toFixed(2) })),
    notAssigned: unassigned.map((u) => ({ currency: u.currency, amount: d(u.amt).toFixed(2), payments: u.n })),
  };
}

export async function listAccounts(db: DB) {
  return db.select().from(moneyAccounts).orderBy(asc(moneyAccounts.currency), asc(moneyAccounts.name));
}

export async function expenseCategories(db: DB): Promise<string[]> {
  const [s] = await db.select({ c: settings.expenseCategories }).from(settings).limit(1);
  return s?.c ?? [];
}

/**
 * Imported orders whose payment status the old sheets don't show: CX_2026 rows with no deposit and no
 * 支付日期, and export rows marked 已完成 with only the deposit. Probably paid, but not recorded, so they
 * are counted apart from money that is really owed.
 */
export const UNCONFIRMED_SQL = sql`coalesce(o.source = 'import' and ((o.import_key like 'cx2026:%' and coalesce(r.received, 0) = 0) or o.import_ref->>'_progress' = '已完成'), false)`;

/** Money customers still owe, per currency (open, not cancelled orders). Staff: own orders only. */
export async function owedByCurrency(db: DB, user: SessionUser) {
  const scope = user.role === 'staff' ? sql`and o.staff_user_id = ${user.id}` : user.role === 'agent' ? sql`and false` : sql``;
  const rows = (await db.execute(sql`
    select o.currency, ${UNCONFIRMED_SQL} as unconfirmed, count(*)::int as n, sum(o.sell_price + o.extra_fee - coalesce(r.received, 0))::text as owed
    from orders o
    left join lateral (
      select sum(case when p.kind = 'refund' then -p.amount else p.amount end) as received
      from payments p where p.order_id = o.id and p.kind <> 'reversal' and p.reversed_by_payment_id is null
    ) r on true
    where not o.cancelled and o.sell_price + o.extra_fee - coalesce(r.received, 0) > 0 ${scope}
    group by 1, 2`)) as unknown as { currency: Currency; unconfirmed: boolean; n: number; owed: string }[];
  type Owed = { orders: number; owed: string; unconfirmedOrders: number; unconfirmed: string };
  const out: Record<Currency, Owed> = { RM: { orders: 0, owed: '0.00', unconfirmedOrders: 0, unconfirmed: '0.00' }, RMB: { orders: 0, owed: '0.00', unconfirmedOrders: 0, unconfirmed: '0.00' } };
  for (const r of rows) {
    const o = out[r.currency];
    if (r.unconfirmed) out[r.currency] = { ...o, unconfirmedOrders: o.unconfirmedOrders + r.n, unconfirmed: d(o.unconfirmed).plus(r.owed).toFixed(2) };
    else out[r.currency] = { ...o, orders: o.orders + r.n, owed: d(o.owed).plus(r.owed).toFixed(2) };
  }
  return out;
}
