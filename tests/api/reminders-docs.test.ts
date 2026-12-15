/** Reminder Hub rules in the app: submission time, visa within 3 months, passport under 6 months. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/server/db/client';
import { createOrder } from '@/server/services/orders';
import { listReminders } from '@/server/services/reminders';
import { staffDigestText } from '@/server/services/telegramBot';
import * as CustomerPatch from '@/app/api/customers/[id]/route';
import { todayKL } from '@/server/time';
import { makeCustomer, makeUser, params, req } from './helpers';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U, other: U;
let custId = 0;
const kl = (ms: number) => new Date(Date.now() + ms + 8 * 3600_000).toISOString().slice(0, 16);
const day = (n: number) => { const t = new Date(`${todayKL()}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

beforeAll(async () => {
  boss = await makeUser('rd_boss', 'boss');
  staff = await makeUser('rd_staff', 'staff', 'RDS');
  other = await makeUser('rd_other', 'staff', 'RDO');
  custId = await makeCustomer('RD CUSTOMER', staff.id);
  const db = getDb();
  const mk = (submitBy: string, stage: number, notes: string) => createOrder(db, boss.session, { customerId: custId, staffUserId: staff.id, sellPrice: '100', currency: 'RM', stage, submitBy, notes, orderDate: '2031-03-01' });
  await mk(kl(2 * 86_400_000), 3, 'soon');
  await mk(kl(-5 * 3600_000), 4, 'late');
  await mk(kl(2 * 86_400_000), 6, 'already submitted');
  await mk(kl(20 * 86_400_000), 3, 'far');
});
afterAll(async () => { await closeDb(); });

describe('submission reminders', () => {
  it('shows submissions within 7 days and late ones, until the order reaches 07 提交', async () => {
    const subs = (await listReminders(getDb(), staff.session)).filter((r) => r.kind === 'submit' && r.title.includes('RD CUSTOMER'));
    expect(subs).toHaveLength(2);
    expect(subs.find((s) => s.overdue)!.detail).toMatch(/已逾期 (4|5) 小时/);
    expect(subs.find((s) => !s.overdue)!.detail).toMatch(/还有 (1|2) 天/);
    expect((await listReminders(getDb(), other.session)).some((r) => r.title.includes('RD CUSTOMER'))).toBe(false);
  });
});

describe('visa and passport expiry', () => {
  it('visa within 3 months, passport under 6 months; only the customer’s own staff can change them', async () => {
    const patch = (token: string, body: unknown) => CustomerPatch.PATCH(req(`/api/customers/${custId}`, token, { method: 'PATCH', body: JSON.stringify(body) }), params({ id: String(custId) }));
    expect((await patch(other.token, { passExpiry: day(80) })).status).toBe(404);
    expect((await patch(staff.token, { passExpiry: day(80), passportExpiry: day(150) })).status).toBe(200);
    let r = (await listReminders(getDb(), staff.session)).filter((x) => x.title.includes('RD CUSTOMER'));
    expect(r.some((x) => x.kind === 'pass_expiry')).toBe(true);
    expect(r.some((x) => x.kind === 'passport_expiry')).toBe(true);
    await patch(staff.token, { passExpiry: day(120), passportExpiry: day(250) });
    r = (await listReminders(getDb(), staff.session)).filter((x) => x.title.includes('RD CUSTOMER'));
    expect(r.some((x) => x.kind === 'pass_expiry' || x.kind === 'passport_expiry')).toBe(false);
    await patch(staff.token, { passportExpiry: day(-3) });
    r = (await listReminders(getDb(), staff.session)).filter((x) => x.kind === 'passport_expiry' && x.title.includes('RD CUSTOMER'));
    expect(r[0]!.overdue).toBe(true);
    expect(r[0]!.title).toContain('护照已过期');
  });

  it('the 9am Telegram message lists submissions and counts expiring documents', async () => {
    const text = (await staffDigestText(getDb(), staff.session, todayKL()))!;
    expect(text).toContain('7 天内要递交');
    expect(text).toContain('RD CUSTOMER');
    expect(text).toMatch(/护照 6 个月内到期：\d+ \/ \d+/);
  });
});
