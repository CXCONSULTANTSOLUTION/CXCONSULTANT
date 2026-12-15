/** Importing the spreadsheets from the browser (Boss). */
import { readFileSync, existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb } from '@/server/db/client';
import * as Excel from '@/app/api/import/excel/route';
import { BASE, makeUser } from './helpers';
import { SESSION_COOKIE } from '@/server/auth/session';

type U = Awaited<ReturnType<typeof makeUser>>;
let boss: U, staff: U;
const KB = 'data/CX_SOLUTION_签证业务中央知识库_V1.2.xlsx';

function upload(token: string, files: { name: string; bytes: Uint8Array }[]) {
  const fd = new FormData();
  for (const f of files) fd.append('files', new File([f.bytes as BlobPart], f.name));
  return Excel.POST(new Request(BASE + '/api/import/excel', { method: 'POST', body: fd, headers: { cookie: `${SESSION_COOKIE}=${token}`, origin: BASE } }));
}

beforeAll(async () => {
  boss = await makeUser('wi_boss', 'boss');
  staff = await makeUser('wi_staff', 'staff', 'WIS');
});
afterAll(async () => { await closeDb(); });

describe('web import', () => {
  it('is Boss-only and accepts only the known files', async () => {
    expect((await upload(staff.token, [{ name: 'CX_2026.xlsx', bytes: new Uint8Array([1]) }])).status).toBe(403);
    const r = await upload(boss.token, [{ name: 'evil.sh', bytes: new Uint8Array([1]) }]);
    expect(r.status).toBe(400);
    expect((await upload(boss.token, [{ name: 'name_map.csv', bytes: new Uint8Array([1]) }])).status).toBe(400);
  });

  it.runIf(existsSync(KB))('imports the knowledge base from an upload', async () => {
    const r = await upload(boss.token, [{ name: 'CX_SOLUTION_签证业务中央知识库_V1.2.xlsx', bytes: readFileSync(KB) }]);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { files: string[]; nameMapCsv: string; warnings: string[] };
    expect(body.files).toHaveLength(1);
    expect(body.nameMapCsv.length).toBeGreaterThan(0);
    expect(body.warnings.join(' ')).toContain('CX_2026.xlsx not found');
  });
});
