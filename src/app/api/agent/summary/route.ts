import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { agentSummary } from '@/server/services/agentPortal';

export const GET = api({ roles: ['agent'] }, async ({ user }) => json(await agentSummary(getDb(), user)));
