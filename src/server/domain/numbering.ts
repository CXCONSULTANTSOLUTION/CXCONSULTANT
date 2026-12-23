/** CXO-YYMM-nnnn: YYMM from the order date (Kuala Lumpur), nnnn from the order_no_seq sequence. */
export function formatOrderNo(orderDate: string, seq: number): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(orderDate);
  if (!m) throw new Error(`orderDate must be YYYY-MM-DD, got ${orderDate}`);
  if (!Number.isInteger(seq) || seq < 1) throw new Error('sequence must be a positive integer');
  const yy = m[1]!.slice(2);
  return `CXO-${yy}${m[2]}-${String(seq).padStart(4, '0')}`;
}

/** CXR-nnnnn from the gap-free receipt counter. */
export function formatReceiptNo(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error('receipt number must be a positive integer');
  return `CXR-${String(n).padStart(5, '0')}`;
}

/** Receipt numbers given to payments created by the importer: IMP-<order_no>-D / -B. */
export function importReceiptNo(orderNo: string, kind: 'deposit' | 'balance'): string {
  return `IMP-${orderNo}-${kind === 'deposit' ? 'D' : 'B'}`;
}

/** Balance of an old completed order the Boss confirmed as paid: IMP-<order_no>-C (then -C2… after a reversal). */
export function oldPaidReceiptNo(orderNo: string, taken: string[]): string {
  let n = 1;
  const no = () => `IMP-${orderNo}-C${n === 1 ? '' : n}`;
  while (taken.includes(no())) n++;
  return no();
}
export const isOldPaidReceipt = (receiptNo: string) => /^IMP-.+-C\d*$/.test(receiptNo);

export const ORDER_NO_RE = /^CXO-\d{4}-\d{4,}$/;
export const RECEIPT_NO_RE = /^CXR-\d{5,}$/;
