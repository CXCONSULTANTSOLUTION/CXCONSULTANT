/* npm run import  — imports everything found in ./data (safe to re-run). */
import path from 'node:path';
import { closeDb, getDb } from '../../src/server/db/client';
import { runImport } from '../../src/server/import/run';
import { ensureStaffAccounts } from '../../src/server/services/staffAccounts';
import { writeInitialPasswords } from '../seed-users';

async function main() {
  const db = getDb();
  const dataDir = path.resolve(process.argv[2] ?? 'data');
  const created = await ensureStaffAccounts(db);
  if (created.length) await writeInitialPasswords(dataDir, created);
  const t0 = Date.now();
  const { stats, recon, nameMapAdded, warnings } = await runImport(db, { dataDir, runBy: 'cli', log: (m) => console.log(`[import] ${m}`) });
  console.log(`[import] done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(JSON.stringify(stats, null, 2));
  for (const c of recon.countCheck) console.log(`[import] ${c.source}: ${c.sheetRows} rows in source, ${c.inDatabase} in database ${c.ok ? 'OK' : 'MISMATCH'}`);
  for (const t of recon.totals) console.log(`[import] ${t.source} ${t.currency}: ${t.cases} orders, sheet profit ${t.sheetProfit}, app profit ${t.appProfit}`);
  console.log('[import] differences by reason:', recon.reasonCounts);
  if (nameMapAdded) console.log(`[import] ${nameMapAdded} new names added to data/name_map.csv — check them, edit maps_to, and re-run`);
  for (const w of warnings) console.warn(`[import] warning: ${w}`);
  await closeDb();
}

main().catch(async (err) => {
  console.error('[import] failed', err);
  await closeDb();
  process.exit(1);
});
