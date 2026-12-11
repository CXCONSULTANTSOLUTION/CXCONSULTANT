import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listAgents, listSuppliers } from '@/server/services/catalog';
import { listReminders, type ReminderItem } from '@/server/services/reminders';
import { todayKL } from '@/server/time';
import { money } from '@/components/fmt';
import { NewReminderForm, ReminderButtons } from '@/components/ReminderControls';

export const dynamic = 'force-dynamic';

const GROUPS: [ReminderItem['kind'][], string][] = [
  [['collection'], '收款 Payment collection'],
  [['follow_up'], '跟进 Follow-ups'],
  [['supplier_payment', 'agent_payout'], '要付的钱 Money to pay out'],
  [['pass_expiry'], '准证 30 天内到期 Passes expiring within 30 days'],
  [['custom'], '其他 Other'],
];

export default async function RemindersPage() {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const db = getDb();
  const items = await listReminders(db, user);
  const canMoney = user.role !== 'staff';
  const [suppliers, agents] = canMoney ? await Promise.all([listSuppliers(db), listAgents(db)]) : [[], []];
  const totals = (['RM', 'RMB'] as const).map((c) => [c, items.filter((i) => i.kind === 'collection' && i.currency === c).reduce((s, i) => s + Number(i.amount), 0)] as const);
  return (
    <>
      <h1>提醒 Reminders <span className="muted">· {items.filter((i) => i.overdue).length} 已过期 overdue</span></h1>
      <p>要收 To collect: {totals.map(([c, v]) => <b key={c} className="warn" style={{ marginRight: 12 }}>{money(c, v)}</b>)}</p>
      <div className="card"><NewReminderForm canMoney={canMoney} today={todayKL()} suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))} agents={agents.map((s) => ({ id: s.id, name: s.name }))} /></div>
      {GROUPS.map(([kinds, label]) => {
        const rows = items.filter((i) => kinds.includes(i.kind));
        if (!rows.length) return null;
        return (
          <div key={label}>
            <h2>{label} <span className="muted">· {rows.length}</span></h2>
            <div className="tablewrap"><table>
              <thead><tr><th>日期 Due</th><th>事项 What</th><th>订单 Order</th><th>跟进 Staff</th><th className="num">金额</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.key}>
                  <td className="nowrap">{r.noDate ? <span className="muted">未设日期 No date</span> : r.overdue ? <span className="badge red">{r.dueOn} 过期</span> : r.dueOn}</td>
                  <td>{r.title}{r.detail && <div className="muted">{r.detail}</div>}</td>
                  <td className="nowrap">{r.orderId ? <Link href={`/orders/${r.orderId}`}>{r.orderNo ?? '订单'}</Link> : ''}</td>
                  <td>{r.staffName ?? ''}</td>
                  <td className="num">{r.currency && r.amount ? money(r.currency, r.amount) : ''}</td>
                  <td>{r.reminderId ? <ReminderButtons id={r.reminderId} /> : r.orderId ? <Link href={`/orders/${r.orderId}`}>{r.kind === 'collection' ? '去收款 Record payment →' : '更新 Update →'}</Link> : ''}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
        );
      })}
      {items.length === 0 && <p className="muted">没有提醒 Nothing due.</p>}
    </>
  );
}
