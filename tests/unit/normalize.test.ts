import { describe, expect, it } from 'vitest';
import { cleanPartyName, nameKey, parseDate, parseNumber, passportLast4 } from '@/server/import/normalize';
import { formatOrderNo, formatReceiptNo } from '@/server/domain/numbering';

describe('import clean-up', () => {
  it('keeps only the last 4 passport characters', () => {
    expect(passportLast4('EJ1234567')).toBe('4567');
    expect(passportLast4('')).toBeNull();
  });
  it('parses numbers with commas and blanks', () => {
    expect(parseNumber('1,250.50')).toBe(1250.5);
    expect(parseNumber('')).toBeNull();
  });
  it('parses the date styles found in the sheets', () => {
    expect(parseDate('2026-03-05')).toBe('2026-03-05');
    expect(parseDate('09 NOV 2026')).toBe('2026-11-09');
    expect(parseDate('10 Feb')).toBe('2026-02-10');
  });
  it('strips WeChat-group suffixes from agent names', () => expect(nameKey(cleanPartyName('老王微信群'))).toBe(nameKey('老王')));
  it('formats order and receipt numbers', () => {
    expect(formatOrderNo('2026-12-11', 44)).toBe('CXO-2612-0044');
    expect(formatReceiptNo(7)).toBe('CXR-00007');
  });
});
