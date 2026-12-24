import { describe, expect, it } from 'vitest';
import { getDb } from '@/server/db/client';
import { createOrder, getOrder, updateFulfilment } from '@/server/services/orders';
import { DELIVERY_STAGE } from '@/server/domain/stages';
import { listPriceList } from '@/server/services/catalog';
import { products } from '@/server/db/schema';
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

describe('price list', () => {
  it('shows ordinary priced services only: no 保关/激活, nothing under review or paused, no cost', async () => {
    const db = getDb();
    await db.insert(products).values([
      { name: 'PL 学生证', referencePrice: '29000', referenceCost: '24000' },
      { name: 'PL 没有价格' },
      { name: 'PL 保关(K1/K2)', approvedPrice: '750' },
      { name: 'PL 逾期激活(新山)', referencePrice: '1500' },
      { name: 'PL 延期(人不去)', referencePrice: '2300' },
      { name: 'PL 复核', approvedPrice: '900', status: 'compliance_review' },
      { name: 'PL 暂停', approvedPrice: '900', status: 'not_offered' },
    ]);
    const rows = (await listPriceList(db)).filter((p) => p.name.startsWith('PL '));
    expect(rows.map((p) => p.name)).toEqual(['PL 学生证']);
    expect(JSON.stringify(rows)).not.toContain('24000');
  });
});
