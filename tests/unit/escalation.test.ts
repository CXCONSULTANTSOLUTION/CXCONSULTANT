import { describe, expect, it } from 'vitest';
import { orderSaveTriggers } from '@/server/domain/escalationRules';
import { orderView, STAFF_FORBIDDEN_KEYS, type OrderRow } from '@/server/dto/views';

const order = { currency: 'RM' as const, sellPrice: '1000', extraFee: '0', cost: '600', profitShare: '0', cancelled: false };
const product = { status: 'active' as const, approvedPrice: '1300', currency: 'RM' as const };

describe('escalation rules', () => {
  it('discount over the limit goes to the Boss', () => {
    const k = orderSaveTriggers({ order, product, staffDiscountLimit: '200', openKinds: new Set() }).map((e) => e.kind);
    expect(k).toContain('discount_limit');
  });
  it('discount within the limit does not', () => {
    const k = orderSaveTriggers({ order: { ...order, sellPrice: '1150' }, product, staffDiscountLimit: '200', openKinds: new Set() }).map((e) => e.kind);
    expect(k).not.toContain('discount_limit');
  });
  it('never compares prices across currencies', () => {
    const k = orderSaveTriggers({ order: { ...order, currency: 'RMB' }, product, staffDiscountLimit: '400', openKinds: new Set() }).map((e) => e.kind);
    expect(k).not.toContain('discount_limit');
  });
  it('does not duplicate an open escalation', () => {
    const k = orderSaveTriggers({ order: { ...order, cost: '2000' }, product, staffDiscountLimit: '200', openKinds: new Set(['negative_profit']) }).map((e) => e.kind);
    expect(k).not.toContain('negative_profit');
  });
});

describe('staff view', () => {
  it('has none of the forbidden money fields', () => {
    const row = { id: 1, orderNo: 'X', customerId: 1, customerName: 'A', passportLast4: null, productId: null, productName: null, staffUserId: 1, staffName: 'S', agentName: null, supplierName: null, currency: 'RM', sellPrice: '1', extraFee: '0', cost: '1', profitShare: '1', stage: 0, orderDate: '2026-01-01', followUpDate: null, balanceDueDate: null, submitBy: null, applicationNo: null, expectedDeliveryDate: null, deliveredAt: null, paymentConfirmedAt: null, paymentRef: null, notes: null, cancelled: false, source: 'app', total: '1', received: '0', balance: '1', paid: false, profit: '-1' } satisfies OrderRow;
    const json = JSON.stringify(orderView(row, 'staff'));
    for (const k of STAFF_FORBIDDEN_KEYS) expect(json).not.toContain(`"${k}"`);
    expect(JSON.stringify(orderView(row, 'boss'))).toContain('"profit"');
  });
});
