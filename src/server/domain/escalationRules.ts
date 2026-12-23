import { d, type MoneyInput } from './money';
import { orderProfit, type OrderMoney } from './orderMath';

export type EscalationKind =
  | 'manual'
  | 'compliance'
  | 'not_offered'
  | 'no_price'
  | 'below_price'
  | 'discount_limit'
  | 'negative_profit'
  | 'refund'
  | 'ai_flag'
  | 'complaint'
  | 'sensitive';

export interface TriggerInput {
  order: OrderMoney;
  product: { status: 'active' | 'compliance_review' | 'not_offered'; approvedPrice: MoneyInput | null; currency: 'RM' | 'RMB' } | null;
  /** staff discount limit in the order's own currency (settings has one for RM and one for RMB) */
  staffDiscountLimit: MoneyInput;
  /** kinds that already have an OPEN escalation for this order (never duplicated) */
  openKinds: ReadonlySet<EscalationKind>;
  /** overstay / blacklist / arrest topics found in the order's product name and notes */
  sensitive?: string[];
}

export interface TriggeredEscalation {
  kind: EscalationKind;
  reason: string;
  ask: string;
  amount?: string;
}

/** Automatic escalations raised when an order is saved (section 5 of the brief). */
export function orderSaveTriggers(input: TriggerInput): TriggeredEscalation[] {
  const { order, product, openKinds } = input;
  const out: TriggeredEscalation[] = [];
  const add = (e: TriggeredEscalation) => {
    if (!openKinds.has(e.kind) && !out.some((x) => x.kind === e.kind)) out.push(e);
  };
  if (order.cancelled) return out;

  if (input.sensitive?.length) add(sensitiveEscalation(input.sensitive));

  if (product) {
    if (product.status === 'compliance_review') {
      add({ kind: 'compliance', reason: '产品在合规复核中 Product is under compliance review', ask: '接这个案子吗？Accept the case?' });
    }
    if (product.status === 'not_offered') {
      add({ kind: 'not_offered', reason: '产品已暂停服务 Product is not offered', ask: '是否破例接单？Make an exception?' });
    }
    const hasApproved = product.approvedPrice !== null && product.approvedPrice !== undefined && product.approvedPrice !== '';
    if (!hasApproved) {
      add({ kind: 'no_price', reason: '产品没有批准价格 Product has no approved price', ask: `批准售价 ${d(order.sellPrice).toFixed(2)}？`, amount: d(order.sellPrice).toFixed(2) });
    } else {
      const diff = d(product.approvedPrice).minus(d(order.sellPrice));
      // a product priced in another currency is never compared by conversion
      if (product.currency === order.currency && diff.greaterThan(0)) {
        if (diff.greaterThan(d(input.staffDiscountLimit))) {
          add({
            kind: 'discount_limit',
            reason: `售价低于批准价 ${order.currency} ${diff.toFixed(2)}，超过员工折扣上限 ${order.currency} ${d(input.staffDiscountLimit).toFixed(2)}`,
            ask: '批准这个折扣？Approve this discount?',
            amount: d(order.sellPrice).toFixed(2),
          });
        }
      }
    }
  }

  const profit = orderProfit(order);
  if (d(profit).lessThan(0)) {
    add({ kind: 'negative_profit', reason: `利润为负 Negative profit: ${order.currency} ${profit}`, ask: '按这个价格继续？Proceed at this price?' });
  }
  return out;
}

export function sensitiveEscalation(topics: string[]): TriggeredEscalation {
  return { kind: 'sensitive', reason: `敏感个案 Sensitive case: ${topics.join('、')}`, ask: '请老板决定怎么处理 Please decide how to handle this' };
}

/** AI result → escalation (FR-29). */
export function aiTriggers(ai: { escalate: boolean; escalateReason?: string | null; tone: 'normal' | 'complaint'; sensitive?: string[] }, openKinds: ReadonlySet<EscalationKind>): TriggeredEscalation[] {
  const out: TriggeredEscalation[] = [];
  if (ai.tone === 'complaint' && !openKinds.has('complaint')) {
    out.push({ kind: 'complaint', reason: '客户投诉或语气不满 Customer complaint / angry tone', ask: '请老板处理 Please handle' });
  }
  if (ai.sensitive?.length) {
    if (!openKinds.has('sensitive')) out.push(sensitiveEscalation(ai.sensitive));
  } else if (ai.escalate && !openKinds.has('ai_flag')) {
    out.push({ kind: 'ai_flag', reason: ai.escalateReason?.trim() || 'AI 建议上报 AI suggests escalation', ask: '请确认回复口径 Please confirm the reply' });
  }
  return out;
}
