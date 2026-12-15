import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { agentAgree } from '@/server/services/agentPortal';

export const POST = api({ roles: ['agent'] }, async ({ req, user, requestId }) => {
  const body = (await req.json()) as { period?: unknown };
  return json(await agentAgree(getDb(), user, String(body.period ?? ''), requestId));
});
