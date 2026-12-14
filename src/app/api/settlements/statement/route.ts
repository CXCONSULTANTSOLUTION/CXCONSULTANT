import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { settlementStatement } from '@/server/services/settlements';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => {
  const sp = new URL(req.url).searchParams;
  return json(await settlementStatement(getDb(), user, { type: sp.get('type') ?? '', partyId: z.coerce.number().int().positive().parse(sp.get('partyId')), period: sp.get('period') ?? '' }));
});
