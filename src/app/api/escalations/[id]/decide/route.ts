import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { decideEscalation } from '@/server/services/escalations';
import { proposeBossAnswer } from '@/server/services/knowledge';

export const POST = api({ roles: ['boss'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  const r = await decideEscalation(db, user, id, (await req.json()) as never, requestId);
  // decision 14: when the Boss answers in words, the AI asks whether to keep it in the knowledge base
  const proposal = await proposeBossAnswer(db, r.escalation);
  return json({ status: r.escalation.status, applied: r.applied, proposal });
});
