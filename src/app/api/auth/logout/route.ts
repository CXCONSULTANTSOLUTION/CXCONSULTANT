import { api } from '@/server/auth/api';
import { clearSessionCookie, deleteSession } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { writeAudit } from '@/server/services/audit';

export const POST = api({ allowMustChange: true }, async ({ user, requestId }) => {
  const db = getDb();
  await deleteSession(db, user.sessionId);
  await writeAudit(db, { userId: user.id, entity: 'auth', action: 'logout', requestId });
  return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } });
});
