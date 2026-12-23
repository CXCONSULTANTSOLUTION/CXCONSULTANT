/** Text helpers shared by the importers. */

/** Comparison key: NFKC (full-width → half-width), trimmed, single spaces, upper case. */
export function nameKey(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();
}

export function cleanText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).normalize('NFKC').replace(/[​ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Supabase's SQL Editor writes empty cells as the word null (its Table Editor leaves them empty). */
export function nullsToEmpty(rows: string[][]): string[][] {
  return rows.map((r) => r.map((c) => (/^(null|NULL)$/.test(c.trim()) ? '' : c)));
}

/** Blank-like values from the sheets ("", "None", "-", 0). */
export function isBlank(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'number') return v === 0;
  const s = cleanText(v);
  return s === '' || s === '-' || s === '0' || s.toUpperCase() === 'NONE' || s.toUpperCase() === 'NULL';
}

/** First number in a cell: 1350, "1,350", "RM10500", "RM1300-RM1500" → 1300. */
export function parseNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = cleanText(v).replace(/,/g, '');
  const m = /-?\d+(\.\d+)?/.exec(s);
  return m ? Number(m[0]) : null;
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

function valid(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Dates as they appear in the sheets: Date cells, "10 Feb", "16 MAR", "06 jun", "09 NOV 2026",
 * "2026-11-12", "2026/11/12", "16/3", "3/11". Text without a year gets `defaultYear`.
 * Excel date cells arrive as UTC midnight, so the UTC parts are the calendar date.
 */
export function parseDate(v: unknown, defaultYear = 2026): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return valid(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === 'number') {
    // Excel serial date
    if (v > 20000 && v < 80000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
      return valid(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    return null;
  }
  const s = cleanText(v).toUpperCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\s*([A-Z]{3,4})[A-Z]*\.?\s*(\d{4})?$/.exec(s);
  if (m && MONTHS[m[2]!]) return valid(m[3] ? Number(m[3]) : defaultYear, MONTHS[m[2]!]!, Number(m[1]));
  m = /^([A-Z]{3,4})[A-Z]*\s+(\d{1,2}),?\s*(\d{4})?$/.exec(s);
  if (m && MONTHS[m[1]!]) return valid(m[3] ? Number(m[3]) : defaultYear, MONTHS[m[1]!]!, Number(m[2]));
  // day/month as used in the notes column (e.g. "16/3")
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : defaultYear;
    return valid(y, Number(m[2]), Number(m[1]));
  }
  return null;
}

/**
 * Keep only the last 4 characters of a passport number. Returns null for values that are not
 * passport-like (e.g. "中国护照"). The full number is never returned or stored.
 */
export function passportLast4(v: unknown): string | null {
  const s = cleanText(v).toUpperCase().replace(/[\s-]/g, '');
  // already masked before the import: "5678" or "****5678"
  const masked = /^[*X•]*([A-Z0-9]{4})$/.exec(s);
  if (masked && /\d/.test(masked[1]!)) return masked[1]!;
  if (!/^[A-Z0-9]{6,15}$/.test(s) || !/\d/.test(s)) return null;
  return s.slice(-4);
}

/** Agent / supplier spellings: drop bracketed notes and group-chat suffixes. "雷子（微信群）" → "雷子". */
export function cleanPartyName(raw: string): string {
  let s = raw.normalize('NFKC').trim();
  const inner = /^\((.+)\)$/.exec(s); // "(LV)" → "LV"
  if (inner) s = inner[1]!;
  s = s.replace(/\(.*?\)/g, '').replace(/(微信群|微信|群|WHATSAPP)$/i, '');
  return s.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Staff spellings: stray quotes and known typos. */
export function cleanStaffName(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[’‘'"“”`]/g, '')
    .trim()
    .toUpperCase();
}
