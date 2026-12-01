/**
 * Provisions the isolated end-to-end database and file areas BEFORE Playwright starts the servers:
 *   1. creates `journal_e2e_test_db` if it does not exist (never touches journal_db / journal_test_db)
 *   2. applies all migrations (`prisma migrate deploy`, non-destructive)
 *   3. empties every application table of the E2E database (guarded by its exact name)
 *   4. clears the e-mail outbox / private storage and generates PDF fixtures
 *   5. bootstraps the administrator through the real CLI (`npm run admin:bootstrap`)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { PrismaClient } from '@prisma/client';
import { E2E } from '../../playwright.config';

const ROOT = path.resolve(__dirname, '..', '..');
const API_DIR = path.join(ROOT, 'apps', 'api');

function psql(sql: string, database = 'postgres'): string {
  return execFileSync('psql', ['-h', 'localhost', '-d', database, '-Atc', sql], {
    encoding: 'utf8',
  }).trim();
}

async function pdf(label: string, author?: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  page.drawText(label, { x: 24, y: 160, size: 12 });
  if (author) {
    doc.setAuthor(author);
    doc.setCreator(author);
  }
  return Buffer.from(await doc.save());
}

async function main(): Promise<void> {
  if (E2E.database !== 'journal_e2e_test_db')
    throw new Error('Refusing to run against an unexpected database name.');

  // 1. database
  const exists = psql(`SELECT 1 FROM pg_database WHERE datname = '${E2E.database}'`);
  if (!exists) {
    execFileSync('createdb', ['-h', 'localhost', E2E.database], { stdio: 'inherit' });
    console.log(`Created database ${E2E.database}`);
  }

  // 2. migrations
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: API_DIR,
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: E2E.databaseUrl },
  });

  // 3. clean slate (only the dedicated E2E database)
  const prisma = new PrismaClient({ datasources: { db: { url: E2E.databaseUrl } } });
  try {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
    // The TRUNCATE above includes "User", and Journal.createdById references "User", so CASCADE wipes the
    // migration-seeded default journal too even though "Journal" is never named — recreate it, same fix as
    // apps/api/tests/helpers/db.ts's resetDatabase().
    await prisma.journal.create({
      data: { slug: 'journal', name: 'Journal of Advanced Academic Research', shortName: 'JRN' },
    });
  } finally {
    await prisma.$disconnect();
  }

  // 4. files
  for (const dir of [E2E.outboxDir, E2E.storageDir, E2E.fixturesDir]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  const fixtures: Record<string, Buffer> = {
    'manuscript.pdf': await pdf(
      'E2E manuscript — Dr. Ada Lovelace, Analytical Engine Institute',
      'Ada Lovelace',
    ),
    'manuscript-blinded.pdf': await pdf('E2E manuscript — anonymised for double-blind review'),
    'revised.pdf': await pdf('E2E revised manuscript v2 — Dr. Ada Lovelace', 'Ada Lovelace'),
    'revised-blinded.pdf': await pdf('E2E revised manuscript v2 — anonymised'),
    'response-letter.pdf': await pdf('Point-by-point response to the reviewers'),
    'camera-ready.pdf': await pdf('E2E camera-ready publication PDF'),
    'not-a-pdf.pdf': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0x90)]),
    'supplementary.zip': await (() => {
      const zip = new JSZip();
      zip.file('dataset.csv', 'id,value\n1,42\n');
      return zip.generateAsync({ type: 'nodebuffer' });
    })(),
  };
  for (const [name, data] of Object.entries(fixtures))
    fs.writeFileSync(path.join(E2E.fixturesDir, name), data);

  // 5. administrator via the production bootstrap CLI
  execFileSync('npx', ['tsx', 'src/scripts/bootstrap-admin.ts'], {
    cwd: API_DIR,
    stdio: 'pipe',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      TEST_DATABASE_URL: E2E.databaseUrl,
      BOOTSTRAP_ADMIN_EMAIL: E2E.adminEmail,
      BOOTSTRAP_ADMIN_PASSWORD: E2E.adminPassword,
      BOOTSTRAP_ADMIN_NAME: 'Edith Editor',
      BOOTSTRAP_ADMIN_TOTP_SECRET: E2E.adminTotpSecret,
    },
  });
  console.log('E2E environment prepared (database, storage, fixtures, administrator).');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
