import { eq, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { users } from '../db/schema';
import { generateTempPassword, hashPassword } from '../auth/password';
import { writeAudit } from './audit';

/** Accounts to create. ADAM (叮当) is the Boss; the others are follow-up staff. */
export const STAFF_ACCOUNTS: { staffName: string; username: string; name: string; role: 'boss' | 'staff' }[] = [
  { staffName: 'ADAM', username: 'adam', name: 'ADAM (叮当)', role: 'boss' },
  { staffName: '静香', username: 'jingxiang', name: '静香', role: 'staff' },
  { staffName: '哆啦美', username: 'duolamei', name: '哆啦美', role: 'staff' },
  { staffName: '胖小珠', username: 'pangxiaozhu', name: '胖小珠', role: 'staff' },
  { staffName: 'YUPPY', username: 'yuppy', name: 'YUPPY', role: 'staff' },
  { staffName: 'BELINDA', username: 'belinda', name: 'BELINDA', role: 'staff' },
];

/**
 * Creates any missing accounts with a temporary password (must be changed at first login) and
 * links an existing account with the same username to its staff name. Returns the new passwords
 * once; they are never stored in plain text.
 */
export async function ensureStaffAccounts(db: DB): Promise<{ username: string; name: string; role: string; tempPassword: string }[]> {
  const created: { username: string; name: string; role: string; tempPassword: string }[] = [];
  for (const a of STAFF_ACCOUNTS) {
    const [byName] = await db.select().from(users).where(eq(users.staffName, a.staffName)).limit(1);
    if (byName) continue;
    const [byUsername] = await db.select().from(users).where(sql`lower(${users.username}) = ${a.username}`).limit(1);
    if (byUsername) {
      // e.g. the bootstrap Boss "adam": attach the staff name so imported orders link to it
      await db.update(users).set({ staffName: a.staffName, name: byUsername.name === 'Boss' ? a.name : byUsername.name }).where(eq(users.id, byUsername.id));
      await writeAudit(db, { userId: null, entity: 'user', entityId: byUsername.id, action: 'link_staff_name', after: { staffName: a.staffName } });
      continue;
    }
    const tempPassword = generateTempPassword();
    const [row] = await db
      .insert(users)
      .values({ name: a.name, username: a.username, role: a.role, staffName: a.staffName, passwordHash: await hashPassword(tempPassword), mustChangePassword: true })
      .returning({ id: users.id });
    await writeAudit(db, { userId: null, entity: 'user', entityId: row!.id, action: 'create', after: { username: a.username, role: a.role, staffName: a.staffName } });
    created.push({ username: a.username, name: a.name, role: a.role, tempPassword });
  }
  return created;
}
