import type { DbOrTx } from '../db/client';
import { auditLog } from '../db/schema';

export interface AuditEntry {
  userId: number | null;
  entity: string;
  entityId?: string | number | null;
  action: string;
  before?: unknown;
  after?: unknown;
  requestId?: string;
}

/** Strip fields that must never be written to the audit log. */
function clean(v: unknown): unknown {
  if (v === null || v === undefined || typeof v !== 'object') return v ?? null;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (k === 'passwordHash' || k === 'password' || k === 'tokenHash' || k === 'bytes') continue;
    out[k] = val instanceof Date ? val.toISOString() : val;
  }
  return out;
}

export async function writeAudit(db: DbOrTx, e: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    userId: e.userId,
    entity: e.entity,
    entityId: e.entityId === null || e.entityId === undefined ? null : String(e.entityId),
    action: e.action,
    before: clean(e.before) as object | null,
    after: clean(e.after) as object | null,
    requestId: e.requestId ?? null,
  });
}
