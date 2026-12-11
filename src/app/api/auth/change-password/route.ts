import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { changePassword } from '@/server/services/authService';

const schema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });

export const POST = api({ allowMustChange: true }, async ({ req, user, requestId }) => {
  const body = schema.parse(await req.json());
  await changePassword(getDb(), user.id, body.currentPassword, body.newPassword, requestId);
  return json({ ok: true });
});
