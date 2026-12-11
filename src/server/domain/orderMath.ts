import { d, Decimal, type MoneyInput, toMoney } from './money';

export type Currency = 'RM' | 'RMB';

export interface PaymentLike {
  id?: number;
  kind: 'deposit' | 'balance' | 'refund' | 'reversal';
  amount: MoneyInput;
  /** id of the reversal record that cancels this payment, if any */
  reversedByPaymentId?: number | null;
}

export interface OrderMoney {
  currency: Currency;
  sellPrice: MoneyInput;
  extraFee: MoneyInput;
  cost: MoneyInput;
  profitShare: MoneyInput;
  cancelled: boolean;
}

/** Order total = sell_price + extra_fee (order currency). */
export function orderTotal(o: Pick<OrderMoney, 'sellPrice' | 'extraFee'>): Decimal {
  return d(o.sellPrice).plus(d(o.extraFee));
}

/**
 * Received = deposits + balance payments − refunds.
 * A payment that has been reversed, and the reversal record itself, both count as zero.
 */
export function netReceived(payments: PaymentLike[]): Decimal {
  let sum = new Decimal(0);
  for (const p of payments) {
    if (p.kind === 'reversal') continue;
    if (p.reversedByPaymentId) continue;
    const a = d(p.amount);
    if (p.kind === 'refund') sum = sum.minus(a);
    else sum = sum.plus(a);
  }
  return sum;
}

/** Balance = total − received (refunds add back); cancelled orders have balance 0. */
export function orderBalance(o: Pick<OrderMoney, 'sellPrice' | 'extraFee' | 'cancelled'>, payments: PaymentLike[]): Decimal {
  if (o.cancelled) return new Decimal(0);
  return orderTotal(o).minus(netReceived(payments));
}

/** Paid = balance ≤ 0 and total > 0. */
export function isPaid(o: Pick<OrderMoney, 'sellPrice' | 'extraFee' | 'cancelled'>, payments: PaymentLike[]): boolean {
  if (o.cancelled) return false;
  return orderTotal(o).greaterThan(0) && orderBalance(o, payments).lessThanOrEqualTo(0);
}

export interface RateContext {
  /** rate stored on the order (RMB per 1 RM) */
  orderRate?: MoneyInput;
  /** fx_rates[order month] (RMB per 1 RM) */
  monthRate?: MoneyInput;
  /** settings.rmb_rate_default (RMB per 1 RM) */
  defaultRate: MoneyInput;
}

export type RateSource = 'rm' | 'order' | 'month' | 'default';

/**
 * Rate used to turn an order's currency into RM, expressed as RMB per 1 RM (the sheet's convention).
 * RM orders: 1. RMB orders: the order's own rate, else the month's rate, else the default.
 */
export function resolveRate(currency: Currency, ctx: RateContext): { rate: Decimal; source: RateSource } {
  if (currency === 'RM') return { rate: new Decimal(1), source: 'rm' };
  const valid = (v: MoneyInput) => v !== null && v !== undefined && v !== '' && d(v).greaterThan(0);
  if (valid(ctx.orderRate)) return { rate: d(ctx.orderRate), source: 'order' };
  if (valid(ctx.monthRate)) return { rate: d(ctx.monthRate), source: 'month' };
  if (!valid(ctx.defaultRate)) throw new Error('default RMB rate must be > 0');
  return { rate: d(ctx.defaultRate), source: 'default' };
}

/** Convert an amount in the order currency to RM. */
export function toRm(amount: MoneyInput, currency: Currency, ctx: RateContext): Decimal {
  const { rate } = resolveRate(currency, ctx);
  return d(amount).dividedBy(rate);
}

/** Profit in the order's own currency: total − cost − profit_share. */
export function profitInCurrency(o: OrderMoney): Decimal {
  return orderTotal(o).minus(d(o.cost)).minus(d(o.profitShare));
}

/** Profit (RM) = (total − cost − profit_share) converted to RM, rounded to 2 dp. Cancelled orders: 0. */
export function profitRm(o: OrderMoney, ctx: RateContext): string {
  if (o.cancelled) return '0.00';
  return toMoney(toRm(profitInCurrency(o), o.currency, ctx));
}
