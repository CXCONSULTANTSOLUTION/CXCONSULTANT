import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { listConversations } from '@/server/services/assistant';

export const GET = api({ roles: ['boss', 'staff'] }, async ({ req, user }) => {
  const q = new URL(req.url).searchParams.get('q')?.trim().slice(0, 100) || undefined;
  return json({ items: await listConversations(getDb(), user, q) });
});
