import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { json, notFound } from '@/server/http';
import { createResetToken } from '@/server/services/authService';

/** One-time password reset link (24h). Shown once to the Boss. */
export const POST = api({ roles: ['boss'] }, async ({ user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
  if (!target) throw notFound();
  const token = await createResetToken(db, id, user.id, requestId);
  const base = process.env.APP_BASE_URL ?? '';
  return json({ link: `${base}/reset/${token}`, expiresInHours: 24 });
});
