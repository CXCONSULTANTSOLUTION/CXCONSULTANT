import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { confirmOldOrdersPaid } from '@/server/services/oldOrders';

/** Boss: the ticked completed orders from the old system were paid; record what was missing. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => json(await confirmOldOrdersPaid(getDb(), user, await req.json(), requestId)));
