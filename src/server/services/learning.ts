/**
 * Learning from behaviour: when staff send a reply, the pair (AI draft → what was really sent) is already
 * stored. The most similar past replies go into the next prompt as examples of tone and handling, never as
 * facts. Left out: anything with a price (only the Boss approves those), overstay/blacklist/arrest cases, and
 * orders for products under review or paused. Personal details are removed.
 */
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DB } from '../db/client';
import { customers, messages, orders, products } from '../db/schema';
import { mentionsPrice, redactPersonal, similarity } from '../ai/text';
import type { PromptExample } from '../ai/prompt';
import { sensitiveTopics } from '../domain/sensitive';

const clean = (t: string, name: string | null) => redactPersonal(t, [name]).trim().slice(0, 400);

export async function replyExamples(db: DB, userId: number, customerText: string, max = 4): Promise<PromptExample[]> {
  const asked = alias(messages, 'asked');
  const rows = await db
    .select({ id: messages.id, by: messages.createdBy, question: asked.text, draft: messages.aiDraft, sent: messages.sentText, name: customers.name })
    .from(messages)
    // the question and its reply are saved in one transaction, so they carry the same time
    .innerJoin(asked, and(eq(asked.createdAt, messages.createdAt), eq(asked.createdBy, messages.createdBy), eq(asked.direction, 'customer'), sql`${asked.customerId} is not distinct from ${messages.customerId}`))
    .leftJoin(customers, eq(customers.id, messages.customerId))
    .leftJoin(orders, eq(orders.id, messages.orderId))
    .leftJoin(products, eq(products.id, orders.productId))
    .where(and(eq(messages.direction, 'staff'), isNotNull(messages.aiDraft), isNotNull(messages.sentText), sql`${customers.erasedAt} is null`, sql`coalesce(${products.status}::text, 'active') = 'active'`))
    .orderBy(desc(messages.id))
    .limit(400);
  const scored = rows
    .filter((r) => r.question?.trim() && !mentionsPrice(r.sent!) && !mentionsPrice(r.draft!) && !sensitiveTopics(r.question, r.sent).length)
    .map((r) => {
      const edited = r.draft!.trim() !== r.sent!.trim();
      const alike = similarity(customerText, r.question!);
      return { ...r, edited, own: r.by === userId, alike, score: alike + (edited ? 0.1 : 0) + (r.by === userId ? 0.05 : 0) };
    });
  // similar questions first; then this person's latest edits, which show their style whatever the topic
  const similar = scored.filter((r) => r.alike >= 0.2).sort((a, b) => b.score - a.score).slice(0, max - 1);
  const recent = scored.filter((r) => r.own && r.edited && !similar.includes(r)).slice(0, max - similar.length);
  return [...similar, ...recent].map((r) => ({ question: clean(r.question!, r.name), draft: r.edited ? clean(r.draft!, r.name) : null, sent: clean(r.sent!, r.name) }));
}
