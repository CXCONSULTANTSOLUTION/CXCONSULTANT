import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { authTokens, users } from '../db/schema';
import { hashPassword, passwordSchema, verifyPassword } from '../auth/password';
import { createSession, revokeAllSessions } from '../auth/session';
import { hashToken, newToken } from '../auth/tokens';
import { HttpError } from '../http';
import { writeAudit } from './audit';

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_LINK_HOURS = 24;

const LOGIN_FAILED = '用户名或密码错误 Wrong username or password';

export async function login(db: DB, username: string, password: string, meta: { ip?: string; userAgent?: string; requestId?: string }) {
  const uname = username.trim().toLowerCase();
  const [user] = await db.select().from(users).where(sql`lower(${users.username}) = ${uname}`).limit(1);
  if (!user || !user.active) {
    await verifyPassword(null, password); // keep timing similar
    await writeAudit(db, { userId: user?.id ?? null, entity: 'auth', action: 'login_failed', after: { username: uname }, requestId: meta.requestId });
    throw new HttpError(401, LOGIN_FAILED);
  }
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw new HttpError(429, `登录失败次数过多，请 ${LOCKOUT_MINUTES} 分钟后再试 Too many attempts, try again later`);
  }
  const ok = await verifyPassword(user.passwordHash, password);
  if (!ok) {
    const failed = user.failedLogins + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await db
      .update(users)
      .set({ failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : user.lockedUntil })
      .where(eq(users.id, user.id));
    await writeAudit(db, { userId: user.id, entity: 'auth', action: lock ? 'locked' : 'login_failed', requestId: meta.requestId });
    throw new HttpError(401, LOGIN_FAILED);
  }
  await db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const token = await createSession(db, user.id, meta.ip, meta.userAgent);
  await writeAudit(db, { userId: user.id, entity: 'auth', action: 'login', requestId: meta.requestId });
  return { token, mustChangePassword: user.mustChangePassword };
}

export async function changePassword(db: DB, userId: number, current: string, next: string, requestId?: string) {
  passwordSchema.parse(next);
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new HttpError(404, 'Not found');
  if (!(await verifyPassword(user.passwordHash, current))) throw new HttpError(400, '当前密码错误 Current password is wrong');
  if (current === next) throw new HttpError(400, '新密码不能和旧密码相同 Choose a different password');
  await db.update(users).set({ passwordHash: await hashPassword(next), mustChangePassword: false }).where(eq(users.id, userId));
  await writeAudit(db, { userId, entity: 'user', entityId: userId, action: 'password_changed', requestId });
}

/** Boss creates a one-time link; returns the raw token (shown once). Existing links are invalidated. */
export async function createResetToken(db: DB, userId: number, byUserId: number | null, requestId?: string): Promise<string> {
  const token = newToken();
  await db.transaction(async (tx) => {
    await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, 'password_reset'), isNull(authTokens.usedAt)));
    await tx.insert(authTokens).values({
      tokenHash: hashToken(token),
      userId,
      purpose: 'password_reset',
      expiresAt: new Date(Date.now() + RESET_LINK_HOURS * 3600_000),
    });
    await writeAudit(tx, { userId: byUserId, entity: 'user', entityId: userId, action: 'reset_link_created', requestId });
  });
  return token;
}

export async function resetPasswordWithToken(db: DB, token: string, next: string, requestId?: string) {
  passwordSchema.parse(next);
  const now = new Date();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(authTokens)
      .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.purpose, 'password_reset'), isNull(authTokens.usedAt), gt(authTokens.expiresAt, now)))
      .for('update')
      .limit(1);
    if (!row) throw new HttpError(400, '链接无效或已过期 Link is invalid or expired');
    const [user] = await tx.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (!user || !user.active) throw new HttpError(400, '链接无效或已过期 Link is invalid or expired');
    await tx.update(authTokens).set({ usedAt: now }).where(eq(authTokens.id, row.id));
    await tx
      .update(users)
      .set({ passwordHash: await hashPassword(next), mustChangePassword: false, failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, row.userId));
    await revokeAllSessions(tx, row.userId);
    await writeAudit(tx, { userId: row.userId, entity: 'user', entityId: row.userId, action: 'password_reset', requestId });
  });
}
