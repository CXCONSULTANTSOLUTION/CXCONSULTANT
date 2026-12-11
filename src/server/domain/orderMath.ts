/**
 * Order money rules. RM and RMB are never converted or added together:
 * every figure is in the order's own currency, and totals are kept per currency.
 */
import { d, Decimal, type MoneyInput, toMoney } from './money';

export type Currency = 'RM' | 'RMB';
export const CURRENCIES: readonly Currency[] = ['RM', 'RMB'];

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
    sum = p.kind === 'refund' ? sum.minus(a) : sum.plus(a);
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

/** Profit = total − cost − profit_share, in the order's own currency. Cancelled orders: 0. */
export function orderProfit(o: OrderMoney): string {
  if (o.cancelled) return '0.00';
  return toMoney(orderTotal(o).minus(d(o.cost)).minus(d(o.profitShare)));
}

export type CurrencyTotals = Record<Currency, Decimal>;

export function emptyTotals(): CurrencyTotals {
  return { RM: new Decimal(0), RMB: new Decimal(0) };
}

/** Sum amounts per currency (never across currencies). */
export function sumByCurrency<T>(items: T[], currency: (t: T) => Currency, amount: (t: T) => MoneyInput): CurrencyTotals {
  const t = emptyTotals();
  for (const it of items) {
    const c = currency(it);
    t[c] = t[c].plus(d(amount(it)));
  }
  return t;
}

export function totalsToStrings(t: CurrencyTotals): Record<Currency, string> {
  return { RM: t.RM.toFixed(2), RMB: t.RMB.toFixed(2) };
}
