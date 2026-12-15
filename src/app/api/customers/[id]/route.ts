import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { updateCustomer } from '@/server/services/orders';

export const PATCH = api({ roles: ['boss', 'staff'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const c = await updateCustomer(getDb(), user, id, (await req.json()) as never, requestId);
  return json({ id: c.id, passExpiry: c.passExpiry, passportExpiry: c.passportExpiry });
});
