import { z } from 'zod';
import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { changeDocuments, listDocuments } from '@/server/services/documents';

const id = (p: Record<string, string>) => z.coerce.number().int().positive().parse(p.id);

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ user, params }) => json(await listDocuments(getDb(), user, id(params))));
export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, params, requestId }) => json(await changeDocuments(getDb(), user, id(params), (await req.json()) as never, requestId)));
