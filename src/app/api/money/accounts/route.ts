import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { createAccount, listAccounts } from '@/server/services/money';

export const GET = api({ roles: ['boss', 'finance'] }, async () => json({ items: await listAccounts(getDb()) }));
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => json(await createAccount(getDb(), user, await req.json(), requestId), { status: 201 }));
