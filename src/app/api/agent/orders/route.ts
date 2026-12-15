import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { agentOrders } from '@/server/services/agentPortal';

export const GET = api({ roles: ['agent'] }, async ({ req, user }) => {
  const sp = new URL(req.url).searchParams;
  return json(await agentOrders(getDb(), user, { month: sp.get('month') || undefined, page: Number(sp.get('page')) || 1 }));
});
