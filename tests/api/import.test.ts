/** Imports the real spreadsheets (only when they are present in data/, which is not committed). */
import { existsSync, mkdtempSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/server/db/client';
import { runImport } from '@/server/import/run';
import { ensureStaffAccounts } from '@/server/services/staffAccounts';

const DATA = join(process.cwd(), 'data');
const have = existsSync(join(DATA, 'CX_2026.xlsx')) && readdirSync(DATA).some((f) => f.startsWith('客户数据'));

afterAll(async () => { await closeDb(); });

describe.skipIf(!have)('import of the real files', () => {
  it('loads every order once, keeps only passport last 4, and is safe to run twice', async () => {
    const db = getDb();
    const dir = mkdtempSync(join(tmpdir(), 'cx-import-'));
    for (const f of readdirSync(DATA)) if (/\.(xlsx|xls)$/.test(f)) copyFileSync(join(DATA, f), join(dir, f));
    await ensureStaffAccounts(db);
    await runImport(db, { dataDir: dir });
    const count = async () => (await db.execute(sql`select split_part(import_key, ':', 1) as src, count(*)::int as n from orders where import_key is not null group by 1 order by 1`)) as unknown as { src: string; n: number }[];
    expect(await count()).toEqual([{ src: 'cx2026', n: 3329 }, { src: 'export', n: 5523 }]);
    const [bad] = (await db.execute(sql`select count(*)::int as n from customers where passport_last4 is not null and passport_last4 !~ '^[A-Za-z0-9]{4}$'`)) as unknown as { n: number }[];
    expect(bad!.n).toBe(0);
    await runImport(db, { dataDir: dir });
    expect(await count()).toEqual([{ src: 'cx2026', n: 3329 }, { src: 'export', n: 5523 }]);
  }, 240_000);
});
