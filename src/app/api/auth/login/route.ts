import { z } from 'zod';
import { publicApi } from '@/server/auth/api';
import { rateLimit } from '@/server/auth/rateLimit';
import { sessionCookie } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { clientIp, HttpError, json } from '@/server/http';
import { login } from '@/server/services/authService';

const schema = z.object({ username: z.string().trim().min(1).max(50), password: z.string().min(1).max(200) });

export const POST = publicApi(async ({ req, requestId }) => {
  const ip = clientIp(req);
  if (!rateLimit(`login:${ip}`, 20, 60_000)) throw new HttpError(429, '尝试太多次，请稍后再试 Too many attempts');
  const body = schema.parse(await req.json());
  const { token, mustChangePassword } = await login(getDb(), body.username, body.password, { ip, userAgent: req.headers.get('user-agent') ?? undefined, requestId });
  return json({ ok: true, mustChangePassword }, { headers: { 'set-cookie': sessionCookie(token) } });
});
