import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { getReceipt } from '@/server/services/payments';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ user, params }) => json(await getReceipt(getDb(), user, z.coerce.number().int().positive().parse(params.id))));
