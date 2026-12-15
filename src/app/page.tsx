import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, eq, lte, sql } from 'drizzle-orm';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { orders } from '@/server/db/schema';
import { moneyFlow, owedByCurrency } from '@/server/services/money';
import { reviewCounts } from '@/server/services/reports';
import { listReminders } from '@/server/services/reminders';
import { listEscalations } from '@/server/services/escalations';
import { todayKL } from '@/server/time';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const user = await requirePageUser();
  if (user.role === 'agent') redirect('/agent');
  const db = getDb();
  const today = todayKL();
  const month = today.slice(0, 7);
  const seesMoney = user.role === 'boss' || user.role === 'finance';
  const owed = await owedByCurrency(db, user);
  const mine = user.role === 'staff' ? eq(orders.staffUserId, user.id) : undefined;
  const [due] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(mine, sql`not ${orders.cancelled}`, lte(orders.followUpDate, today)));
  const flow = seesMoney ? await moneyFlow(db, user, { from: `${month}-01`, groupBy: 'month' }) : null;
  const review = seesMoney ? await reviewCounts(db, user) : [];
  const rem = await listReminders(db, user);
  const coll = rem.filter((r) => r.kind === 'collection');
  const esc = user.role === 'boss' || user.role === 'staff' ? await listEscalations(db, user, { status: 'open' }) : [];

  return (
    <>
      <h1>{user.role === 'staff' ? `我的工作 My work · ${user.staffName ?? user.name}` : '首页 Dashboard'} <span className="muted">· {today}</span></h1>
      {flow && (
        <>
          <h2>本月资金 Money this month ({month})</h2>
          <div className="grid">
            {(['RM', 'RMB'] as const).map((c) => (
              <div className="card stat" key={c}>
                <div className="label">{c} 收入 In / 支出 Out / 净额 Net</div>
                <div className="value in">+ {money(c, flow.total[c].in)}</div>
                <div className="value out">− {money(c, flow.total[c].out)}</div>
                <div className="label">净额 Net: <b>{money(c, flow.total[c].net)}</b></div>
              </div>
            ))}
          </div>
          <p><Link href="/money">查看资金流水 See all money in and out →</Link></p>
        </>
      )}
      <h2>{user.role === 'staff' ? '我的客户还欠 My customers still owe' : '客户还欠 Customers still owe'}</h2>
      <div className="grid">
        {(['RM', 'RMB'] as const).map((c) => (
          <Link href={`/owed?cur=${c}`} className="card stat" key={c} style={{ color: 'inherit' }}>
            <div className="label">{c} · {owed[c].orders} 单 orders · 点击看是谁欠 Click to see who owes</div>
            <div className="value warn">{money(c, owed[c].owed)}</div>
            {Number(owed[c].unconfirmed) > 0 && <div className="label">另有旧表未记录 Plus old sheet orders not recorded: {money(c, owed[c].unconfirmed)} ({owed[c].unconfirmedOrders})</div>}
          </Link>
        ))}
        {seesMoney && (() => {
          const neg = review.find((r) => r.key === 'negative_profit');
          return (
            <Link href="/orders?negativeProfit=1" className="card stat" style={{ color: 'inherit' }}>
              <div className="label">亏本订单 Orders losing money · 点击看原因 Click to see why</div>
              <div className="value out">{neg?.total ?? 0}</div>
              <div className="label">RM {neg?.byCurrency.RM ?? 0} · RMB {neg?.byCurrency.RMB ?? 0}</div>
            </Link>
          );
        })()}
        <Link href="/reminders" className="card stat" style={{ color: 'inherit' }}>
          <div className="label">提醒 Reminders · 收款 collections / 跟进 follow-ups</div>
          <div className="value">{coll.length} / {due?.n ?? 0}</div>
          <div className="label"><span className="out">{rem.filter((r) => r.overdue).length} 已过期 overdue</span> · {rem.filter((r) => r.kind === 'pass_expiry').length} 准证快到期 passes expiring</div>
        </Link>
        {(user.role === 'boss' || user.role === 'staff') && (
          <Link href="/escalations" className="card stat" style={{ color: 'inherit' }}>
            <div className="label">{user.role === 'boss' ? '待你决定 Waiting for your decision' : '等老板决定 Waiting for the Boss'}</div>
            <div className={`value ${esc.some((e) => e.overdue) ? 'out' : ''}`}>{esc.length}</div>
            <div className="label">{esc.filter((e) => e.overdue).length} 超时 overdue</div>
          </Link>
        )}
      </div>
      <p><Link href="/orders?paid=unpaid">未付清订单 Unpaid orders →</Link></p>
      {seesMoney && (
        <>
          <h2>导入后要核对 To review after import</h2>
          <div className="tablewrap">
            <table>
              <thead><tr><th>清单 List</th><th className="num">RM</th><th className="num">RMB</th><th className="num">合计 Orders</th></tr></thead>
              <tbody>
                {review.map((r) => (
                  <tr key={r.key}>
                    <td><Link href={r.key === 'negative_profit' ? '/orders?negativeProfit=1' : `/review/${r.key}`}>{r.label}</Link></td>
                    <td className="num">{r.byCurrency.RM ?? 0}</td>
                    <td className="num">{r.byCurrency.RMB ?? 0}</td>
                    <td className="num">{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
