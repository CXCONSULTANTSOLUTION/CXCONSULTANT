import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { HttpError, json } from '@/server/http';
import { importReminderHub } from '@/server/services/reminderHubImport';

/** Boss: preview ({apply:false}) or import ({apply:true}) a Reminder Hub CSV export. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => {
  const body = (await req.json()) as { csv?: unknown; apply?: unknown };
  if (typeof body.csv !== 'string') throw new HttpError(400, '没有文件 No file');
  return json(await importReminderHub(getDb(), user, body.csv, body.apply === true, requestId));
});
