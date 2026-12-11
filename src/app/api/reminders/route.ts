import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { createReminder, listReminders } from '@/server/services/reminders';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ user }) => json({ items: await listReminders(getDb(), user) }));
export const POST = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user, requestId }) => json(await createReminder(getDb(), user, await req.json(), requestId), { status: 201 }));
