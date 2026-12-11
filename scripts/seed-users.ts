/* npm run users:seed — creates the Boss (adam) and staff accounts with temporary passwords. */
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { closeDb, getDb } from '../src/server/db/client';
import { ensureStaffAccounts } from '../src/server/services/staffAccounts';

export async function writeInitialPasswords(dataDir: string, created: { username: string; name: string; role: string; tempPassword: string }[]) {
  await mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, 'initial_passwords.txt');
  const lines = created.map((c) => `${new Date().toISOString()}  ${c.role.padEnd(6)}  ${c.username.padEnd(12)}  ${c.tempPassword}  (${c.name})`);
  await appendFile(file, lines.join('\n') + '\n', { mode: 0o600 });
  console.log(`[users] ${created.length} account(s) created; temporary passwords written to ${file} (must be changed at first login)`);
}

async function main() {
  const db = getDb();
  const created = await ensureStaffAccounts(db);
  if (created.length) await writeInitialPasswords(path.resolve('data'), created);
  else console.log('[users] all accounts already exist');
  await closeDb();
}

if (process.argv[1] && process.argv[1].endsWith('seed-users.ts')) {
  main().catch(async (err) => {
    console.error(err);
    await closeDb();
    process.exit(1);
  });
}
