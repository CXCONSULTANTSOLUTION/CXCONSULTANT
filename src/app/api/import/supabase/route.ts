import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { HttpError, json } from '@/server/http';
import { importSupabase } from '@/server/import/supabase';

export const maxDuration = 900;

/** Boss: preview (apply=0) or import (apply=1) the current system's Supabase CSV exports. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => {
  const form = await req.formData();
  const files: { name: string; text: string }[] = [];
  for (const v of form.getAll('files')) {
    if (!(v instanceof File)) throw new HttpError(400, '文件不对 Invalid file');
    files.push({ name: v.name, text: (await v.text()).replace(/^\uFEFF/, '') });
  }
  return json(await importSupabase(getDb(), user, files, form.get('apply') === '1', requestId, new Set(form.getAll('importAnyway').map(String))));
});
