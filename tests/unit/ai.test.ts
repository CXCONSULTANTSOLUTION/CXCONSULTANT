import { describe, expect, it } from 'vitest';
import { addedContent, mentionsPrice, redactPersonal, similarity } from '@/server/ai/text';
import { parseCommand } from '@/server/ai/command';
import { buildPrompt, parseDraft } from '@/server/ai/prompt';
import { officeHoursBetween } from '@/server/domain/officeHours';

describe('redaction', () => {
  it('removes passport, phone, IC, email and names', () => {
    const t = redactPersonal('我是 Tan Ah Kow, passport A12345678, tel 012-345 6789, IC 900101-14-5678, a@b.com, 价格 RM 3,200', ['TAN AH KOW']);
    expect(t).not.toMatch(/A12345678|012-345 6789|900101-14-5678|a@b\.com|Tan Ah Kow/i);
    expect(t).toContain('RM 3,200'); // money is not a phone number
    expect(t).toContain('客户');
  });
});

describe('price detection (decision 15)', () => {
  it.each([['MM2H 现在 RM 3,200', true], ['服务费多少？', true], ['discount 10%', true], ['需要护照首页和照片', false], ['办理时间约 30 个工作日', false]])('%s', (t, want) => {
    expect(mentionsPrice(t)).toBe(want);
  });
});

describe('similarity', () => {
  it('scores Chinese questions', () => {
    expect(similarity('PVP 要多久才批？', 'PVP 多久可以批下来')).toBeGreaterThan(0.3);
    expect(similarity('PVP 要多久才批？', '退款怎么办')).toBeLessThan(0.2);
  });
});

describe('payment command', () => {
  it.each([
    ['Tan Ah Kow paid', { name: 'Tan Ah Kow', amount: null, currency: null }],
    ['tan ah kow paid RM 500', { name: 'tan ah kow', amount: '500.00', currency: 'RM' }],
    ['陈大文 已付 3,000', { name: '陈大文', amount: '3000.00', currency: null }],
    ['陈大文付了 RMB 800', { name: '陈大文', amount: '800.00', currency: 'RMB' }],
    ['Ali dah bayar 1200 rm', { name: 'Ali', amount: '1200.00', currency: 'RM' }],
  ])('%s', (t, want) => expect(parseCommand(t)).toMatchObject(want));
  it('ignores other text', () => {
    expect(parseCommand('客户问 PVP 多久')).toBeNull();
    expect(parseCommand('paid')).toBeNull();
  });
});

describe('prompt', () => {
  const base = { rules: [{ id: 'R01', rule: '先问候', standard: '' }], qa: [{ question: 'PVP 多久？', answer: '约 30 个工作日' }], order: { productName: 'PVP', stage: 4 }, history: [], toneSignoff: '—小美', customerText: '多少钱', hasImage: false };
  it('quotes only approved active prices', () => {
    const p = buildPrompt({
      ...base,
      prices: [
        { name: 'PVP', status: 'active', currency: 'RM', approvedPrice: '3200.00' },
        { name: 'DP10', status: 'active', currency: 'RM', approvedPrice: null },
        { name: 'MM2H', status: 'compliance_review', currency: 'RM', approvedPrice: '9000.00' },
        { name: 'LTVP', status: 'not_offered', currency: 'RM', approvedPrice: '500.00' },
      ],
    });
    expect(p.user).toContain('PVP：RM 3,200');
    expect(p.user).toMatch(/DP10：不要报价/);
    expect(p.user).not.toContain('9,000');
    expect(p.user).not.toContain('500');
    expect(p.system).toContain('R01 先问候');
    expect(p.system).toContain('—小美');
    expect(p.system).toMatch(/保证.*不需要上报/);
  });
  it('validates the JSON', () => {
    expect(parseDraft('not json')).toBeNull();
    expect(parseDraft(JSON.stringify({ reply: 'hi' }))).toBeNull();
    expect(parseDraft(JSON.stringify({ customer_text: 'x', reply: 'hi', product_guess: null, next_stage: 99, follow_up_days: null, escalate: false, escalate_reason: null, tone: 'normal' }))).toBeNull();
    expect(parseDraft(JSON.stringify({ customer_text: 'x', reply: 'hi', product_guess: null, next_stage: 5, follow_up_days: 3, escalate: false, escalate_reason: null, tone: 'normal' }))?.reply).toBe('hi');
  });
});

describe('office hours (SLA)', () => {
  const oh = { days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' };
  // 2030-01-07 is a Monday; times are UTC (KL = UTC+8)
  it('counts only office time', () => {
    expect(officeHoursBetween(new Date('2030-01-07T01:00:00Z'), new Date('2030-01-07T04:00:00Z'), oh)).toBe(3); // 09:00→12:00
    expect(officeHoursBetween(new Date('2030-01-07T09:00:00Z'), new Date('2030-01-08T02:00:00Z'), oh)).toBe(2); // 17:00 Mon→10:00 Tue
    expect(officeHoursBetween(new Date('2030-01-12T09:00:00Z'), new Date('2030-01-14T01:30:00Z'), oh)).toBe(1.5); // Sat 17:00 → Mon 09:30, Sunday off
  });
});

describe('added content (decision 14: ask only when a fact was added)', () => {
  const draft = '您好！PVP 一般约 30 个工作日。需要护照首页和近照。';
  it('tone and typo edits add almost nothing', () => {
    const r = addedContent(draft, '亲，您好！PVP 一般约 30 个工作日。需要护照首页和近照哦。');
    expect(r.tokens < 3 && !r.newNumber).toBe(true);
  });
  it('a new document or a new number counts', () => {
    expect(addedContent(draft, '您好！PVP 一般约 30 个工作日。需要护照首页、近照和 EPF 记录。').tokens).toBeGreaterThanOrEqual(3);
    expect(addedContent(draft, '您好！PVP 一般约 45 个工作日。需要护照首页和近照。').newNumber).toBe(true);
  });
});
