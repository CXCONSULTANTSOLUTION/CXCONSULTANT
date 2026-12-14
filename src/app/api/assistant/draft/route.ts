import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { draftReply } from '@/server/services/assistant';

export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => json(await draftReply(getDb(), user, (await req.json()) as never, requestId)));
