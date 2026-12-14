import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { decideQa } from '@/server/services/knowledge';

export const POST = api({ roles: ['boss'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const r = await decideQa(getDb(), user, id, (await req.json()) as never, requestId);
  return json({ id: r.id, status: r.status });
});
