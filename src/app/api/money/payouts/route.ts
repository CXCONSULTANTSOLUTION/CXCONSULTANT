import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { recordPayout } from '@/server/services/money';

export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => json(await recordPayout(getDb(), user, await req.json(), requestId), { status: 201 }));
