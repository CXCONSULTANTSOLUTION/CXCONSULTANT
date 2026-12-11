import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { reviewCounts } from '@/server/services/reports';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ user }) => json({ lists: await reviewCounts(getDb(), user) }));
