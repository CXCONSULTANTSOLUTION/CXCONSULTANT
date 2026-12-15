import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { agentQuestion } from '@/server/services/agentPortal';

export const POST = api({ roles: ['agent'] }, async ({ req, user, requestId }) => {
  const body = (await req.json()) as { period?: unknown; text?: unknown };
  return json(await agentQuestion(getDb(), user, { period: String(body.period ?? ''), text: String(body.text ?? '') }, requestId), { status: 201 });
});
