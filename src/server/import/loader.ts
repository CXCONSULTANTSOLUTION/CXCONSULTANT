/**
 * Loads parsed sources into the database. Idempotent:
 *  - orders are keyed by import_key (sheet + row, or the current system's NO);
 *  - an imported order that has been edited in the app (updated_by set) is never overwritten;
 *  - app-created data is never touched or deleted;
 *  - import payments use receipt numbers IMP-<order_no>-D / -B and are inserted once;
 *    money received later in the current system is added as IMP-<order_no>-R2, -R3…;
 *  - a customer already in the app (same name + passport last 4) is used, not created again;
 *  - an order that looks like one typed into the app is left out and reported (duplicates.ts).
 * Everything runs in one transaction.
 */
import { and, eq, inArray, isNotNull, isNull, like, notLike, or, sql } from 'drizzle-orm';
import type { DB, Tx } from '../db/client';
import { agents, auditLog, customers, orders, payments, products, qa, settings, suppliers, users, kbSheets } from '../db/schema';
import { d, toMoney } from '../domain/money';
import { importReceiptNo, isOldPaidReceipt } from '../domain/numbering';
import { netReceived } from '../domain/orderMath';
import { nextOrderNo } from '../services/orders';
import { todayKL } from '../time';
import { findPossibleDuplicates, personKey, type PossibleDuplicate } from './duplicates';
import { nameKey } from './normalize';
import type { NameMap } from './namemap';
import type { KbProduct, KbQa, KbRule, KbSheet, SourceOrder } from './sources';

export interface LoadStats {
  products: { created: number; updated: number; keptBossEdits: number };
  agents: { created: number };
  suppliers: { created: number };
  customers: { created: number; updated: number; linked: number };
  orders: { created: number; updated: number; skippedEditedInApp: number; noStaff: number; noProduct: number; possibleDuplicates: PossibleDuplicate[] };
  payments: { created: number; existing: number; skippedNonPositive: number; addedLater: number; toCheck: string[] };
  qa: { created: number; updated: number; skippedDecided: number };
  rules: number;
}

type ProductPatch = {
  name: string;
  code?: string;
  category?: string;
  currency?: 'RM' | 'RMB';
  status?: 'active' | 'compliance_review' | 'not_offered';
  referencePrice?: number | null;
  referenceCost?: number | null;
  documents?: string[];
  processingTime?: string | null;
  conditions?: string | null;
  notes: string[];
};

/** Merge all knowledge-base and price-list information per (mapped) product name. */
export function buildProductPatches(
  kb01: KbProduct[],
  project: KbProduct[],
  details: KbProduct[],
  prices: KbProduct[],
  map: NameMap,
  canonical: Map<string, string>,
): Map<string, ProductPatch> {
  const out = new Map<string, ProductPatch>();
  const get = (name: string) => {
    let p = out.get(name);
    if (!p) out.set(name, (p = { name, notes: [] }));
    return p;
  };
  for (const k of kb01) {
    const p = get(k.name);
    p.code = k.code;
    p.category = k.category;
    // the strictest status wins: paused, then compliance review, then active
    const seen = [p.status, k.status];
    p.status = seen.includes('not_offered') ? 'not_offered' : seen.includes('compliance_review') ? 'compliance_review' : 'active';
    if (k.referenceCost) p.referenceCost = k.referenceCost;
    p.notes.push(...k.notes);
  }
  for (const k of project) {
    const name = map.resolve('product', k.name, canonical);
    if (!name) continue;
    const p = get(name);
    p.currency = k.currency;
    if (k.referenceCost !== null && k.referenceCost !== undefined && k.referenceCost > 0) p.referenceCost = k.referenceCost;
    if (k.referencePrice) p.referencePrice = k.referencePrice;
    if (k.documents?.length) p.documents = k.documents;
    if (k.processingTime) p.processingTime = k.processingTime;
    p.notes.push(...k.notes.map((n) => `[项目] ${n}`));
  }
  for (const k of details) {
    const name = map.resolve('product', k.name, canonical);
    if (!name) continue;
    const p = get(name);
    if (k.conditions) p.conditions = k.conditions;
    if (k.documents?.length && !p.documents?.length) p.documents = k.documents;
    if (k.processingTime && !p.processingTime) p.processingTime = k.processingTime;
    p.notes.push(...k.notes.map((n) => `[知识库] ${n}`));
  }
  for (const k of prices) {
    const name = map.resolve('product', k.name, canonical);
    if (!name) continue;
    const p = get(name);
    // reference only, never approved; the live price list (项目) wins if it has one
    if (k.referencePrice && !p.referencePrice) p.referencePrice = k.referencePrice;
    p.notes.push(...k.notes);
  }
  return out;
}

