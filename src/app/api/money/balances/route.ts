import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { accountBalances } from '@/server/services/money';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ user }) => json(await accountBalances(getDb(), user)));
