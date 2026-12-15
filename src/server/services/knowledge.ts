/**
 * 知识库 Knowledge base (approved Q&A used by every staff member's AI assistant).
 * Decision 14: the AI asks "save to knowledge base?" after a reply instead of a save button.
 * Decision 15: an entry that mentions a price, fee or discount only goes live when the Boss
 * approves it. Other facts confirmed by staff go live at once; the Boss can undo them.
 */
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { DB, DbOrTx } from '../db/client';
import { aiUsage, messages, qa, users } from '../db/schema';
import type { SessionUser } from '../auth/session';
import { addedContent, mentionsPrice, redactPersonal, topSimilar } from '../ai/text';
import { forbidden, HttpError, notFound } from '../http';
import { writeAudit } from './audit';

export interface KbProposal {
  question: string;
  answer: string;
  hasPrice: boolean;
  /** true when the Boss must approve before it is used (staff + price) */
  needsBoss: boolean;
  /** an approved entry that says something about the same question */
  conflict: { id: number; question: string; answer: string } | null;
}

export async function approvedQa(db: DbOrTx) {
  return db.select({ id: qa.id, question: qa.question, answer: qa.answer, proven: qa.proven }).from(qa).where(eq(qa.status, 'approved'));
}

/**
 * After a reply is sent: should the AI ask to save it? Only when staff changed the AI's draft
 * in substance (they added something the AI did not know). Not for tone or typo edits, and
 * never with personal data.
 */
export async function proposeFromChat(
  db: DbOrTx,
  user: SessionUser,
  i: { customerText: string; aiDraft: string | null; sentText: string; customerName?: string | null },
): Promise<KbProposal | null> {
  if (!i.customerText.trim() || !i.sentText.trim()) return null;
  // a reply written without the AI, or a draft that gained a fact (not just tone or typos)
  const added = i.aiDraft ? addedContent(i.aiDraft, i.sentText) : null;
  if (added && added.tokens < 3 && !added.newNumber) return null;
  const question = redactPersonal(i.customerText.trim(), [i.customerName]).slice(0, 1000);
  const answer = redactPersonal(i.sentText.trim(), [i.customerName]).slice(0, 2000);
  if (answer.length < 6) return null;
  const hasPrice = mentionsPrice(question) || mentionsPrice(answer);
  const [best] = topSimilar(question, await approvedQa(db), (q) => q.question, 1);
  // an approved answer to the same question already says all of this: nothing new to save
  if (best && best.score >= 0.85) {
    const extra = addedContent(best.item.answer, answer);
    if (extra.tokens < 3 && !extra.newNumber) return null;
  }
  return { question, answer, hasPrice, needsBoss: hasPrice && user.role !== 'boss', conflict: best && best.score >= 0.6 ? best.item : null };
}

export const saveKbSchema = z.object({
  question: z.string().trim().min(2).max(1000),
  answer: z.string().trim().min(2).max(2000),
  replacesQaId: z.number().int().positive().nullable().optional(),
  productId: z.number().int().positive().nullable().optional(),
  messageId: z.number().int().positive().nullable().optional(),
});

