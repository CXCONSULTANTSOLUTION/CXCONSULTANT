import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type DB = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export type DbOrTx = DB | Tx;

const globalForDb = globalThis as unknown as { __cxSql?: postgres.Sql; __cxDb?: DB };

function connect(): DB {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const client = postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // numeric stays a string so money is never turned into a float
    types: {},
    connection: { TimeZone: 'Asia/Kuala_Lumpur' },
    onnotice: () => {},
  });
  globalForDb.__cxSql = client;
  return drizzle(client, { schema });
}

/** Lazily created so that importing this module never needs a database (e.g. during build). */
export function getDb(): DB {
  if (!globalForDb.__cxDb) globalForDb.__cxDb = connect();
  return globalForDb.__cxDb;
}

export async function closeDb(): Promise<void> {
  await globalForDb.__cxSql?.end({ timeout: 5 });
  globalForDb.__cxSql = undefined;
  globalForDb.__cxDb = undefined;
}

export { schema };
