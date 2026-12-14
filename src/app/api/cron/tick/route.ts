import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { runScheduledJobs } from '@/server/services/telegramBot';

export const dynamic = 'force-dynamic';

/** Called every 15 minutes by the Railway cron service with "Authorization: Bearer <CRON_SECRET>". */
export async function POST(req: Request): Promise<Response> {
  const want = process.env.CRON_SECRET;
  const got = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const ok = !!want && want.length >= 16 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) return json({ error: 'forbidden' }, { status: 403 });
  return json(await runScheduledJobs(getDb()));
}
