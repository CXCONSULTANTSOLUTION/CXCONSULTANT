import Decimal from 'decimal.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = string | number | Decimal | null | undefined;

export function d(v: MoneyInput): Decimal {
  if (v === null || v === undefined || v === '') return new Decimal(0);
  return new Decimal(v);
}

/** Round to 2 decimals and return the string form stored in numeric(12,2). */
export function toMoney(v: MoneyInput): string {
  return d(v).toDecimalPlaces(2).toFixed(2);
}

export function fmtMoney(currency: 'RM' | 'RMB', v: MoneyInput): string {
  const n = d(v).toDecimalPlaces(2);
  const [int, frac] = n.abs().toFixed(2).split('.');
  const grouped = (int ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${n.isNegative() ? '-' : ''}${currency} ${grouped}.${frac}`;
}

export { Decimal };
