/**
 * 资料清单 Document checklist per order. The list starts from the product's documents (from the
 * knowledge base); staff tick what the customer has sent and can add or remove items. Staff
 * only on their own orders (the order lookup enforces it).
 */
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { orderDocuments, orders, products } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { forbidden, HttpError, notFound } from '../http';
import { writeAudit } from './audit';
import { getOrder } from './orders';

export interface DocItem {
  id: number;
  name: string;
  received: boolean;
  receivedAt: string | null;
}

const canEdit = (u: SessionUser) => u.role === 'boss' || u.role === 'staff';

/** Adds the product's documents that are not on the list yet (never removes anything). */
export async function seedFromProduct(tx: DbOrTx, orderId: number): Promise<number> {
  const [row] = await tx.select({ docs: products.documentsTemplate }).from(orders).innerJoin(products, eq(products.id, orders.productId)).where(eq(orders.id, orderId)).limit(1);
  const names = [...new Set((row?.docs ?? []).map((d) => d.trim()).filter((d) => d && d.length <= 200))];
  if (!names.length) return 0;
  const added = await tx.insert(orderDocuments).values(names.map((name) => ({ orderId, name }))).onConflictDoNothing().returning({ id: orderDocuments.id });
  return added.length;
}

async function rows(db: DbOrTx, orderId: number): Promise<DocItem[]> {
  return (await db.select().from(orderDocuments).where(eq(orderDocuments.orderId, orderId)).orderBy(asc(orderDocuments.id))).map((d) => ({
    id: d.id,
    name: d.name,
    received: d.received,
    receivedAt: d.receivedAt?.toISOString() ?? null,
  }));
}

/** The checklist; the first time an order with a product is opened, it starts from the product's list. */
export async function listDocuments(db: DB, user: SessionUser, orderId: number) {
  if (!canEdit(user) && user.role !== 'finance') throw forbidden();
  const o = await getOrder(db, user, orderId);
  let items = await rows(db, o.id);
  if (!items.length && o.productId) {
    await seedFromProduct(db, o.id);
    items = await rows(db, o.id);
  }
  return { items, received: items.filter((i) => i.received).length, total: items.length, missing: items.filter((i) => !i.received).map((i) => i.name) };
}

export const docActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('tick'), id: z.number().int().positive(), received: z.boolean() }),
  z.object({ action: z.literal('add'), name: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal('remove'), id: z.number().int().positive() }),
  z.object({ action: z.literal('reload') }),
]);

export async function changeDocuments(db: DB, user: SessionUser, orderId: number, input: z.input<typeof docActionSchema>, requestId?: string) {
  if (!canEdit(user)) throw forbidden();
  const a = docActionSchema.parse(input);
  const o = await getOrder(db, user, orderId); // 404 for orders that are not theirs
  await db.transaction(async (tx) => {
    if (a.action === 'add') {
      const [d] = await tx.insert(orderDocuments).values({ orderId: o.id, name: a.name }).onConflictDoNothing().returning();
      if (!d) throw new HttpError(409, '清单里已经有了 Already on the list');
      await writeAudit(tx, { userId: user.id, entity: 'order_document', entityId: d.id, action: 'add', after: d, requestId });
    } else if (a.action === 'reload') {
      const n = await seedFromProduct(tx, o.id);
      await writeAudit(tx, { userId: user.id, entity: 'order', entityId: o.id, action: 'documents_reload', after: { added: n }, requestId });
    } else {
      const [before] = await tx.select().from(orderDocuments).where(and(eq(orderDocuments.id, a.id), eq(orderDocuments.orderId, o.id))).limit(1);
      if (!before) throw notFound();
      if (a.action === 'remove') {
        await tx.delete(orderDocuments).where(eq(orderDocuments.id, a.id));
        await writeAudit(tx, { userId: user.id, entity: 'order_document', entityId: a.id, action: 'remove', before, requestId });
      } else {
        const [after] = await tx
          .update(orderDocuments)
          .set({ received: a.received, receivedAt: a.received ? new Date() : null, receivedBy: a.received ? user.id : null })
          .where(eq(orderDocuments.id, a.id))
          .returning();
        await writeAudit(tx, { userId: user.id, entity: 'order_document', entityId: a.id, action: a.received ? 'received' : 'unticked', before, after, requestId });
      }
    }
  });
  return listDocuments(db, user, o.id);
}
