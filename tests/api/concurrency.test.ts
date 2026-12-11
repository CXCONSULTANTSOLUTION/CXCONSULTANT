/** 50 orders and 50 payments created at the same time get unique numbers, and receipts have no gaps. */
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/server/db/client';
import { createOrder } from '@/server/services/orders';
import { recordPayment } from '@/server/services/payments';
import { makeCustomer, makeUser } from './helpers';

afterAll(async () => { await closeDb(); });

describe('numbering under load', () => {
  it('50 parallel orders + payments', async () => {
    const boss = await makeUser('t_boss_conc', 'boss');
    const cust = await makeCustomer('CONCURRENT', null);
    const db = getDb();
    const made = await Promise.all(Array.from({ length: 50 }, () => createOrder(db, boss.session, { customerId: cust, sellPrice: '100', currency: 'RM' })));
    expect(new Set(made.map((o) => o.orderNo)).size).toBe(50);
    const pays = await Promise.all(made.map((o) => recordPayment(db, boss.session, { orderId: o.id, kind: 'deposit', amount: '10' })));
    const nums = pays.map((p) => Number(p.receiptNo.replace(/\D/g, ''))).sort((a, b) => a - b);
    expect(new Set(nums).size).toBe(50);
    expect(nums[49]! - nums[0]!).toBe(49);
  });
});