/** "Save" on the AI's card. Returns whether it is live now or waiting for the Boss. */
export async function saveKnowledge(db: DB, user: SessionUser, input: z.input<typeof saveKbSchema>, requestId?: string) {
  if (user.role !== 'boss' && user.role !== 'staff') throw forbidden();
  const data = saveKbSchema.parse(input);
  const question = redactPersonal(data.question);
  const answer = redactPersonal(data.answer);
  const hasPrice = mentionsPrice(question) || mentionsPrice(answer);
  const live = user.role === 'boss' || !hasPrice;
  // the message link is only kept for the person's own message (it drives the "proven" mark)
  let messageId = data.messageId ?? null;
  if (messageId) {
    const [m] = await db.select({ by: messages.createdBy }).from(messages).where(eq(messages.id, messageId)).limit(1);
    if (!m || (user.role !== 'boss' && m.by !== user.id)) messageId = null;
  }
  return db.transaction(async (tx) => {
    if (data.replacesQaId) {
      const [old] = await tx.select({ id: qa.id }).from(qa).where(and(eq(qa.id, data.replacesQaId), eq(qa.status, 'approved'))).limit(1);
      if (!old) throw new HttpError(400, '要替换的条目不存在 The entry to replace was not found');
    }
    // the same question already waiting: count it instead of adding a duplicate
    const waiting = await tx.select().from(qa).where(eq(qa.status, 'suggested'));
    const [same] = topSimilar(question, waiting, (q) => q.question, 1).filter((x) => x.score >= 0.85);
    let row;
    if (same) {
      [row] = await tx
        .update(qa)
        .set({
          answer,
          hasPrice: hasPrice || same.item.hasPrice,
          timesSeen: same.item.timesSeen + 1,
          replacesQaId: data.replacesQaId ?? same.item.replacesQaId,
          ...(user.role === 'boss' || !(hasPrice || same.item.hasPrice) ? { status: 'approved' as const, decidedBy: user.id, decidedAt: new Date() } : {}),
        })
        .where(eq(qa.id, same.item.id))
        .returning();
    } else {
      [row] = await tx
        .insert(qa)
        .values({
          question,
          answer,
          hasPrice,
          productId: data.productId ?? null,
          replacesQaId: data.replacesQaId ?? null,
          createdFromMessageId: messageId,
          createdBy: user.id,
          status: live ? 'approved' : 'suggested',
          decidedBy: live ? user.id : null,
          decidedAt: live ? new Date() : null,
        })
        .returning();
    }
    if (row!.status === 'approved') await retireReplaced(tx, row!.replacesQaId, user.id, requestId);
    await writeAudit(tx, { userId: user.id, entity: 'qa', entityId: row!.id, action: row!.status === 'approved' ? 'save_live' : 'suggest', after: row, requestId });
    return { id: row!.id, status: row!.status, needsBoss: row!.status !== 'approved' };
  });
}

async function retireReplaced(tx: DbOrTx, replacesQaId: number | null, byUserId: number, requestId?: string) {
  if (!replacesQaId) return;
  const [old] = await tx.update(qa).set({ status: 'rejected', decidedBy: byUserId, decidedAt: new Date() }).where(and(eq(qa.id, replacesQaId), eq(qa.status, 'approved'))).returning();
  if (old) await writeAudit(tx, { userId: byUserId, entity: 'qa', entityId: old.id, action: 'replaced', after: { replacedBy: true }, requestId });
}

export const decideQaSchema = z.object({
  action: z.enum(['approve', 'reject']),
  question: z.string().trim().min(2).max(1000).optional(),
  answer: z.string().trim().min(2).max(2000).optional(),
});

/** Boss: approve (optionally edited), reject, or undo an entry staff made live. */
export async function decideQa(db: DB, user: SessionUser, id: number, input: z.input<typeof decideQaSchema>, requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  const data = decideQaSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(qa).where(eq(qa.id, id)).for('update').limit(1);
    if (!before) throw notFound();
    const question = data.question ? redactPersonal(data.question) : before.question;
    const answer = data.answer ? redactPersonal(data.answer) : before.answer;
    const [after] = await tx
      .update(qa)
      .set({
        question,
        answer,
        hasPrice: mentionsPrice(question) || mentionsPrice(answer),
        status: data.action === 'approve' ? 'approved' : 'rejected',
        decidedBy: user.id,
        decidedAt: new Date(),
      })
      .where(eq(qa.id, id))
      .returning();
    if (data.action === 'approve') await retireReplaced(tx, after!.replacesQaId, user.id, requestId);
    // undoing a live entry brings back the one it had replaced
    if (data.action === 'reject' && before.status === 'approved' && before.replacesQaId) {
      const [restored] = await tx.update(qa).set({ status: 'approved', decidedBy: user.id, decidedAt: new Date() }).where(and(eq(qa.id, before.replacesQaId), eq(qa.status, 'rejected'))).returning({ id: qa.id });
      if (restored) await writeAudit(tx, { userId: user.id, entity: 'qa', entityId: restored.id, action: 'restored', requestId });
    }
    await writeAudit(tx, { userId: user.id, entity: 'qa', entityId: id, action: data.action, before, after, requestId });
    return after!;
  });
}

const creator = alias(users, 'creator');
const decider = alias(users, 'decider');

