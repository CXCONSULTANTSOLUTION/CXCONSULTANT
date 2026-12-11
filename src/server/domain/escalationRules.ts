import { d, type MoneyInput } from './money';
import { profitRm, toRm, type OrderMoney, type RateContext } from './orderMath';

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
  | 'complaint';

export interface TriggerInput {
  order: OrderMoney;
  product: { status: 'active' | 'compliance_review' | 'not_offered'; approvedPrice: MoneyInput | null; currency: 'RM' | 'RMB' } | null;
  rate: RateContext;
  staffDiscountLimitRm: MoneyInput;
  /** kinds that already have an OPEN escalation for this order (never duplicated) */
  openKinds: ReadonlySet<EscalationKind>;
}

export interface TriggeredEscalation {
  kind: EscalationKind;
  reason: string;
  ask: string;
  amount?: string;
}

/** Automatic escalations raised when an order is saved (section 5 of the brief). */
export function orderSaveTriggers(input: TriggerInput): TriggeredEscalation[] {
  const { order, product, rate, openKinds } = input;
  const out: TriggeredEscalation[] = [];
  const add = (e: TriggeredEscalation) => {
    if (!openKinds.has(e.kind) && !out.some((x) => x.kind === e.kind)) out.push(e);
  };
  if (order.cancelled) return out;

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
      if (diff.greaterThan(0)) {
        const diffRm = toRm(diff, order.currency, rate);
        if (diffRm.greaterThan(d(input.staffDiscountLimitRm))) {
          add({
            kind: 'discount_limit',
            reason: `售价低于批准价 ${diff.toFixed(2)} ${order.currency}（约 RM ${diffRm.toFixed(2)}），超过员工折扣上限`,
            ask: '批准这个折扣？Approve this discount?',
            amount: d(order.sellPrice).toFixed(2),
          });
        }
      }
    }
  }

  if (d(profitRm(order, rate)).lessThan(0)) {
    add({ kind: 'negative_profit', reason: `利润为负 Negative profit: RM ${profitRm(order, rate)}`, ask: '按这个价格继续？Proceed at this price?' });
  }
  return out;
}

/** AI result → escalation (FR-29). */
export function aiTriggers(ai: { escalate: boolean; escalateReason?: string | null; tone: 'normal' | 'complaint' }, openKinds: ReadonlySet<EscalationKind>): TriggeredEscalation[] {
  const out: TriggeredEscalation[] = [];
  if (ai.tone === 'complaint' && !openKinds.has('complaint')) {
    out.push({ kind: 'complaint', reason: '客户投诉或语气不满 Customer complaint / angry tone', ask: '请老板处理 Please handle' });
  }
  if (ai.escalate && !openKinds.has('ai_flag')) {
    out.push({ kind: 'ai_flag', reason: ai.escalateReason?.trim() || 'AI 建议上报 AI suggests escalation', ask: '请确认回复口径 Please confirm the reply' });
  }
  return out;
}
