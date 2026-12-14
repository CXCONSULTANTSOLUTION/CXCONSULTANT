import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { createEscalation, listEscalations } from '@/server/services/escalations';

export const GET = api({ roles: ['boss', 'staff'] }, async ({ req, user }) => {
  const s = new URL(req.url).searchParams.get('status');
  const status = s === 'decided' || s === 'all' ? s : 'open';
  return json({ items: await listEscalations(getDb(), user, { status }) });
});

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => json(await createEscalation(getDb(), user, (await req.json()) as never, requestId), { status: 201 }));
