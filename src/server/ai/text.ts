/**
 * Text helpers for the AI assistant: personal-data redaction, price detection and a
 * similarity score that works for Chinese (character pairs) as well as English/Malay words.
 */

const PASSPORT = /\b[A-Z]{1,2}\s?\d{6,9}\b/gi;
const MY_IC = /\b\d{6}-\d{2}-\d{4}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
// 8+ digits, allowing spaces/dashes and a leading +; not money like "3,000" or "RM 3200"
const PHONE = /(?<![\w.,])\+?\d[\d\s-]{7,}\d(?!\d|[.,]\d)/g;

/**
 * Removes personal identifiers before text leaves the server (AI requests) or is stored in the
 * shared knowledge base. Names passed in are replaced too (case-insensitive).
 */
export function redactPersonal(text: string, names: (string | null | undefined)[] = []): string {
  let out = text.replace(EMAIL, '[邮箱]').replace(MY_IC, '[IC]').replace(PASSPORT, '[护照号]').replace(PHONE, '[电话]');
  for (const n of names) {
    const name = n?.trim();
    if (!name || name.length < 2) continue;
    out = out.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '客户');
  }
  return out;
}

const PRICE_WORDS = /(价格|价钱|价位|报价|收费|费用|手续费|服务费|折扣|打折|优惠|便宜|多少钱|几钱|押金|尾款|定金|price|fee|cost|discount|charge|rate|harga|bayaran|diskaun|yuran)/i;
const CURRENCY_AMOUNT = /((RM|RMB|MYR|CNY|USD|SGD|¥|￥|\$)\s?\d)|(\d[\d,.]*\s?(RM|RMB|MYR|令吉|马币|人民币|元|块|千|万|k)\b)/i;

/** True when the text mentions a price, fee or discount (decision 15: only the Boss approves these). */
export function mentionsPrice(text: string): boolean {
  return PRICE_WORDS.test(text) || CURRENCY_AMOUNT.test(text);
}

function tokens(text: string): string[] {
  const t = text.toLowerCase().replace(/\[[^\]]*\]/g, ' ');
  const out: string[] = [];
  for (const w of t.match(/[a-z0-9]+/g) ?? []) if (w.length > 1) out.push(w);
  const cjk = t.replace(/[^㐀-鿿]/g, '');
  for (let i = 0; i < cjk.length - 1; i++) out.push(cjk.slice(i, i + 2));
  if (cjk.length === 1) out.push(cjk);
  return out;
}

/** Dice similarity of token sets, 0..1. */
export function similarity(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return a.trim() === b.trim() && a.trim() !== '' ? 1 : 0;
  let common = 0;
  for (const x of A) if (B.has(x)) common++;
  return (2 * common) / (A.size + B.size);
}

/**
 * How much new content `after` adds to `before`: the number of new words / character pairs, and
 * whether it has a number that `before` does not. A tone or typo edit adds almost nothing; a new
 * fact ("和 EPF 记录", "RM 3,200") adds several tokens or a number.
 */
export function addedContent(before: string, after: string): { tokens: number; newNumber: boolean } {
  const b = new Set(tokens(before));
  const added = new Set(tokens(after).filter((t) => !b.has(t)));
  const nums = (t: string) => new Set((t.replace(/,/g, '').match(/\d+(\.\d+)?/g) ?? []).map(Number));
  const bn = nums(before);
  return { tokens: added.size, newNumber: [...nums(after)].some((n) => !bn.has(n)) };
}

/** The k most similar items (score > 0), best first. */
export function topSimilar<T>(query: string, items: T[], text: (t: T) => string, k: number): { item: T; score: number }[] {
  return items
    .map((item) => ({ item, score: similarity(query, text(item)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
