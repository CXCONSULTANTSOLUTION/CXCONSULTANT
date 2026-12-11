import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { json } from '@/server/http';
import { createOrder, getOrder, listOrders } from '@/server/services/orders';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user }) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const result = await listOrders(getDb(), user, params);
  return json({ ...result, items: result.items.map((o) => orderView(o, user.role)) });
});

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => {
  const db = getDb();
  const o = await createOrder(db, user, await req.json(), requestId);
  return json({ order: orderView(await getOrder(db, user, o.id), user.role) }, { status: 201 });
});
