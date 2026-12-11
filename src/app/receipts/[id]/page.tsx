import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { HttpError } from '@/server/http';
import { getReceipt } from '@/server/services/payments';
import { money } from '@/components/fmt';
import { PrintButton } from '@/components/PrintButton';

export const dynamic = 'force-dynamic';

const KIND: Record<string, string> = { deposit: '押金 Deposit', balance: '尾款 Balance', refund: '退款 Refund', reversal: '冲销 Reversal' };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const r = await getReceipt(getDb(), user, id).catch((e) => { if (e instanceof HttpError && e.status === 404) notFound(); throw e; });
  const title = r.kind === 'refund' ? '退款单 Refund note' : r.kind === 'reversal' ? '冲销单 Reversal note' : '收据 Receipt';
  return (
    <>
      <p className="noprint"><Link href={`/orders/${r.orderId}`}>← 订单 {r.orderNo}</Link> · <PrintButton /></p>
      <div className="receipt">
        <h1>{r.header}</h1>
        <p className="muted">{title}</p>
        {r.reversed && <p className="error">此收据已冲销 This receipt has been reversed.</p>}
        <div className="row"><span>编号 No.</span><b>{r.receiptNo}</b></div>
        <div className="row"><span>日期 Date</span><span>{r.paidOn}</span></div>
        <div className="row"><span>客户 Customer</span><span>{r.customerName}{r.passportLast4 ? ` (…${r.passportLast4})` : ''}</span></div>
        <div className="row"><span>订单 Order</span><span>{r.orderNo}</span></div>
        <div className="row"><span>项目 Service</span><span>{r.productName ?? '—'}</span></div>
        <div className="row"><span>类型 For</span><span>{KIND[r.kind] ?? r.kind}</span></div>
        {(r.method || r.account) && <div className="row"><span>方式 Paid by</span><span>{[r.account, r.method, r.reference].filter(Boolean).join(' · ')}</span></div>}
        <div className="row"><span>金额 Amount</span><span className="big">{money(r.currency, r.amount)}</span></div>
        <div className="row"><span>订单总额 Order total</span><span>{money(r.currency, r.total)}</span></div>
        <div className="row"><span>累计已付 Paid to date</span><span>{money(r.currency, r.receivedToDate)}</span></div>
        <div className="row"><span>尚欠 Balance</span><b>{Number(r.balanceAfter) <= 0 ? '已付清 PAID IN FULL' : money(r.currency, r.balanceAfter)}</b></div>
        {r.issuedBy && <p className="muted" style={{ marginTop: 16 }}>经办 Issued by: {r.issuedBy}</p>}
      </div>
    </>
  );
}
