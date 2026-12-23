import { eq } from 'drizzle-orm';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { listAgents, listProducts } from '@/server/services/catalog';
import { listAccounts } from '@/server/services/money';
import { todayKL } from '@/server/time';
import { NewOrderForm } from '@/components/NewOrderForm';

export const dynamic = 'force-dynamic';

export default async function NewOrderPage() {
  const user = await requirePageUser(['boss', 'staff']);
  const db = getDb();
  const isBoss = user.role === 'boss';
  const [products, agents, accounts, staff] = await Promise.all([
    listProducts(db, user),
    listAgents(db),
    listAccounts(db),
    isBoss ? db.select({ id: users.id, name: users.staffName }).from(users).where(eq(users.active, true)) : Promise.resolve([]),
  ]);
  return (
    <>
      <h1>新订单 New order</h1>
      <NewOrderForm
        isBoss={isBoss}
        today={todayKL()}
        products={products.filter((p) => p.status !== 'not_offered').map((p) => ({ id: p.id, name: p.status === 'compliance_review' ? `⚠️ ${p.name}（合规复核，要问老板）` : p.name, currency: p.currency, price: p.status === 'compliance_review' ? null : (p.approvedPrice ?? p.referencePrice), ...('referenceCost' in p ? { cost: p.referenceCost as string | null } : {}) }))}
        agents={agents.map((a) => ({ id: a.id, name: a.name }))}
        staff={staff.filter((s) => s.name).map((s) => ({ id: s.id, name: s.name! }))}
        accounts={accounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, currency: a.currency }))}
      />
    </>
  );
}