const money = (n: number | null | undefined) => (n === null || n === undefined ? null : toMoney(n));

async function upsertProducts(tx: Tx, patches: Map<string, ProductPatch>, stats: LoadStats) {
  const existing = new Map((await tx.select().from(products)).map((p) => [p.name, p]));
  for (const p of patches.values()) {
    const notes = [...new Set(p.notes)].join('\n') || null;
    const cur = existing.get(p.name);
    if (!cur) {
      const [row] = await tx
        .insert(products)
        .values({
          name: p.name,
          code: p.code ?? null,
          category: p.category ?? null,
          currency: p.currency ?? 'RM',
          status: p.status ?? 'active',
          referencePrice: money(p.referencePrice),
          referenceCost: money(p.referenceCost),
          documentsTemplate: p.documents ?? [],
          processingTime: p.processingTime ?? null,
          conditions: p.conditions ?? null,
          notes,
        })
        .returning();
      existing.set(p.name, row!);
      stats.products.created++;
      continue;
    }
    const bossEdited = cur.updatedBy !== null;
    const fill = <T>(curVal: T | null, next: T | null | undefined): T | null => (bossEdited ? (curVal ?? next ?? null) : (next ?? curVal ?? null));
    await tx
      .update(products)
      .set({
        code: fill(cur.code, p.code),
        category: fill(cur.category, p.category),
        currency: bossEdited ? cur.currency : (p.currency ?? cur.currency),
        // always from the knowledge base: the app has no status control, a Boss edit here is only ever a price
        status: p.status ?? cur.status,
        referencePrice: fill(cur.referencePrice, money(p.referencePrice)),
        referenceCost: fill(cur.referenceCost, money(p.referenceCost)),
        documentsTemplate: bossEdited && cur.documentsTemplate.length ? cur.documentsTemplate : (p.documents ?? cur.documentsTemplate),
        processingTime: fill(cur.processingTime, p.processingTime),
        conditions: fill(cur.conditions, p.conditions),
        notes: bossEdited ? cur.notes : notes,
      })
      .where(eq(products.id, cur.id));
    if (bossEdited) stats.products.keptBossEdits++;
    else stats.products.updated++;
  }
}

async function upsertParties(tx: Tx, table: typeof agents | typeof suppliers, aliases: Map<string, Set<string>>): Promise<{ ids: Map<string, number>; created: number }> {
  const rows = await tx.select().from(table);
  const ids = new Map(rows.map((r) => [r.name, r.id]));
  const byName = new Map(rows.map((r) => [r.name, r]));
  let created = 0;
  for (const [name, raws] of aliases) {
    const al = [...raws].filter((r) => r !== name).sort();
    const cur = byName.get(name);
    if (!cur) {
      const [row] = await tx.insert(table).values({ name, aliases: al }).returning({ id: table.id });
      ids.set(name, row!.id);
      created++;
    } else {
      const merged = [...new Set([...cur.aliases, ...al])].sort();
      if (merged.length !== cur.aliases.length) await tx.update(table).set({ aliases: merged }).where(eq(table.id, cur.id));
    }
  }
  return { ids, created };
}

