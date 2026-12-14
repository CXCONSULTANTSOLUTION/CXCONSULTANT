/*
 * Runs the scheduled jobs once: overdue decisions re-sent to the Boss, the Boss's daily summary,
 * and staff morning reminders on Telegram. Railway cron service: command `npm run cron`,
 * schedule every 15 minutes. Needs APP_BASE_URL and CRON_SECRET (same values as the web service).
 */
async function main() {
  const base = process.env.APP_BASE_URL?.replace(/\/$/, '');
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) throw new Error('APP_BASE_URL and CRON_SECRET must be set');
  const res = await fetch(`${base}/api/cron/tick`, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(120_000) });
  const text = await res.text();
  console.log(`[cron] ${res.status} ${text}`);
  if (!res.ok) process.exit(1);
}

main().catch((err) => {
  console.error('[cron] failed', (err as Error).message);
  process.exit(1);
});
