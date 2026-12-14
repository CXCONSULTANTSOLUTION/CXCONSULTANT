import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { saveSent } from '@/server/services/assistant';

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => json(await saveSent(getDb(), user, (await req.json()) as never, requestId), { status: 201 }));
