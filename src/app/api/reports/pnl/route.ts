import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { profitAndLoss } from '@/server/services/pnl';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user }) => json(await profitAndLoss(getDb(), user, Object.fromEntries(new URL(req.url).searchParams))));
