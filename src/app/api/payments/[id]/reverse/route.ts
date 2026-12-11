import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { reversePayment } from '@/server/services/payments';

export const POST = api({ roles: ['boss'] }, async ({ req, user, params, requestId }) => {
  const id = z.coerce.number().int().positive().parse(params.id);
  const { reason } = z.object({ reason: z.string() }).parse(await req.json());
  const rev = await reversePayment(getDb(), user, id, reason, requestId);
  return json({ id: rev.id, receiptNo: rev.receiptNo }, { status: 201 });
});
