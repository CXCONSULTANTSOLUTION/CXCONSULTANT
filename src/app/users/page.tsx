import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listUsers } from '@/server/services/users';
import { listAgents } from '@/server/services/catalog';
import { UserAdmin } from '@/components/UserAdmin';

export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const me = await requirePageUser(['boss']);
  const users = await listUsers(getDb());
  const agents = await listAgents(getDb());
  return (
    <>
      <h1>账号 Users</h1>
      <UserAdmin meId={me.id} agents={agents.map((a) => ({ id: a.id, name: a.name }))} users={users.map((u) => ({ ...u, lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' }) : null }))} />
    </>
  );
}
