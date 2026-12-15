import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { agents, users } from '../db/schema';
import { generateTempPassword, hashPassword } from '../auth/password';
import { revokeAllSessions } from '../auth/session';
import { HttpError } from '../http';
import { writeAudit } from './audit';

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, '用户名只能用字母、数字、点、横线，3–40 位 Username: 3–40 letters/numbers');

export const createUserSchema = z.object({
  name: z.string().trim().min(1).max(100),
  username: usernameSchema,
  email: z.string().trim().email().max(200).optional().or(z.literal('').transform(() => undefined)),
  role: z.enum(['boss', 'staff', 'finance', 'agent']),
  staffName: z.string().trim().min(1).max(50).optional(),
  /** required for role agent: the agent this login belongs to */
  agentId: z.number().int().positive().optional(),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  role: z.enum(['boss', 'staff', 'finance', 'agent']).optional(),
  staffName: z.string().trim().min(1).max(50).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional(),
  active: z.boolean().optional(),
});

export const publicUserColumns = {
  id: users.id,
  name: users.name,
  username: users.username,
  email: users.email,
  role: users.role,
  staffName: users.staffName,
  agentId: users.agentId,
  active: users.active,
  mustChangePassword: users.mustChangePassword,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
} as const;

export async function listUsers(db: DB) {
  return db.select(publicUserColumns).from(users).orderBy(asc(users.role), asc(users.name));
}

function uniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code: string }).code === '23505';
}

/** Creates a user with a temporary password that must be changed at first login. Returns it once. */
export async function createUser(db: DB, input: z.input<typeof createUserSchema>, byUserId: number | null, requestId?: string) {
  const data = createUserSchema.parse(input);
  if (data.role === 'staff' && !data.staffName) throw new HttpError(400, '员工需要填写对接人名字 Staff need a staff name');
  if (data.role === 'agent') {
    if (!data.agentId) throw new HttpError(400, '代理账号要选是哪个代理 Choose the agent for this account');
    const [a] = await db.select({ id: agents.id }).from(agents).where(eq(agents.id, data.agentId)).limit(1);
    if (!a) throw new HttpError(400, '代理不存在 Unknown agent');
  }
  const tempPassword = generateTempPassword();
  try {
    const [row] = await db
      .insert(users)
      .values({
        name: data.name,
        username: data.username,
        email: data.email ?? null,
        role: data.role,
        staffName: data.role === 'agent' ? null : (data.staffName ?? null),
        agentId: data.role === 'agent' ? data.agentId! : null,
        passwordHash: await hashPassword(tempPassword),
        mustChangePassword: true,
      })
      .returning(publicUserColumns);
    await writeAudit(db, { userId: byUserId, entity: 'user', entityId: row!.id, action: 'create', after: row, requestId });
    return { user: row!, tempPassword };
  } catch (err) {
    if (uniqueViolation(err)) throw new HttpError(409, '用户名、邮箱或对接人名字已存在 Username, email or staff name already used');
    throw err;
  }
}

export async function updateUser(db: DB, id: number, input: z.input<typeof updateUserSchema>, byUserId: number, requestId?: string) {
  const data = updateUserSchema.parse(input);
  if (data.role === 'agent') throw new HttpError(400, '代理账号请新建 Create a new account for an agent');
  if (id === byUserId && (data.active === false || (data.role && data.role !== 'boss'))) {
    throw new HttpError(400, '不能停用或降级自己 You cannot deactivate or demote yourself');
  }
  return db.transaction(async (tx) => {
    const [before] = await tx.select(publicUserColumns).from(users).where(eq(users.id, id)).for('update').limit(1);
    if (!before) throw new HttpError(404, 'Not found');
    try {
      const [after] = await tx.update(users).set(data).where(eq(users.id, id)).returning(publicUserColumns);
      // deactivation or role change takes effect immediately
      if (data.active === false || (data.role && data.role !== before.role)) await revokeAllSessions(tx, id);
      await writeAudit(tx, { userId: byUserId, entity: 'user', entityId: id, action: data.active === false ? 'deactivate' : 'update', before, after, requestId });
      return after!;
    } catch (err) {
      if (uniqueViolation(err)) throw new HttpError(409, '用户名、邮箱或对接人名字已存在 Already used');
      throw err;
    }
  });
}

export async function countActiveBosses(db: DB): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(sql`${users.role} = 'boss' and ${users.active}`);
  return r?.n ?? 0;
}
