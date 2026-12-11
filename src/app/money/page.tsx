import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listAgents, listSuppliers } from '@/server/services/catalog';
import { accountBalances, expenseCategories, listAccounts, moneyFlow, movements, owedByCurrency } from '@/server/services/money';
import { todayKL } from '@/server/time';
import { money, num } from '@/components/fmt';
import { AccountForm, PayoutForm } from '@/components/MoneyForms';

export const dynamic = 'force-dynamic';

export default async function MoneyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePageUser(['boss', 'finance']);
  const sp = await searchParams;
  const db = getDb();
  const groupBy = sp.groupBy === 'day' ? 'day' : 'month';
  const range = { from: sp.from || undefined, to: sp.to || undefined };
  const [flow, recent, balances, owed] = await Promise.all([
    moneyFlow(db, user, { ...range, groupBy }),
    movements(db, user, { ...range, limit: 100 }),
    accountBalances(db, user),
    owedByCurrency(db, user),
  ]);
  const isBoss = user.role === 'boss';
  const [accounts, suppliers, agents, categories] = isBoss
    ? await Promise.all([listAccounts(db), listSuppliers(db), listAgents(db), expenseCategories(db)])
    : [[], [], [], []];
  const qs = new URLSearchParams(Object.entries({ ...range }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <h1>资金流水 Money in and out</h1>
      <p className="muted">RM 和 RMB 分开计算，从不相加。RM and RMB are always shown separately and never added together.</p>
      <form className="inline">
        <label>从 From<input type="date" name="from" defaultValue={range.from} /></label>
        <label>到 To<input type="date" name="to" defaultValue={range.to} /></label>
        <label>按 By<select name="groupBy" defaultValue={groupBy}><option value="month">月 Month</option><option value="day">日 Day</option></select></label>
        <button className="secondary">查看 Show</button>
        <a className="btn secondary" href={`/api/money/movements?format=csv&limit=500${qs ? `&${qs}` : ''}`}>导出 CSV</a>
      </form>

      <div className="grid">
        {(['RM', 'RMB'] as const).map((c) => (
          <div className="card stat" key={c}>
            <div className="label">{c} 期间合计 Total for the period</div>
            <div className="value in">收入 In {money(c, flow.total[c].in)}</div>
            <div className="value out">支出 Out {money(c, flow.total[c].out)}</div>
            <div>净额 Net <b>{money(c, flow.total[c].net)}</b> · <span className="warn">客户还欠 Still owed {money(c, owed[c].owed)}</span> <span className="muted">(+ 旧表未记录 {money(c, owed[c].unconfirmed)})</span></div>
          </div>
        ))}
      </div>

      <h2>每{groupBy === 'day' ? '日' : '月'} By {groupBy}</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>期间 Period</th><th className="num">RM 收入 In</th><th className="num">RM 支出 Out</th><th className="num">RM 净额 Net</th><th className="num">RMB 收入 In</th><th className="num">RMB 支出 Out</th><th className="num">RMB 净额 Net</th></tr></thead>
          <tbody>
            {flow.rows.map((r) => (
              <tr key={r.period}>
                <td>{r.period}</td>
                <td className="num in">{num(r.RM.in)}</td><td className="num out">{num(r.RM.out)}</td><td className="num"><b>{num(r.RM.net)}</b></td>
                <td className="num in">{num(r.RMB.in)}</td><td className="num out">{num(r.RMB.out)}</td><td className="num"><b>{num(r.RMB.net)}</b></td>
              </tr>
            ))}
            {flow.rows.length === 0 && <tr><td colSpan={7} className="muted">没有记录 Nothing recorded</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="grid" style={{ marginTop: 16 }}>
        <div>
          <h2>钱从哪里来 Where money came in</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>账户 / 方式 Account or method</th><th className="num">RM</th><th className="num">RMB</th></tr></thead>
            <tbody>{flow.inBy.map((r) => <tr key={r.label}><td>{r.label}</td><td className="num">{num(r.RM)}</td><td className="num">{num(r.RMB)}</td></tr>)}</tbody>
          </table></div>
        </div>
        <div>
          <h2>钱去了哪里 Where money went out</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>类型 Type</th><th className="num">RM</th><th className="num">RMB</th></tr></thead>
            <tbody>
              {flow.outBy.map((r) => <tr key={r.label}><td>{r.label}</td><td className="num">{num(r.RM)}</td><td className="num">{num(r.RMB)}</td></tr>)}
              {flow.outBy.length === 0 && <tr><td colSpan={3} className="muted">还没有记录支出。Record supplier payments, agent shares and expenses below.</td></tr>}
            </tbody>
          </table></div>
        </div>
      </div>

      <h2>账户余额 Account balances</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>账户 Account</th><th>类型 Kind</th><th>持有人 Holder</th><th className="num">余额 Balance</th></tr></thead>
        <tbody>
          {balances.accounts.map((a) => <tr key={a.id}><td>{a.name}</td><td>{a.kind}</td><td>{a.holder ?? ''}</td><td className="num">{money(a.currency, a.balance)}</td></tr>)}
          {balances.notAssigned.map((u) => <tr key={u.currency}><td className="muted">未指定账户的收款 Payments with no account ({u.payments})</td><td /><td /><td className="num muted">{money(u.currency, u.amount)}</td></tr>)}
        </tbody>
      </table></div>
      {isBoss && <div className="card" style={{ marginTop: 12 }}><AccountForm /></div>}

      {isBoss && (
        <>
          <h2>记录支出 Record money out</h2>
          <div className="card">
            <PayoutForm
              today={todayKL()}
              accounts={accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency }))}
              suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
              agents={agents.map((s) => ({ id: s.id, name: s.name }))}
              categories={categories}
            />
          </div>
        </>
      )}

      <h2>最近 100 笔 Latest 100 movements</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>日期 Date</th><th>方向</th><th>类型 Type</th><th className="num">金额 Amount</th><th>账户 Account</th><th>对象 Party</th><th>订单 Order</th><th>单号 Record</th></tr></thead>
        <tbody>
          {recent.map((m) => (
            <tr key={m.recordNo}>
              <td>{m.date}</td>
              <td>{m.direction === 'in' ? <span className="badge green">收 In</span> : m.direction === 'out' ? <span className="badge red">支 Out</span> : <span className="badge grey">转 Transfer</span>}</td>
              <td>{m.type}</td>
              <td className={`num ${m.direction}`}>{money(m.currency, m.amount)}</td>
              <td>{m.account ?? ''}</td><td>{m.party ?? ''}</td>
              <td>{m.orderNo ? <Link href={`/orders?q=${encodeURIComponent(m.orderNo)}`}>{m.orderNo}</Link> : ''}</td>
              <td className="muted">{m.recordNo}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}
