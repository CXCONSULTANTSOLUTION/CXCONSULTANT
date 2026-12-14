import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { files } from '@/server/db/schema';
import { notFound } from '@/server/http';
import { messageImageOwnerCheck } from '@/server/services/assistant';

export const GET = api({ roles: ['boss', 'staff'] }, async ({ user, params }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const db = getDb();
  await messageImageOwnerCheck(db, user, id);
  const [f] = await db.select().from(files).where(eq(files.id, id)).limit(1);
  if (!f) throw notFound();
  return new Response(Buffer.from(f.bytes), {
    headers: { 'content-type': f.mime, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600', 'content-security-policy': "default-src 'none'" },
  });
});
