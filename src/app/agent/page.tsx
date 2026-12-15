import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { HttpError } from '@/server/http';
import { agentQuestions, agentSummary } from '@/server/services/agentPortal';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, [string, string]> = {
  open: ['待确认 To check', ''],
  agreed: ['已确认 Agreed', 'green'],
  paid: ['已付 Paid', 'green'],
  settled_outside: ['已结清 Settled', 'grey'],
};

export default async function AgentHome() {
  const user = await requirePageUser(['agent']);
  const db = getDb();
  let data;
  try {
    data = await agentSummary(db, user);
  } catch (e) {
    if (e instanceof HttpError) return <div className="card error">{e.message}</div>;
    throw e;
  }
  const questions = await agentQuestions(db, user);
  return (
    <>
      <h1>代理 {data.agent.name} · 我的分成 My share</h1>
      <div className="grid">
        {(['RM', 'RMB'] as const).map((c) => (
          <div className="card stat" key={c}>
            <div className="label">CX 还要付给你 Still to be paid to you · {c}</div>
            <div className="value warn">{money(c, data.outstanding[c])}</div>
          </div>
        ))}
        <Link href="/agent/orders" className="card stat" style={{ color: 'inherit' }}>
          <div className="label">我介绍的客户 My referred orders</div>
          <div className="value">→</div>
          <div className="label">看进度 See their progress</div>
        </Link>
      </div>
      <h2>每月对账单 Monthly statements</h2>
      <p className="muted">RM 和 RMB 分开算，不换算。按月份打开对账单，没问题就按「确认无误」。RM and RMB are never converted.</p>
      <div className="tablewrap"><table>
        <thead><tr><th>月份 Month</th><th>币种</th><th className="num">单数 Orders</th><th className="num">分成 Your share</th><th className="num">已付 Paid</th><th className="num">还欠你 Outstanding</th><th>状态 Status</th><th /></tr></thead>
        <tbody>
          {data.lines.length === 0 && <tr><td colSpan={8} className="muted">还没有 None yet</td></tr>}
          {data.lines.map((l) => {
            const [label, cls] = STATUS[l.status] ?? ['', ''];
            return (
              <tr key={`${l.period}-${l.currency}`}>
                <td>{l.period}</td><td>{l.currency}</td><td className="num">{l.orders}</td>
                <td className="num">{money(l.currency, l.owed)}</td><td className="num">{money(l.currency, l.paid)}</td>
                <td className="num"><b>{l.status === 'settled_outside' ? '—' : money(l.currency, l.outstanding)}</b></td>
                <td><span className={`badge ${cls}`}>{label}</span></td>
                <td><Link href={`/agent/statement?period=${l.period}`}>对账单 Statement →</Link></td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
      {questions.length > 0 && (
        <>
          <h2>我的问题 My questions</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>#</th><th>问题 Question</th><th>老板回复 Boss&apos;s answer</th></tr></thead>
            <tbody>{questions.map((q) => (
              <tr key={q.id}><td>{q.id}</td><td>{q.reason}<div className="muted">{q.note}</div></td><td>{q.status === 'open' ? <span className="badge">等回复 Waiting</span> : (q.decisionText ?? '已处理 Done')}</td></tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </>
  );
}
