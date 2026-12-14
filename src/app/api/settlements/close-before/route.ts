import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { markSettledBefore } from '@/server/services/settlements';

/** History clean-up: months before `before` are marked settled outside the app. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => {
  const body = z.object({ type: z.string(), before: z.string() }).parse(await req.json());
  return json(await markSettledBefore(getDb(), user, body, requestId));
});
