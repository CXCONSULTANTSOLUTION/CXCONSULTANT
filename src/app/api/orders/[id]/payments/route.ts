import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { recordPayment } from '@/server/services/payments';

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, params, requestId }) => {
  const orderId = z.coerce.number().int().positive().parse(params.id);
  const body = (await req.json()) as Record<string, unknown>;
  const p = await recordPayment(getDb(), user, { ...body, orderId } as Parameters<typeof recordPayment>[2], requestId);
  return json({ id: p.id, receiptNo: p.receiptNo, amount: p.amount, kind: p.kind }, { status: 201 });
});
