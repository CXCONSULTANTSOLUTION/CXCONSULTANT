/* Runs all migrations in ./drizzle. Used on every deploy (npm start). */
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { closeDb, getDb } from '../src/server/db/client';
import { ensureBootstrapBoss } from '../src/server/services/bootstrap';

async function main() {
  const db = getDb();
  await migrate(db, { migrationsFolder: './drizzle' });
  console.log('[migrate] migrations applied');
  await ensureBootstrapBoss(db);
  await closeDb();
}

main().catch((err) => {
  console.error('[migrate] failed', err);
  process.exit(1);
});
