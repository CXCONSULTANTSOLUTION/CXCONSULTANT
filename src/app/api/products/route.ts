import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { listProducts } from '@/server/services/catalog';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user }) => {
  const q = new URL(req.url).searchParams.get('q')?.slice(0, 100) || undefined;
  return json({ items: await listProducts(getDb(), user, q) });
});
