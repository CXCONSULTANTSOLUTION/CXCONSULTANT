import { and, eq, gt, sql } from 'drizzle-orm';
import { getDb, type DbOrTx } from '../db/client';
import { sessions, users } from '../db/schema';
import { hashToken, newToken } from './tokens';

export const SESSION_COOKIE = 'cx_session';
export const SESSION_IDLE_DAYS = 30;
const TOUCH_AFTER_MS = 5 * 60 * 1000;

export type Role = 'boss' | 'staff' | 'finance' | 'agent';

export interface SessionUser {
  id: number;
  name: string;
  username: string;
  role: Role;
  staffName: string | null;
  mustChangePassword: boolean;
  sessionId: number;
}

export async function createSession(db: DbOrTx, userId: number, ip?: string, userAgent?: string): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, ip: ip ?? null, userAgent: userAgent?.slice(0, 300) ?? null });
  return token;
}

export async function getSessionUser(token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length > 200) return null;
  const db = getDb();
  const idleCutoff = sql`now() - interval '${sql.raw(String(SESSION_IDLE_DAYS))} days'`;
  const rows = await db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      id: users.id,
      name: users.name,
      username: users.username,
      role: users.role,
      staffName: users.staffName,
      mustChangePassword: users.mustChangePassword,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), eq(users.active, true), gt(sessions.lastSeenAt, idleCutoff)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (Date.now() - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.sessionId));
  }
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role,
    staffName: row.staffName,
    mustChangePassword: row.mustChangePassword,
    sessionId: row.sessionId,
  };
}

export async function deleteSession(db: DbOrTx, sessionId: number): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function revokeAllSessions(db: DbOrTx, userId: number): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

export function sessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_IDLE_DAYS * 86400}${secure}`;
}

export function clearSessionCookie(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
