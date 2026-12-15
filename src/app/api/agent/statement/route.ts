import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { agentStatement } from '@/server/services/agentPortal';

export const GET = api({ roles: ['agent'] }, async ({ req, user }) => json(await agentStatement(getDb(), user, new URL(req.url).searchParams.get('period') ?? '')));
