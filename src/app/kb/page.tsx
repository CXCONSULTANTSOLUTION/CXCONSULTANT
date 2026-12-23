import Link from 'next/link';
import { requirePageUser } from '@/server/auth/page';
import { asc } from 'drizzle-orm';
import { kbSheets } from '@/server/db/schema';
import { getDb } from '@/server/db/client';
import { aiUsageThisMonth, listKnowledge } from '@/server/services/knowledge';
import { KbAdd, KbDecide } from '@/components/KbActions';

export const dynamic = 'force-dynamic';

export default async function KbPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; sheet?: string }> }) {
  const user = await requirePageUser(['boss', 'staff']);
  const sp = await searchParams;
  const isBoss = user.role === 'boss';
  const want = sp.status === 'approved' || sp.status === 'rejected' || sp.status === 'suggested' ? sp.status : isBoss ? 'suggested' : 'approved';
  const db = getDb();
  const sheets = await db.select().from(kbSheets).orderBy(asc(kbSheets.sheet));
  const sheet = sheets.find((s) => s.sheet === sp.sheet);
  const { items, counts, status } = await listKnowledge(db, user, { status: want, q: sp.q?.slice(0, 100) });
  const usage = isBoss ? await aiUsageThisMonth(db, user) : [];
  const tab = (s: string, label: string) => (
    <Link href={`/kb?status=${s}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ''}`} className={!sheet && status === s ? 'badge' : ''}>{label}{isBoss && counts[s] !== undefined ? ` (${counts[s]})` : ''}</Link>
  );
  return (
    <>
      <h1>知识库 Knowledge base</h1>
      <p className="muted">「✓ 成交过」= 用过这个答案的客户后来付清了，AI 会优先用。AI 只用这里「已批准」的问答回复客户。含价格、费用、折扣的只有老板能批准。The AI answers only from approved entries. Only the Boss can approve anything with a price.</p>
      <div className="card"><KbAdd /></div>
      <form className="inline">
        <input type="hidden" name="status" value={status} />
        <label>搜索 Search<input name="q" defaultValue={sp.q ?? ''} /></label>
        <button className="secondary">找 Find</button>
        <span>{isBoss ? tab('suggested', '待批 Waiting') : tab('suggested', '我建议的 My suggestions')} · {tab('approved', '已批准 Approved')}{isBoss && <> · {tab('rejected', '已拒绝/撤销 Rejected')}</>}{sheets.map((s) => <span key={s.sheet}> · <Link href={`/kb?sheet=${encodeURIComponent(s.sheet)}`} className={sheet === s ? 'badge' : ''}>{s.sheet.replace(/^\d+_/, '')}</Link></span>)}</span>
      </form>
      {sheet && (
        <>
          <p className="muted">来自知识库文件，只供参考，重新导入会更新。From the knowledge base file, for reference only; importing again updates it.{sheet.sheet.startsWith('06') && ' 历史信息，不代表现在的情况。Past notices, not the current position.'}</p>
          <div className="tablewrap"><table>
            <thead><tr>{sheet.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
            <tbody>{sheet.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table></div>
        </>
      )}
      {!sheet && <div className="tablewrap">
        <table>
          <thead><tr><th>问题 Question</th><th>答案 Answer</th><th className="num">次数 Seen</th><th>谁 Who</th>{isBoss && <th>操作 Action</th>}</tr></thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={5} className="muted">没有 Nothing here</td></tr>}
            {items.map((r) => (
              <tr key={r.id}>
                <td style={{ minWidth: 200 }}>{r.hasPrice && <span className="badge red" title="含价格 has a price">💰</span>} {r.proven && <span className="badge green" title="用这个答案的客户后来付清了 A customer who got this answer went on to pay">✓ 成交过 Proven</span>} {r.question}{r.code && <div className="muted">{r.code} {r.category ?? ''}</div>}</td>
                <td style={{ minWidth: 260, whiteSpace: 'pre-wrap' }}>{r.answer}</td>
                <td className="num">{r.timesSeen}</td>
                <td className="nowrap muted">
                  {r.createdByName ? `${r.createdByName} 提出` : '导入 Imported'}
                  {r.status === 'approved' && r.decidedByName && <div>{r.decidedByRole === 'staff' ? <span className="warn">员工直接加入 Added by staff: {r.decidedByName}</span> : `老板批准 ${r.decidedByName}`}</div>}
                  {r.replacesQaId && <div>替换 #{r.replacesQaId}</div>}
                </td>
                {isBoss && <td style={{ minWidth: 200 }}><KbDecide id={r.id} question={r.question} answer={r.answer} status={r.status} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {isBoss && !sheet && (
        <>
          <h2>本月 AI 用量 AI usage this month</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>人 Person</th><th className="num">次数 Calls</th><th className="num">输入 tokens in</th><th className="num">输出 tokens out</th></tr></thead>
            <tbody>
              {usage.length === 0 && <tr><td colSpan={4} className="muted">还没用 None yet</td></tr>}
              {usage.map((u) => <tr key={u.name}><td>{u.name}</td><td className="num">{u.calls}</td><td className="num">{u.input.toLocaleString()}</td><td className="num">{u.output.toLocaleString()}</td></tr>)}
            </tbody>
          </table></div>
        </>
      )}
    </>
  );
}
