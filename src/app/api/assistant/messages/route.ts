import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { listMessages } from '@/server/services/assistant';

export const GET = api({ roles: ['boss', 'staff'] }, async ({ req, user }) => {
  const id = z.coerce.number().int().positive().parse(new URL(req.url).searchParams.get('customerId'));
  return json(await listMessages(getDb(), user, id));
});
