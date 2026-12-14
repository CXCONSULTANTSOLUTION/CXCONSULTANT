import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { setSettlementStatus } from '@/server/services/settlements';

export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => json(await setSettlementStatus(getDb(), user, await req.json(), requestId)));
