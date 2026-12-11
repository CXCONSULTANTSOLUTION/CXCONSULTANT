import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { updateUser } from '@/server/services/users';

export const PATCH = api({ roles: ['boss'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  return json(await updateUser(getDb(), id, await req.json(), user.id, requestId));
});
