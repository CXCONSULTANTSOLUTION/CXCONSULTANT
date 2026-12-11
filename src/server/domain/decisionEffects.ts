import { d, type MoneyInput } from './money';
import type { EscalationKind } from './escalationRules';

export type Decision = 'approved' | 'rejected' | 'approved_with_change' | 'call_me';

export type Effect =
  | { type: 'set_product_approved_price'; value: string }
  | { type: 'set_order_sell_price'; value: string }
  | { type: 'create_refund'; amount: string }
  | { type: 'cancel_order' };

export interface DecisionInput {
  kind: EscalationKind;
  decision: Decision;
  /** value entered with "approve with change" */
  decidedValue?: MoneyInput;
  /** the order's current sell price */
  orderSellPrice?: MoneyInput;
  /** amount requested on the escalation (refunds) */
  amount?: MoneyInput;
}

const money = (v: MoneyInput) => d(v).toFixed(2);

/** What a Boss decision changes automatically (section 5). Pure: the service applies these in one transaction. */
export function decisionEffects(i: DecisionInput): Effect[] {
  const changed = i.decision === 'approved_with_change';
  if (changed && (i.decidedValue === null || i.decidedValue === undefined || i.decidedValue === '')) {
    throw new Error('approved_with_change needs a value');
  }
  if (changed && d(i.decidedValue).lessThan(0)) throw new Error('value must not be negative');

  switch (i.kind) {
    case 'no_price':
      if (i.decision === 'approved') return [{ type: 'set_product_approved_price', value: money(i.orderSellPrice) }];
      if (changed)
        return [
          { type: 'set_product_approved_price', value: money(i.decidedValue) },
          { type: 'set_order_sell_price', value: money(i.decidedValue) },
        ];
      return [];
    case 'discount_limit':
    case 'negative_profit':
    case 'below_price':
      if (changed) return [{ type: 'set_order_sell_price', value: money(i.decidedValue) }];
      return [];
    case 'refund': {
      if (i.decision === 'approved') {
        if (!d(i.amount).greaterThan(0)) throw new Error('refund amount must be > 0');
        return [{ type: 'create_refund', amount: money(i.amount) }];
      }
      if (changed) {
        if (!d(i.decidedValue).greaterThan(0)) throw new Error('refund amount must be > 0');
        return [{ type: 'create_refund', amount: money(i.decidedValue) }];
      }
      return [];
    }
    case 'compliance':
    case 'not_offered':
      if (i.decision === 'rejected') return [{ type: 'cancel_order' }];
      return [];
    default:
      return [];
  }
}
