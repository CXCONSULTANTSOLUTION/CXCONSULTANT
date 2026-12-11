import { eq } from 'drizzle-orm';
import { getDb } from '@/server/db/client';
import { customers, users } from '@/server/db/schema';
import { createSession, SESSION_COOKIE, type SessionUser } from '@/server/auth/session';
import { createUser } from '@/server/services/users';

export const BASE = 'http://localhost:3000';

export async function makeUser(username: string, role: 'boss' | 'staff' | 'finance', staffName?: string) {
  const db = getDb();
  const { user } = await createUser(db, { name: username, username, role, staffName }, null);
  await db.update(users).set({ mustChangePassword: false }).where(eq(users.id, user.id));
  const token = await createSession(db, user.id);
  const session: SessionUser = { id: user.id, name: username, username, role, staffName: staffName ?? null, mustChangePassword: false, sessionId: 0 };
  return { id: user.id, token, session };
}

export async function makeCustomer(name: string, ownerUserId: number | null) {
  const [c] = await getDb().insert(customers).values({ name, ownerUserId }).returning({ id: customers.id });
  return c!.id;
}

export function req(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('cookie', `${SESSION_COOKIE}=${token}`);
  if (init.method && init.method !== 'GET') { headers.set('origin', BASE); headers.set('content-type', 'application/json'); }
  return new Request(BASE + path, { ...init, headers });
}

export const params = (p: Record<string, string>) => ({ params: Promise.resolve(p) });
