import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { json } from '@/server/http';
import { writeAudit } from '@/server/services/audit';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.object({
  toneSignoff: z.string().trim().max(300).nullable().optional(),
  alertPrefs: z.object({ submit: z.boolean(), collect: z.boolean(), follow: z.boolean(), paid: z.boolean(), quietStart: hhmm, quietEnd: hhmm }).optional(),
});

/** FR-30: each person's tone / sign-off, added to their AI prompt. */
export const PATCH = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => {
  const data = schema.parse(await req.json());
  const set: Partial<typeof users.$inferInsert> = {};
  if (data.toneSignoff !== undefined) set.toneSignoff = data.toneSignoff || null;
  if (data.alertPrefs) set.alertPrefs = data.alertPrefs;
  if (Object.keys(set).length) await getDb().update(users).set(set).where(eq(users.id, user.id));
  await writeAudit(getDb(), { userId: user.id, entity: 'user', entityId: user.id, action: 'tone', after: data, requestId });
  return json({ ok: true });
});
