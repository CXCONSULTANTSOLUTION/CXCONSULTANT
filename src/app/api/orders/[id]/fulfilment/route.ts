import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { json } from '@/server/http';
import { getOrder, updateFulfilment } from '@/server/services/orders';

export const PATCH = api({ roles: ['boss', 'staff'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  await updateFulfilment(db, user, id, await req.json(), requestId);
  return json({ order: orderView(await getOrder(db, user, id), user.role) });
});
