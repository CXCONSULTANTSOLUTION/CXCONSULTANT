import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { updateReminder } from '@/server/services/reminders';

export const PATCH = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user, params, requestId }) =>
  json(await updateReminder(getDb(), user, z.coerce.number().int().positive().parse(params.id), await req.json(), requestId)));
