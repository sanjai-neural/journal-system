/**
 * Provisions the isolated database this smoke test's production server needs, before Playwright starts it:
 * creates `journal_prod_smoke_test_db` if missing and applies all migrations (never touches journal_db /
 * journal_test_db / journal_e2e_test_db). No truncation step: this smoke only reads public pages, so a
 * database left over from a previous run is harmless, and re-running `migrate deploy` is a no-op.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { PROD_SMOKE } from './env';

function psql(sql: string, database = 'postgres'): string {
  return execFileSync('psql', ['-h', 'localhost', '-d', database, '-Atc', sql], {
    encoding: 'utf8',
  }).trim();
}

function main(): void {
  if (PROD_SMOKE.database !== 'journal_prod_smoke_test_db') {
    throw new Error('Refusing to run against an unexpected database name.');
  }

  const exists = psql(`SELECT 1 FROM pg_database WHERE datname = '${PROD_SMOKE.database}'`);
  if (!exists) {
    execFileSync('createdb', ['-h', 'localhost', PROD_SMOKE.database], { stdio: 'inherit' });
    console.log(`Created database ${PROD_SMOKE.database}`);
  }

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: PROD_SMOKE.apiDir,
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: PROD_SMOKE.databaseUrl },
  });

  fs.rmSync(PROD_SMOKE.storageDir, { recursive: true, force: true });
  fs.mkdirSync(PROD_SMOKE.storageDir, { recursive: true });

  console.log('Production-smoke environment prepared (database, storage).');
}

main();
