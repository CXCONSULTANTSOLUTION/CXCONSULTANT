import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { liveItems } from '@/server/services/liveAlerts';

/** The live bell: what needs doing now. Polled every minute by the page. */
export const GET = api({ roles: ['boss', 'staff'] }, async ({ user }) => json({ ...(await liveItems(getDb(), user)), now: new Date().toISOString() }));
