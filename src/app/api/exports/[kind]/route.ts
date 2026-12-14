import { z } from 'zod';
import { api } from '@/server/auth/api';
import { csvResponse } from '@/server/csv';
import { getDb } from '@/server/db/client';
import { buildExport, EXPORT_KINDS, toXlsx, type ExportKind } from '@/server/services/exports';
import { writeAudit } from '@/server/services/audit';

export const GET = api({ roles: ['boss', 'staff', 'finance'] }, async ({ req, user, params, requestId }) => {
  const kind = z.enum(Object.keys(EXPORT_KINDS) as [ExportKind, ...ExportKind[]]).parse(params.kind);
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const db = getDb();
  const t = await buildExport(db, user, kind, { from: sp.from || undefined, to: sp.to || undefined });
  await writeAudit(db, { userId: user.id, entity: 'export', entityId: kind, action: 'download', after: { from: sp.from, to: sp.to, rows: t.rows.length }, requestId });
  if (sp.format === 'csv') return csvResponse(`${t.filename}.csv`, t.header, t.rows);
  return new Response(new Uint8Array(await toXlsx(t)), {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${t.filename}.xlsx"`,
      'cache-control': 'no-store',
    },
  });
});
