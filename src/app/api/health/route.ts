import { sql } from 'drizzle-orm';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    await getDb().execute(sql`select 1`);
    return json({ ok: true, db: 'up', time: new Date().toISOString() });
  } catch {
    return json({ ok: false, db: 'down' }, { status: 503 });
  }
}
