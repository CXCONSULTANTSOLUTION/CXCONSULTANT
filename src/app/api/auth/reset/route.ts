import { z } from 'zod';
import { publicApi } from '@/server/auth/api';
import { rateLimit } from '@/server/auth/rateLimit';
import { getDb } from '@/server/db/client';
import { clientIp, HttpError, json } from '@/server/http';
import { resetPasswordWithToken } from '@/server/services/authService';

const schema = z.object({ token: z.string().min(10).max(200), newPassword: z.string().min(1).max(200) });

export const POST = publicApi(async ({ req, requestId }) => {
  if (!rateLimit(`reset:${clientIp(req)}`, 10, 60_000)) throw new HttpError(429, '尝试太多次 Too many attempts');
  const body = schema.parse(await req.json());
  await resetPasswordWithToken(getDb(), body.token, body.newPassword, requestId);
  return json({ ok: true });
});
