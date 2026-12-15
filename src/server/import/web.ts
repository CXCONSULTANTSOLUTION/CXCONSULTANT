/**
 * Import from the browser (Boss): the same import as `npm run import`, with the files uploaded
 * instead of placed in ./data. Files go to a private temporary folder that is deleted afterwards.
 * name_map.csv (spellings of agents, staff, products) can be uploaded again after editing it.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DB } from '../db/client';
import type { SessionUser } from '../auth/session';
import { forbidden, HttpError } from '../http';
import { writeAudit } from '../services/audit';
import { ensureStaffAccounts } from '../services/staffAccounts';
import { runImport } from './run';

const MAX = 40 * 1024 * 1024;
const ALLOWED: [RegExp, string][] = [
  [/^CX_2026\.xlsx$/i, 'CX_2026.xlsx'],
  [/知识库.*\.xlsx$/i, ''],
  [/^客户数据.*\.xls$/i, ''],
  [/^name_map\.csv$/i, 'name_map.csv'],
];

export async function importUploadedFiles(db: DB, user: SessionUser, files: { name: string; bytes: Uint8Array }[], requestId?: string) {
  if (user.role !== 'boss') throw forbidden();
  if (!files.length) throw new HttpError(400, '请选择文件 Choose the files');
  const dir = await mkdtemp(path.join(os.tmpdir(), `cx-import-${randomBytes(4).toString('hex')}-`));
  try {
    const names: string[] = [];
    for (const f of files) {
      const base = path.basename(f.name).normalize('NFC');
      const rule = ALLOWED.find(([re]) => re.test(base));
      if (!rule) throw new HttpError(400, `不认识这个文件：${base}。只能是 CX_2026.xlsx、知识库 xlsx、客户数据 xls 或 name_map.csv`);
      if (f.bytes.length > MAX) throw new HttpError(413, `${base} 太大 too large`);
      const safe = rule[1] || base.replace(/[\\/:*?"<>|]/g, '_');
      await writeFile(path.join(dir, safe), f.bytes, { mode: 0o600 });
      names.push(safe);
    }
    if (!names.some((n) => !/name_map\.csv$/i.test(n))) throw new HttpError(400, '至少要一个 Excel 文件 At least one Excel file');
    const created = await ensureStaffAccounts(db);
    const logs: string[] = [];
    const t0 = Date.now();
    const { stats, recon, nameMapAdded, warnings } = await runImport(db, { dataDir: dir, runBy: `web:${user.username}`, log: (m) => logs.push(m) });
    const nameMap = await readFile(path.join(dir, 'name_map.csv'), 'utf8').catch(() => '');
    await writeAudit(db, { userId: user.id, entity: 'import', entityId: null, action: 'web_import', after: { files: names, seconds: Math.round((Date.now() - t0) / 1000) }, requestId });
    return {
      files: names,
      seconds: Math.round((Date.now() - t0) / 1000),
      stats,
      countCheck: recon.countCheck,
      totals: recon.totals,
      nameMapAdded,
      warnings,
      logs,
      nameMapCsv: nameMap,
      // staff accounts created for the first time: temporary passwords shown once
      newAccounts: created,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
