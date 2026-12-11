import type { DB } from '../db/client';
import { users } from '../db/schema';
import { createResetToken } from './authService';
import { countActiveBosses, usernameSchema } from './users';
import { writeAudit } from './audit';

/**
 * First start: if there is no Boss yet, create one from BOOTSTRAP_BOSS_USERNAME and print a
 * one-time password-setup link to the server log (valid 24 hours).
 */
export async function ensureBootstrapBoss(db: DB): Promise<void> {
  if ((await countActiveBosses(db)) > 0) return;
  const raw = process.env.BOOTSTRAP_BOSS_USERNAME;
  if (!raw) {
    console.warn('[bootstrap] no Boss account and BOOTSTRAP_BOSS_USERNAME is not set');
    return;
  }
  const username = usernameSchema.parse(raw);
  const [row] = await db
    .insert(users)
    .values({ name: 'Boss', username, role: 'boss', passwordHash: null, mustChangePassword: false })
    .onConflictDoNothing()
    .returning({ id: users.id });
  if (!row) {
    console.warn(`[bootstrap] user "${username}" exists but is not an active Boss; not changed`);
    return;
  }
  await writeAudit(db, { userId: null, entity: 'user', entityId: row.id, action: 'bootstrap_boss' });
  const token = await createResetToken(db, row.id, null);
  const base = process.env.APP_BASE_URL ?? 'http://localhost:3000';
  console.log(`[bootstrap] Boss account "${username}" created. Set the password (one-time link, 24h): ${base}/reset/${token}`);
}
