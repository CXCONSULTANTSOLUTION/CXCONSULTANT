import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listConversations } from '@/server/services/assistant';
import { getCustomer } from '@/server/services/catalog';
import { getOrder } from '@/server/services/orders';
import { todayKL } from '@/server/time';
import { AssistantChat } from '@/components/AssistantChat';

export const dynamic = 'force-dynamic';

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ customer?: string; order?: string }> }) {
  const user = await requirePageUser(['boss', 'staff']);
  const sp = await searchParams;
  const db = getDb();
  let startCustomer: { id: number; name: string } | null = null;
  let startOrder: number | null = null;
  try {
    if (sp.order) {
      const o = await getOrder(db, user, Number(sp.order));
      startOrder = o.id;
      startCustomer = { id: o.customerId, name: o.customerName };
    } else if (sp.customer) {
      const c = await getCustomer(db, user, Number(sp.customer));
      startCustomer = { id: c.id, name: c.name };
    }
  } catch {
    /* not theirs or missing: start without it */
  }
  const initial = await listConversations(db, user);
  return (
    <>
      <h1>AI 回复 AI replies <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>· AI 只写草稿，你自己复制到微信/WhatsApp 发送 The AI only drafts; you send it yourself</span></h1>
      <AssistantChat initial={initial} today={todayKL()} startCustomer={startCustomer} startOrder={startOrder} />
    </>
  );
}
