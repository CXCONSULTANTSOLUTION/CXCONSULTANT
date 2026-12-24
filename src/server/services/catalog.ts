import { and, asc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { DB } from '../db/client';
import { agents, customers, orders, products, suppliers } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { productView, type ProductRow } from '../dto/views';
import { notFound } from '../http';

export async function listProducts(db: DB, user: SessionUser, q?: string) {
  const where = q ? ilike(products.name, `%${q}%`) : undefined;
  const rows = await db.select().from(products).where(and(where, sql`${products.mergedIntoId} is null`)).orderBy(asc(products.name));
  return rows.map((p) => productView(p as ProductRow, user.role));
}

/**
 * Never on the price list, even with an approved price: immigration clearance bought for someone (保关, 绕关, 买关),
 * overstay/visa "activation", extensions without the person present, and borrowed tickets. Many of these have no
 * 合规复核 mark because they come from CX_2026 and not from the knowledge base.
 */
const NOT_ON_PRICE_LIST = '保关|绕关|买关|激活|人不去|借票';

/**
 * Customer-facing price list: active, un-merged products that have a firm (approved) or
 * indicative (reference) price. Costs and margins are never selected here.
 */
export async function listPriceList(db: DB) {
  return db
    .select({
      id: products.id,
      name: products.name,
      category: products.category,
      currency: products.currency,
      approvedPrice: products.approvedPrice,
      referencePrice: products.referencePrice,
      processingTime: products.processingTime,
      conditions: products.conditions,
    })
    .from(products)
    .where(
      and(
        eq(products.status, 'active'),
        isNull(products.mergedIntoId),
        sql`${products.name} !~ ${NOT_ON_PRICE_LIST}`,
        or(isNotNull(products.approvedPrice), isNotNull(products.referencePrice)),
      ),
    )
    .orderBy(asc(products.category), asc(products.name));
}

/** Staff see a customer when they own it or have an order for it. */
export function customerScope(user: SessionUser): SQL | undefined {
  if (user.role === 'boss' || user.role === 'finance') return undefined;
  if (user.role === 'staff') {
    return or(
      eq(customers.ownerUserId, user.id),
      inArray(customers.id, sql`(select ${orders.customerId} from ${orders} where ${orders.staffUserId} = ${user.id})`),
    );
  }
  return sql`false`;
}

const customerColumns = {
  id: customers.id,
  name: customers.name,
  passportLast4: customers.passportLast4,
  nationality: customers.nationality,
  age: customers.age,
  location: customers.location,
  contact: customers.contact,
  currentPass: customers.currentPass,
  passExpiry: customers.passExpiry,
  ownerUserId: customers.ownerUserId,
};

export async function listCustomers(db: DB, user: SessionUser, opts: { q?: string; page?: number; pageSize?: number } = {}) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 100);
  const page = Math.max(opts.page ?? 1, 1);
  const conds = [customerScope(user), opts.q ? ilike(customers.name, `%${opts.q}%`) : undefined, sql`${customers.erasedAt} is null`];
  return db
    .select(customerColumns)
    .from(customers)
    .where(and(...conds))
    .orderBy(asc(customers.name))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
}

export async function getCustomer(db: DB, user: SessionUser, id: number) {
  const [c] = await db
    .select(customerColumns)
    .from(customers)
    .where(and(eq(customers.id, id), customerScope(user)))
    .limit(1);
  if (!c) throw notFound();
  return c;
}

export async function listAgents(db: DB) {
  return db.select().from(agents).orderBy(asc(agents.name));
}

export async function listSuppliers(db: DB) {
  return db.select().from(suppliers).orderBy(asc(suppliers.name));
}
