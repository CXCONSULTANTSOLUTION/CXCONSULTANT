/**
 * "告诉 AI" commands typed by staff. Only payments for now: "Tan Ah Kow paid",
 * "Tan Ah Kow paid RM 500", "陈大文 已付 3000", "陈大文付了 RMB 800".
 * Parsed by rules, not by the AI, so the same words always do the same thing. Nothing is
 * saved here: the result is shown as a confirm card.
 */
export interface PaymentCommand {
  kind: 'payment';
  name: string;
  amount: string | null;
  currency: 'RM' | 'RMB' | null;
}

const VERB = '(?:has\\s+paid|paid(?:\\s+in\\s+full)?|sudah\\s+bayar|dah\\s+bayar|bayar|已付款|已付清|已付|付清了|付清|付了|已转账|转了|已经付了|已经付款)';
const AMOUNT = '(?:\\s*(rm|rmb|myr|cny|¥|￥)?\\s*([\\d,]+(?:\\.\\d{1,2})?)\\s*(rm|rmb|myr|元|块|令吉)?)?';
const RE = new RegExp(`^\\s*(.+?)\\s*${VERB}${AMOUNT}\\s*[.!。！]?\\s*$`, 'i');

export function parseCommand(text: string): PaymentCommand | null {
  const m = RE.exec(text.trim());
  if (!m) return null;
  const name = m[1]!.replace(/[,，:：]+$/, '').trim();
  if (!name || name.length > 100) return null;
  const amountRaw = m[3]?.replace(/,/g, '') ?? null;
  const cur = (m[2] ?? m[4] ?? '').toLowerCase();
  // 元 / 块 are used for ringgit too in Malaysia, so they leave the currency to the order
  const currency = ['rmb', 'cny', '¥', '￥'].includes(cur) ? 'RMB' : ['rm', 'myr', '令吉'].includes(cur) ? 'RM' : null;
  if (amountRaw !== null && !(Number(amountRaw) > 0)) return null;
  return { kind: 'payment', name, amount: amountRaw ? Number(amountRaw).toFixed(2) : null, currency };
}
