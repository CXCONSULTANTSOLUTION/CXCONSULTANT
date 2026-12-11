import { z } from 'zod';
import { api } from '@/server/auth/api';
import { csvResponse } from '@/server/csv';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { movements } from '@/server/services/money';

const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(500).optional(), format: z.enum(['csv']).optional() });

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => {
  const p = q.parse(Object.fromEntries(new URL(req.url).searchParams));
  const items = await movements(getDb(), user, p);
  if (p.format === 'csv') return csvResponse('money_movements.csv', ['date', 'direction', 'type', 'currency', 'amount', 'account', 'party', 'order_no', 'reference', 'record_no'], items.map((m) => [m.date, m.direction, m.type, m.currency, m.amount, m.account, m.party, m.orderNo, m.reference, m.recordNo]));
  return json({ items });
});
