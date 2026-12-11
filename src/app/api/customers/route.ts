import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { listCustomers } from '@/server/services/catalog';
import { createCustomer } from '@/server/services/orders';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user }) => {
  const sp = new URL(req.url).searchParams;
  const items = await listCustomers(getDb(), user, { q: sp.get('q')?.slice(0, 100) || undefined, page: Number(sp.get('page') ?? 1) || 1 });
  return json({ items });
});

/** Only the last 4 passport characters are kept; the full number is never stored. */
export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => json(await createCustomer(getDb(), user, await req.json(), requestId), { status: 201 }));
