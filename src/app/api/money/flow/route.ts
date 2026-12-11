import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { moneyFlow } from '@/server/services/money';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => json(await moneyFlow(getDb(), user, Object.fromEntries(new URL(req.url).searchParams))));