export async function loadAll(
  db: DB,
  input: { orders: SourceOrder[]; kb01: KbProduct[]; project: KbProduct[]; details: KbProduct[]; prices: KbProduct[]; qa: KbQa[]; rules: KbRule[]; sheets?: KbSheet[] },
  map: NameMap,
  canonical: Map<string, string>,
  runBy: string,
  /** import keys the Boss confirmed are different orders, although they look like one in the app */
  importAnyway: ReadonlySet<string> = new Set(),
): Promise<{ stats: LoadStats; resolved: Map<string, ResolvedNames> }> {
  const stats: LoadStats = {
    products: { created: 0, updated: 0, keptBossEdits: 0 },
    agents: { created: 0 },
    suppliers: { created: 0 },
    customers: { created: 0, updated: 0, linked: 0 },
    orders: { created: 0, updated: 0, skippedEditedInApp: 0, noStaff: 0, noProduct: 0, possibleDuplicates: [] },
    payments: { created: 0, existing: 0, skippedNonPositive: 0, addedLater: 0, toCheck: [] },
    qa: { created: 0, updated: 0, skippedDecided: 0 },
    rules: 0,
  };
  map.resetCounts();

  // resolve every free-typed name once
  const resolved = new Map<string, ResolvedNames>();
  const agentAliases = new Map<string, Set<string>>();
  const supplierAliases = new Map<string, Set<string>>();
  const productPatches = buildProductPatches(input.kb01, input.project, input.details, input.prices, map, canonical);
  for (const o of input.orders) {
    const r: ResolvedNames = {
      staff: map.resolve('staff', o.staffRaw, canonical),
      agent: map.resolve('agent', o.agentRaw, canonical),
      supplier: map.resolve('supplier', o.supplierRaw, canonical),
      product: map.resolve('product', o.productRaw, canonical),
    };
    resolved.set(o.importKey, r);
    if (r.agent) (agentAliases.get(r.agent) ?? agentAliases.set(r.agent, new Set()).get(r.agent)!).add(o.agentRaw.trim());
    if (r.supplier) (supplierAliases.get(r.supplier) ?? supplierAliases.set(r.supplier, new Set()).get(r.supplier)!).add(o.supplierRaw.trim());
    if (r.product && !productPatches.has(r.product)) productPatches.set(r.product, { name: r.product, notes: [], currency: o.currency });
  }

  await db.transaction(async (tx) => {
    await upsertProducts(tx, productPatches, stats);
    const productIds = new Map((await tx.select({ id: products.id, name: products.name }).from(products)).map((p) => [p.name, p.id]));
    const ag = await upsertParties(tx, agents, agentAliases);
    stats.agents.created = ag.created;
    const sp = await upsertParties(tx, suppliers, supplierAliases);
    stats.suppliers.created = sp.created;
    const staffIds = new Map(
      (await tx.select({ id: users.id, staffName: users.staffName }).from(users).where(isNotNull(users.staffName))).map((u) => [u.staffName!.toUpperCase(), u.id]),
    );

    const dups = await findPossibleDuplicates(tx, input.orders, (o) => resolved.get(o.importKey)!.product);
    stats.orders.possibleDuplicates = dups.filter((x) => !importAnyway.has(x.importKey));
    const leftOut = new Set(stats.orders.possibleDuplicates.map((x) => x.importKey));
    const incoming = input.orders.filter((o) => !leftOut.has(o.importKey));

    // customers: one per name + passport last 4 (across both sources)
    const custKey = (o: SourceOrder) => `cust:${nameKey(o.customerName)}:${o.passportLast4 ?? '-'}`;
    const groups = new Map<string, SourceOrder[]>();
    for (const o of incoming) (groups.get(custKey(o)) ?? groups.set(custKey(o), []).get(custKey(o))!).push(o);
    const existingCust = new Map(
      (await tx.select({ id: customers.id, importKey: customers.importKey }).from(customers).where(isNotNull(customers.importKey))).map((c) => [c.importKey!, c.id]),
    );
    // customers typed into the app or brought in from Reminder Hub have no "cust:" key
    const appCust = new Map<string, number>();
    for (const c of await tx
      .select({ id: customers.id, name: customers.name, last4: customers.passportLast4 })
      .from(customers)
      .where(and(isNull(customers.erasedAt), or(isNull(customers.importKey), notLike(customers.importKey, 'cust:%'))))
      .orderBy(customers.id)) {
      const k = personKey(c.name, c.last4);
      if (!appCust.has(k)) appCust.set(k, c.id);
    }
    const customerIds = new Map<string, number>();
    for (const [key, os] of groups) {
      const sorted = [...os].sort((a, b) => a.orderDate.localeCompare(b.orderDate));
      const latest = sorted[sorted.length - 1]!;
      const withPass = sorted.filter((o) => o.passExpiry).pop();
      const values = {
        name: latest.customerName,
        passportLast4: latest.passportLast4,
        contact: sorted.map((o) => o.contact).filter(Boolean).pop() ?? null,
        currentPass: withPass ? (resolved.get(withPass.importKey)?.product ?? null) : null,
        passExpiry: withPass?.passExpiry ?? null,
        ownerUserId: staffIds.get((resolved.get(latest.importKey)?.staff ?? '').toUpperCase()) ?? null,
      };
      const id = existingCust.get(key);
      if (id) {
        // never blank something filled in by the app; the later expiry wins (as in the Reminder Hub import)
        await tx
          .update(customers)
          .set({
            name: values.name,
            contact: sql`coalesce(${values.contact}::text, ${customers.contact})`,
            currentPass: sql`coalesce(${values.currentPass}::text, ${customers.currentPass})`,
            passExpiry: sql`greatest(${values.passExpiry}::date, ${customers.passExpiry})`,
            ownerUserId: sql`coalesce(${values.ownerUserId}::int, ${customers.ownerUserId})`,
          })
          .where(eq(customers.id, id));
        customerIds.set(key, id);
        stats.customers.updated++;
      } else if (appCust.has(personKey(latest.customerName, latest.passportLast4))) {
        // already in the app: use that customer and only fill in what is empty
        const appId = appCust.get(personKey(latest.customerName, latest.passportLast4))!;
        await tx
          .update(customers)
          .set({
            contact: sql`coalesce(${customers.contact}, ${values.contact}::text)`,
            currentPass: sql`coalesce(${customers.currentPass}, ${values.currentPass}::text)`,
            passExpiry: sql`greatest(${customers.passExpiry}, ${values.passExpiry}::date)`,
            ownerUserId: sql`coalesce(${customers.ownerUserId}, ${values.ownerUserId}::int)`,
          })
          .where(eq(customers.id, appId));
        customerIds.set(key, appId);
        stats.customers.linked++;
      } else {
        const [row] = await tx.insert(customers).values({ ...values, importKey: key }).returning({ id: customers.id });
        customerIds.set(key, row!.id);
        stats.customers.created++;
      }
    }

    // orders
    const existingOrders = new Map(
      (await tx.select({ id: orders.id, importKey: orders.importKey, orderNo: orders.orderNo, updatedBy: orders.updatedBy }).from(orders).where(isNotNull(orders.importKey))).map(
        (o) => [o.importKey!, o],
      ),
    );
    const existingReceipts = new Set((await tx.select({ r: payments.receiptNo }).from(payments).where(like(payments.receiptNo, 'IMP-%'))).map((p) => p.r));
    // payments already on the orders in this file, to see what was received since the last import
    const paid = new Map<number, (typeof payments.$inferSelect)[]>();
    const knownIds = incoming.map((o) => existingOrders.get(o.importKey)?.id).filter((x): x is number => x !== undefined);
    for (let i = 0; i < knownIds.length; i += 5000)
      for (const p of await tx.select().from(payments).where(inArray(payments.orderId, knownIds.slice(i, i + 5000)))) (paid.get(p.orderId) ?? paid.set(p.orderId, []).get(p.orderId)!).push(p);
    const audits: (typeof auditLog.$inferInsert)[] = [];
    const flushAudits = async () => {
      if (audits.length) await tx.insert(auditLog).values(audits.splice(0, audits.length));
    };

    for (const o of incoming) {
      const r = resolved.get(o.importKey)!;
      const staffUserId = r.staff ? (staffIds.get(r.staff.toUpperCase()) ?? null) : null;
      if (!staffUserId) stats.orders.noStaff++;
      const productId = r.product ? (productIds.get(r.product) ?? null) : null;
      if (!productId) stats.orders.noProduct++;
      const values = {
        customerId: customerIds.get(custKey(o))!,
        productId,
        staffUserId,
        agentId: r.agent ? (ag.ids.get(r.agent) ?? null) : null,
        supplierId: r.supplier ? (sp.ids.get(r.supplier) ?? null) : null,
        currency: o.currency,
        sellPrice: toMoney(o.sell),
        // Adj Cost in the old sheet is deducted from what the customer pays (BALANCE = J+K−L−N)
        extraFee: toMoney(d(o.extra).minus(o.adjCost)),
        cost: toMoney(o.cost),
        profitShare: toMoney(o.share),
        stage: o.stage,
        orderDate: o.orderDate,
        // the current system's payment_confirmed_at (when the balance was confirmed paid)
        paymentConfirmedAt: o.payDate ? new Date(`${o.payDate}T00:00:00+08:00`) : null,
        notes: o.notes,
        cancelled: o.cancelled,
        source: 'import' as const,
        importKey: o.importKey,
        importRef: { ...o.raw, _flags: o.flags, _progress: o.progress, _sheet: o.sheet, _row: o.rowNo },
      };
      const cur = existingOrders.get(o.importKey);
      let orderId: number;
      let orderNo: string;
      if (cur) {
        orderId = cur.id;
        orderNo = cur.orderNo;
        if (cur.updatedBy !== null) {
          stats.orders.skippedEditedInApp++;
        } else {
          await tx.update(orders).set({ ...values, updatedAt: new Date() }).where(eq(orders.id, cur.id));
          stats.orders.updated++;
        }
      } else {
        orderNo = await nextOrderNo(tx, o.orderDate);
        const [row] = await tx.insert(orders).values({ ...values, orderNo }).returning({ id: orders.id });
        orderId = row!.id;
        stats.orders.created++;
        audits.push({ userId: null, entity: 'order', entityId: String(orderId), action: 'import_create', after: { orderNo, importKey: o.importKey }, requestId: runBy });
      }

      // payments: deposit (押金) and, for CX_2026 rows with 支付日期, the balance
      const total = d(o.sell).plus(o.extra).minus(o.adjCost);
      const before = paid.get(orderId);
      if (o.source === 'export' && before?.length) {
        // 押金 in the current system is everything received so far: add only what is new. Payments
        // typed into the app count too, so money entered in both places is not added twice.
        const target = o.payDate && total.greaterThan(o.deposit) ? total : d(o.deposit);
        const more = target.minus(netReceived(before));
        // the Boss confirmed the balance as paid here; the current system never recorded it
        const confirmedHere = more.lessThan(0) && before.some((p) => isOldPaidReceipt(p.receiptNo) && !p.reversedByPaymentId);
        if (more.isZero() || confirmedHere) stats.payments.existing++;
        else if (more.lessThan(0) || before.some((p) => p.kind === 'refund' || p.kind === 'reversal')) {
          // refunded, reversed, or lower than the app: only the Boss can tell which side is right
          stats.payments.toCheck.push(`NO ${o.importKey.split(':').pop()} (${orderNo}): ${o.currency} ${toMoney(target)} ≠ ${toMoney(netReceived(before))}`);
        } else {
          let n = 2;
          while (existingReceipts.has(`IMP-${orderNo}-R${n}`)) n++;
          const receiptNo = `IMP-${orderNo}-R${n}`;
          await tx.insert(payments).values({
            orderId,
            kind: target.greaterThanOrEqualTo(total) ? 'balance' : 'deposit',
            amount: toMoney(more),
            method: o.payMethod,
            // the current system keeps only a running total, so without a confirmed date it is today
            paidOn: o.payDate ?? todayKL(),
            receiptNo,
            source: 'import',
          });
          existingReceipts.add(receiptNo);
          stats.payments.addedLater++;
        }
        if (audits.length >= 500) await flushAudits();
        continue;
      }
      const pays: { kind: 'deposit' | 'balance'; amount: ReturnType<typeof d>; paidOn: string; method: string | null }[] = [];
      if (o.deposit !== 0) pays.push({ kind: 'deposit', amount: d(o.deposit), paidOn: o.orderDate, method: o.source === 'export' ? o.payMethod : null });
      if (o.payDate) pays.push({ kind: 'balance', amount: total.minus(o.deposit), paidOn: o.payDate, method: o.payMethod });
      for (const p of pays) {
        const receiptNo = importReceiptNo(orderNo, p.kind);
        if (existingReceipts.has(receiptNo)) {
          stats.payments.existing++;
          continue;
        }
        if (!p.amount.greaterThan(0)) {
          stats.payments.skippedNonPositive++;
          continue;
        }
        await tx.insert(payments).values({
          orderId,
          kind: p.kind,
          amount: toMoney(p.amount),
          method: p.method,
          paidOn: p.paidOn,
          receiptNo,
          source: 'import',
        });
        existingReceipts.add(receiptNo);
        stats.payments.created++;
      }
      if (audits.length >= 500) await flushAudits();
    }
    await flushAudits();

    // knowledge base Q&A → suggestions (never overwrite one the Boss has decided)
    for (const q of input.qa) {
      const [cur] = await tx.select().from(qa).where(eq(qa.code, q.code)).limit(1);
      if (!cur) {
        await tx.insert(qa).values({ code: q.code, category: q.category, question: q.question, answer: q.answer, status: 'suggested' });
        stats.qa.created++;
      } else if (cur.status === 'suggested' && cur.decidedBy === null) {
        await tx.update(qa).set({ category: q.category, question: q.question, answer: q.answer }).where(eq(qa.id, cur.id));
        stats.qa.updated++;
      } else stats.qa.skippedDecided++;
    }
    if (input.rules.length) {
      await tx.update(settings).set({ aiRules: input.rules }).where(eq(settings.id, 1));
      stats.rules = input.rules.length;
    }
    for (const s of input.sheets ?? []) {
      const set = { header: s.header, rows: s.rows, updatedAt: new Date() };
      await tx.insert(kbSheets).values({ sheet: s.sheet, ...set }).onConflictDoUpdate({ target: kbSheets.sheet, set });
    }
    await tx.insert(auditLog).values({ userId: null, entity: 'import', action: 'run', after: stats as unknown as object, requestId: runBy });
  });
  return { stats, resolved };
}

export interface ResolvedNames {
  staff: string;
  agent: string;
  supplier: string;
  product: string;
}

/** Orders per source currently in the database (for the reconciliation count check). */
export async function countImported(db: DB): Promise<Record<string, number>> {
  const rows = (await db.execute(sql`select split_part(import_key, ':', 1) as src, count(*)::int as n from orders where import_key is not null group by 1`)) as unknown as {
    src: string;
    n: number;
  }[];
  return Object.fromEntries(rows.map((r) => [r.src, r.n]));
}