export async function listKnowledge(db: DB, user: SessionUser, opts: { status?: 'suggested' | 'approved' | 'rejected'; q?: string; page?: number }) {
  if (user.role !== 'boss' && user.role !== 'staff') throw forbidden();
  // staff read the approved knowledge base and their own suggestions
  const status = user.role === 'boss' ? (opts.status ?? 'suggested') : opts.status === 'suggested' ? 'suggested' : 'approved';
  const conds: (SQL | undefined)[] = [eq(qa.status, status)];
  if (user.role === 'staff' && status === 'suggested') conds.push(eq(qa.createdBy, user.id));
  if (opts.q) {
    const like = `%${opts.q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    conds.push(or(ilike(qa.question, like), ilike(qa.answer, like)));
  }
  const page = Math.max(1, opts.page ?? 1);
  const rows = await db
    .select({
      id: qa.id,
      code: qa.code,
      category: qa.category,
      question: qa.question,
      answer: qa.answer,
      status: qa.status,
      timesSeen: qa.timesSeen,
      hasPrice: qa.hasPrice,
      proven: qa.proven,
      replacesQaId: qa.replacesQaId,
      createdAt: qa.createdAt,
      decidedAt: qa.decidedAt,
      createdByName: creator.name,
      createdByRole: creator.role,
      decidedByName: decider.name,
      decidedByRole: decider.role,
    })
    .from(qa)
    .leftJoin(creator, eq(creator.id, qa.createdBy))
    .leftJoin(decider, eq(decider.id, qa.decidedBy))
    .where(and(...conds))
    .orderBy(status === 'suggested' ? desc(qa.timesSeen) : desc(qa.decidedAt), desc(qa.id))
    .limit(100)
    .offset((page - 1) * 100);
  const counts = (await db.select({ status: qa.status, n: sql<number>`count(*)::int` }).from(qa).groupBy(qa.status)) as { status: string; n: number }[];
  return { items: rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>, status };
}

/** Boss: AI usage this month per person (NFR-11). */
export async function aiUsageThisMonth(db: DB, user: SessionUser) {
  if (user.role !== 'boss') throw forbidden();
  return (await db
    .select({ name: users.name, calls: sql<number>`count(*)::int`, input: sql<number>`coalesce(sum(${aiUsage.inputTokens}),0)::int`, output: sql<number>`coalesce(sum(${aiUsage.outputTokens}),0)::int` })
    .from(aiUsage)
    .innerJoin(users, eq(users.id, aiUsage.userId))
    .where(sql`date_trunc('month', ${aiUsage.at} at time zone 'Asia/Kuala_Lumpur') = date_trunc('month', now() at time zone 'Asia/Kuala_Lumpur')`)
    .groupBy(users.name)
    .orderBy(desc(sql`count(*)`))) as { name: string; calls: number; input: number; output: number }[];
}

/**
 * Decision 14: after the Boss answers an escalation in words, the AI asks whether to keep that
 * answer. The question is the customer's message stored on the escalation (or its reason).
 */
export async function proposeBossAnswer(
  db: DbOrTx,
  e: { kind: string; note: string | null; reason: string; decisionText: string | null; status: string },
): Promise<KbProposal | null> {
  if (!e.decisionText?.trim() || e.status === 'rejected') return null;
  if (!['ai_flag', 'complaint', 'manual', 'no_price', 'discount_limit'].includes(e.kind)) return null;
  const raw = e.note?.startsWith('客户：') ? e.note.slice(3).replace(/（[^）]*）\s*$/, '') : e.note || e.reason;
  const question = redactPersonal(raw.trim()).slice(0, 1000);
  const answer = redactPersonal(e.decisionText.trim()).slice(0, 2000);
  if (question.length < 2 || answer.length < 2) return null;
  const [best] = topSimilar(question, await approvedQa(db), (q) => q.question, 1);
  return {
    question,
    answer,
    hasPrice: mentionsPrice(question) || mentionsPrice(answer),
    needsBoss: false,
    conflict: best && best.score >= 0.6 ? best.item : null,
  };
}

/**
 * FR-35: when an order is paid in full, the approved answers used in replies to that customer
 * (and the answers saved from those replies) are marked "proven" (成交过).
 */
export async function markProvenForOrder(tx: DbOrTx, orderId: number): Promise<number> {
  const r = (await tx.execute(sql`
    update qa set proven = true
    where not proven and (
      id in (select unnest(m.qa_ids) from messages m join orders o on o.id = ${orderId}
             where m.direction = 'staff' and (m.order_id = o.id or (m.order_id is null and m.customer_id = o.customer_id)))
      or created_from_message_id in (select m.id from messages m join orders o on o.id = ${orderId}
             where m.order_id = o.id or (m.order_id is null and m.customer_id = o.customer_id)))
    returning id`)) as unknown as { id: number }[];
  return r.length;
}
