import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { json } from '@/server/http';
import { getOrder, updateOrder } from '@/server/services/orders';
import { listPaymentsForOrder } from '@/server/services/payments';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ user, params }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  const order = await getOrder(db, user, id); // throws 404 when out of scope
  const pays = await listPaymentsForOrder(db, id);
  return json({
    order: orderView(order, user.role),
    payments: pays.map((p) => ({ id: p.id, kind: p.kind, amount: p.amount, method: p.method, reference: p.reference, paidOn: p.paidOn, receiptNo: p.receiptNo, reversed: p.reversedByPaymentId !== null })),
  });
});

export const PATCH = api({ roles: ['boss', 'staff'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  await updateOrder(db, user, id, await req.json(), requestId);
  return json({ order: orderView(await getOrder(db, user, id), user.role) });
});
