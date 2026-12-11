/** Local development only: set a user's password without the forced change. Refuses in production. */
import { eq, sql } from 'drizzle-orm';
import { closeDb, getDb } from '../src/server/db/client';
import { users } from '../src/server/db/schema';
import { hashPassword } from '../src/server/auth/password';

async function main() {
  if (process.env.NODE_ENV === 'production' || !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('dev only (local database)');
  const [username, password] = process.argv.slice(2);
  if (!username || !password) throw new Error('usage: dev-set-password <username> <password>');
  const db = getDb();
  const r = await db.update(users).set({ passwordHash: await hashPassword(password), mustChangePassword: false, failedLogins: 0, lockedUntil: null }).where(eq(sql`lower(${users.username})`, username.toLowerCase())).returning({ id: users.id });
  console.log(r.length ? 'ok' : 'no such user');
  await closeDb();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
