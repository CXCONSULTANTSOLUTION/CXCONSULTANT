import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { settlementSummary } from '@/server/services/settlements';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => {
  const sp = new URL(req.url).searchParams;
  return json(await settlementSummary(getDb(), user, { type: sp.get('type') ?? 'agent', period: sp.get('period') || undefined, onlyOutstanding: sp.get('outstanding') === '1' }));
});
