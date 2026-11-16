import { prisma } from '../../src/db/client.js';
import { env } from '../../src/config/env.js';

/**
 * Empties every application table in the TEST database (never `_prisma_migrations`).
 * Refuses to run unless the connection targets a database whose name contains "test".
 */
export async function resetDatabase(): Promise<void> {
  const dbName = decodeURIComponent(new URL(env.DATABASE_URL).pathname.replace(/^\//, ''));
  if (!/test/i.test(dbName)) {
    throw new Error(`Safety violation: refusing to reset non-test database "${dbName}".`);
  }
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export { prisma };
