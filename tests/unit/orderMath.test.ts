import { describe, expect, it } from 'vitest';
import { isPaid, netReceived, orderBalance, orderProfit, orderTotal, sumByCurrency, totalsToStrings } from '@/server/domain/orderMath';

const base = { currency: 'RM' as const, sellPrice: '1000', extraFee: '0', cost: '600', profitShare: '100', cancelled: false };

describe('order money rules', () => {
  it('total is sell price plus extra fee', () => expect(orderTotal({ sellPrice: '1000', extraFee: '150.50' }).toFixed(2)).toBe('1150.50'));
  it('profit = total − cost − agent share', () => expect(orderProfit(base)).toBe('300.00'));
  it('extra fee is counted in profit (PTKS fine pass-through no longer shows a false loss)', () =>
    expect(orderProfit({ ...base, sellPrice: '500', extraFee: '1500', cost: '1800', profitShare: '0' })).toBe('200.00'));
  it('cancelled orders have zero profit and zero balance', () => {
    expect(orderProfit({ ...base, cancelled: true })).toBe('0.00');
    expect(orderBalance({ ...base, cancelled: true }, []).toFixed(2)).toBe('0.00');
  });
  it('refunds subtract, reversed payments and reversal rows are ignored', () => {
    const pays = [
      { kind: 'deposit' as const, amount: '400' },
      { kind: 'balance' as const, amount: '600', reversedByPaymentId: 9 },
      { kind: 'reversal' as const, amount: '600' },
      { kind: 'refund' as const, amount: '50' },
    ];
    expect(netReceived(pays).toFixed(2)).toBe('350.00');
    expect(orderBalance(base, pays).toFixed(2)).toBe('650.00');
  });
  it('paid only when balance ≤ 0 and total > 0', () => {
    expect(isPaid(base, [{ kind: 'deposit', amount: '1000' }])).toBe(true);
    expect(isPaid(base, [{ kind: 'deposit', amount: '999.99' }])).toBe(false);
    expect(isPaid({ ...base, sellPrice: '0' }, [])).toBe(false);
  });
  it('RM and RMB are never added together', () => {
    const t = totalsToStrings(sumByCurrency([{ c: 'RM' as const, a: '100' }, { c: 'RMB' as const, a: '50' }, { c: 'RM' as const, a: '1.5' }], (x) => x.c, (x) => x.a));
    expect(t).toEqual({ RM: '101.50', RMB: '50.00' });
  });
});
