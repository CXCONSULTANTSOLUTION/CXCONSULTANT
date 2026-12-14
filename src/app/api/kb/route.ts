import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { listKnowledge, saveKnowledge } from '@/server/services/knowledge';

export const GET = api({ roles: ['boss', 'staff'] }, async ({ req, user }) => {
  const sp = new URL(req.url).searchParams;
  const s = sp.get('status');
  const status = s === 'approved' || s === 'rejected' || s === 'suggested' ? s : undefined;
  return json(await listKnowledge(getDb(), user, { status, q: sp.get('q')?.slice(0, 100) || undefined, page: Number(sp.get('page')) || 1 }));
});

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => json(await saveKnowledge(getDb(), user, (await req.json()) as never, requestId), { status: 201 }));
