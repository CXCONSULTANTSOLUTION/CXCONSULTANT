/**
 * Orders in an import file that look like one already typed into the app (or brought in from
 * Reminder Hub). They are left out of the import and listed for the Boss, who can say "different
 * order, import it anyway". Orders with the same import key are not checked: those are updates.
 */
import { and, eq, inArray, isNull, like, or } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { customers, orders, products } from '../db/schema';
import { nameKey } from './normalize';
import type { SourceOrder } from './sources';

export interface PossibleDuplicate {
  importKey: string;
  no: string;
  customer: string;
  product: string;
  orderDate: string;
  sell: string;
  currency: 'RM' | 'RMB';
  existingOrderNo: string;
  existingOrderDate: string;
}

/** The same person: name + passport last 4 (both sides must agree, also when there is no passport). */
export const personKey = (name: string, last4: string | null) => `${nameKey(name)}:${last4?.toUpperCase() ?? '-'}`;

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** An order typed into the app has about the same date; Reminder Hub used the submission date, which is later. */
const nearDates = (incoming: string, existing: string, fromReminderHub: boolean) => {
  const n = days(incoming, existing);
  return fromReminderHub ? n >= -7 && n <= 120 : Math.abs(n) <= 14;
};

export async function findPossibleDuplicates(db: DbOrTx, incoming: SourceOrder[], productOf: (o: SourceOrder) => string): Promise<PossibleDuplicate[]> {
  const rows = await db
    .select({ id: orders.id, orderNo: orders.orderNo, orderDate: orders.orderDate, importKey: orders.importKey, name: customers.name, last4: customers.passportLast4, product: products.name })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(products, eq(products.id, orders.productId))
    .where(and(eq(orders.cancelled, false), or(isNull(orders.importKey), like(orders.importKey, 'rh:%'))));
  if (!rows.length || !incoming.length) return [];
  const byPerson = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = personKey(r.name, r.last4);
    (byPerson.get(k) ?? byPerson.set(k, []).get(k)!).push(r);
  }
  const candidates = incoming.filter((o) => !o.cancelled && byPerson.has(personKey(o.customerName, o.passportLast4)));
  if (!candidates.length) return [];
  const known = new Set((await db.select({ k: orders.importKey }).from(orders).where(inArray(orders.importKey, candidates.map((o) => o.importKey)))).map((r) => r.k));
  const used = new Set<number>();
  const out: PossibleDuplicate[] = [];
  for (const o of candidates) {
    if (known.has(o.importKey)) continue;
    const product = productOf(o);
    const hit = byPerson
      .get(personKey(o.customerName, o.passportLast4))!
      .filter((r) => !used.has(r.id) && (!r.product || !product || nameKey(r.product) === nameKey(product)) && nearDates(o.orderDate, r.orderDate, r.importKey !== null))
      .sort((a, b) => Math.abs(days(o.orderDate, a.orderDate)) - Math.abs(days(o.orderDate, b.orderDate)))[0];
    if (!hit) continue;
    used.add(hit.id); // one order in the app can stand for only one row in the file
    out.push({ importKey: o.importKey, no: o.importKey.split(':').pop()!, customer: o.customerName, product, orderDate: o.orderDate, sell: o.sell.toFixed(2), currency: o.currency, existingOrderNo: hit.orderNo, existingOrderDate: hit.orderDate });
  }
  return out;
}
