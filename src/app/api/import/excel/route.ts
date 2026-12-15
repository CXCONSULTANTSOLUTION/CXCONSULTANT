import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { HttpError, json } from '@/server/http';
import { importUploadedFiles } from '@/server/import/web';

export const maxDuration = 900;

/** Boss: upload CX_2026.xlsx, the knowledge base, the 客户数据 export(s) and optionally name_map.csv. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => {
  const form = await req.formData();
  const files: { name: string; bytes: Uint8Array }[] = [];
  for (const v of form.getAll('files')) {
    if (!(v instanceof File)) throw new HttpError(400, '文件不对 Invalid file');
    files.push({ name: v.name, bytes: new Uint8Array(await v.arrayBuffer()) });
  }
  return json(await importUploadedFiles(getDb(), user, files, requestId));
});
