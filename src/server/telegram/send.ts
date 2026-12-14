/**
 * Telegram Bot API calls (server-side only; the token is read from TELEGRAM_BOT_TOKEN).
 * When no token is set, messages are skipped so the app still works without Telegram.
 * Tests replace the transport with setTelegramTransport().
 */
export interface TgButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export type TgTransport = (method: string, body: Record<string, unknown>) => Promise<unknown>;

const httpTransport: TgTransport = async (method, body) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  // never log the URL: it contains the bot token
  if (!res.ok) console.error(`[telegram] ${method} failed status=${res.status}`);
  return res.ok ? res.json() : null;
};

let transport: TgTransport = httpTransport;
export function setTelegramTransport(t: TgTransport | null): void {
  transport = t ?? httpTransport;
}

export async function tgCall(method: string, body: Record<string, unknown>): Promise<unknown> {
  try {
    return await transport(method, body);
  } catch (err) {
    console.error(`[telegram] ${method} error`, (err as Error).message);
    return null;
  }
}

export function tgSend(chatId: string, text: string, buttons?: TgButton[][]): Promise<unknown> {
  return tgCall('sendMessage', {
    chat_id: chatId,
    text: text.slice(0, 4000),
    disable_web_page_preview: true,
    ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
}

export const appUrl = (path: string) => `${(process.env.APP_BASE_URL ?? '').replace(/\/$/, '')}${path}`;
