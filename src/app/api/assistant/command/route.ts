import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { interpretCommand } from '@/server/services/assistant';

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user }) => {
  const body = (await req.json()) as { text?: unknown };
  return json(await interpretCommand(getDb(), user, String(body.text ?? '')));
});
