import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { handleTelegramUpdate } from '@/server/services/telegramBot';

export const dynamic = 'force-dynamic';

function secretOk(got: string | null): boolean {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Telegram calls this. Only requests carrying our secret header are accepted. */
export async function POST(req: Request): Promise<Response> {
  if (!secretOk(req.headers.get('x-telegram-bot-api-secret-token'))) return json({ error: 'forbidden' }, { status: 403 });
  try {
    const update = (await req.json()) as Parameters<typeof handleTelegramUpdate>[1];
    await handleTelegramUpdate(getDb(), update);
  } catch (err) {
    console.error('[telegram] update failed', (err as Error).message);
  }
  // always 200 so Telegram does not retry the same update forever
  return json({ ok: true });
}
