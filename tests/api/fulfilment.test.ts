import { describe, expect, it } from 'vitest';
import { getDb } from '@/server/db/client';
import { createOrder, getOrder, updateFulfilment } from '@/server/services/orders';
import { DELIVERY_STAGE } from '@/server/domain/stages';
import { makeCustomer, makeUser } from './helpers';

describe('order delivery & payment confirmation', () => {
  it('marks delivered (bumps the stage), confirms payment with a slip ref, and undoes', async () => {
    const db = getDb();
    const boss = await makeUser('fulfil_boss', 'boss');
    const custId = await makeCustomer('FULFIL CUSTOMER', null);
    const order = await createOrder(db, boss.session, { customerId: custId, sellPrice: '500', stage: 3 });

    // mark delivered → deliveredAt is set and the stage jumps to 交付收尾
    await updateFulfilment(db, boss.session, order.id, { delivered: true, expectedDeliveryDate: '2026-12-31' });
    let v = await getOrder(db, boss.session, order.id);
    expect(v.deliveredAt).not.toBeNull();
    expect(v.stage).toBe(DELIVERY_STAGE);
    expect(v.expectedDeliveryDate).toBe('2026-12-31');

    // confirm the payment with a bank-slip reference
    await updateFulfilment(db, boss.session, order.id, { paymentConfirmed: true, paymentRef: 'TRX-9981' });
    v = await getOrder(db, boss.session, order.id);
    expect(v.paymentConfirmedAt).not.toBeNull();
    expect(v.paymentRef).toBe('TRX-9981');

    // undo delivery: the marker clears, the stage is not rolled back
    await updateFulfilment(db, boss.session, order.id, { delivered: false });
    v = await getOrder(db, boss.session, order.id);
    expect(v.deliveredAt).toBeNull();
    expect(v.stage).toBe(DELIVERY_STAGE);
  });

  it("a staff member cannot confirm another staff member's order", async () => {
    const db = getDb();
    const owner = await makeUser('fulfil_owner', 'staff', 'FULFIL OWNER');
    const other = await makeUser('fulfil_other', 'staff', 'FULFIL OTHER');
    const custId = await makeCustomer('SCOPED CUSTOMER', owner.id);
    const order = await createOrder(db, owner.session, { customerId: custId, sellPrice: '200' });
    await expect(updateFulfilment(db, other.session, order.id, { delivered: true })).rejects.toThrow();
  });
});
