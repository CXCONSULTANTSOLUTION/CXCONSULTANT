import { api } from '@/server/auth/api';
import { json } from '@/server/http';
import { setupWebhook } from '@/server/services/telegramBot';

export const POST = api({ roles: ['boss'] }, async ({ user }) => json(await setupWebhook(user)));
