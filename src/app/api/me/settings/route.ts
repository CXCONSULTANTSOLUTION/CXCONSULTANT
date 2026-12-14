import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { json } from '@/server/http';
import { writeAudit } from '@/server/services/audit';

const schema = z.object({ toneSignoff: z.string().trim().max(300).nullable() });

/** FR-30: each person's tone / sign-off, added to their AI prompt. */
export const PATCH = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => {
  const data = schema.parse(await req.json());
  await getDb().update(users).set({ toneSignoff: data.toneSignoff || null }).where(eq(users.id, user.id));
  await writeAudit(getDb(), { userId: user.id, entity: 'user', entityId: user.id, action: 'tone', after: data, requestId });
  return json({ ok: true });
});
