import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { createTelegramLink, unlinkTelegram } from '@/server/services/telegramBot';

export const POST = api({ roles: ['boss', 'staff', 'finance', 'agent'] }, async ({ user }) => json(await createTelegramLink(getDb(), user)));
export const DELETE = api({ roles: ['boss', 'staff', 'finance', 'agent'] }, async ({ user, requestId }) => {
  await unlinkTelegram(getDb(), user, requestId);
  return json({ ok: true });
});
