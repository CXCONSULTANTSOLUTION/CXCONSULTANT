import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { HttpError } from '@/server/http';
import { agentStatement } from '@/server/services/agentPortal';
import { money } from '@/components/fmt';
import { AgentStatementActions } from '@/components/AgentActions';

export const dynamic = 'force-dynamic';

export default async function AgentStatementPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const user = await requirePageUser(['agent']);
  const { period } = await searchParams;
  if (!period || !/^\d{4}-\d{2}$/.test(period)) notFound();
  const s = await agentStatement(getDb(), user, period).catch((e) => { if (e instanceof HttpError) notFound(); throw e; });
  const open = s.totals.some((t) => t.status === 'open');
  const status = s.totals.every((t) => t.status === 'paid' || t.status === 'settled_outside') ? '已付 Paid' : s.agreedAt ? `已确认 Agreed ${s.agreedAt.slice(0, 10)}` : '待确认 To check';
  return (
    <>
      <p className="noprint"><Link href="/agent">← 返回 Back</Link></p>
      <div className="receipt" style={{ maxWidth: 900 }}>
        <h1>代理分成对账单 Agent statement</h1>
        <div className="row"><span>代理 Agent</span><b>{s.agent.name}</b></div>
        <div className="row"><span>月份 Month</span><b>{s.period}</b></div>
        <div className="row"><span>状态 Status</span><b>{status}</b></div>
        {s.totals.map((t) => (
          <div key={t.currency} style={{ marginTop: 10 }}>
            <div className="row"><span>{t.currency} 分成合计 Your share</span><b>{money(t.currency, t.owed)}</b></div>
            <div className="row"><span>{t.currency} 已付 Paid</span><b>{money(t.currency, t.paid)}</b></div>
            <div className="row"><span>{t.currency} 还欠你 Outstanding</span><b className="big">{t.status === 'settled_outside' ? '—' : money(t.currency, t.outstanding)}</b></div>
          </div>
        ))}
        <h2>订单 Orders ({s.orders.length})</h2>
        <table>
          <thead><tr><th>订单</th><th>日期</th><th>客户</th><th>产品</th><th className="num">分成 Share</th></tr></thead>
          <tbody>{s.orders.map((o) => <tr key={o.id}><td className="nowrap">{o.orderNo}</td><td className="nowrap">{o.orderDate}</td><td>{o.customer}</td><td>{o.product ?? ''}</td><td className="num">{money(o.currency, o.share)}</td></tr>)}</tbody>
        </table>
        {s.payouts.length > 0 && (
          <>
            <h2>CX 已付给你 Paid to you</h2>
            <table>
              <thead><tr><th>日期</th><th>参考号 Reference</th><th className="num">金额</th></tr></thead>
              <tbody>{s.payouts.map((p, i) => <tr key={i}><td>{p.paidOn}</td><td>{p.reference ?? ''}</td><td className="num">{money(p.currency, p.amount)}</td></tr>)}</tbody>
            </table>
          </>
        )}
        <div style={{ marginTop: 16 }}><AgentStatementActions period={s.period} canAgree={open && !s.agreedAt} /></div>
      </div>
    </>
  );
}
