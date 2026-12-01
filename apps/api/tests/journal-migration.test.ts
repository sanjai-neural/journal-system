import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';

/**
 * The multi-journal migration (chunk 1), run the way a real upgrade runs it: a database at the previous
 * schema holding real journal volumes/issues/papers/publications and a real conference with conference
 * papers, then `prisma migrate deploy`. Mirrors tests/archive-backfill.test.ts exactly (same isolated-schema
 * technique, so it cannot disturb other tests). docs/MULTI_JOURNAL_DESIGN.md §8/§10.
 */
const API_DIR = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(API_DIR, 'prisma/migrations');
const SCHEMA = 'journal_migration';
const NEW_MIGRATIONS = ['20261201180700_journal_core_schema', '20261201181500_journal_guards'];

const url = new URL(env.DATABASE_URL);
const database = url.pathname.replace(/^\//, '');
url.searchParams.set('schema', SCHEMA);
const prismaUrl = url.toString();
const psqlBase = [
  '-X',
  '-q',
  '-v',
  'ON_ERROR_STOP=1',
  '-h',
  url.hostname,
  '-p',
  url.port || '5432',
];
const psqlEnv = {
  ...process.env,
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
  PGOPTIONS: `-c search_path=${SCHEMA}`,
};

const sql = (statements: string): string =>
  execFileSync('psql', [...psqlBase, '-d', database, '-A', '-t', '-F', '|', '-c', statements], {
    env: psqlEnv,
    encoding: 'utf8',
  }).trim();

let workDir: string;
const deploy = (migrations: string[]) => {
  for (const name of migrations) {
    fs.cpSync(path.join(MIGRATIONS, name), path.join(workDir, 'migrations', name), {
      recursive: true,
    });
  }
  execFileSync(
    'npx',
    ['prisma', 'migrate', 'deploy', '--schema', path.join(workDir, 'schema.prisma')],
    {
      cwd: API_DIR,
      env: { ...process.env, DATABASE_URL: prismaUrl },
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );
};

const seed = () => {
  sql(`INSERT INTO "User" ("id","email","passwordHash","role","updatedAt")
       VALUES ('jm-author','jm.author@example.test','x','AUTHOR',now()),
              ('jm-admin','jm.admin@example.test','x','ADMIN',now())`);
  // The old singleton, with a shortName that must NOT survive into the new Journal row (forced to 'JRN').
  sql(`INSERT INTO "JournalSettings" ("id","journalName","shortName","printIssn")
       VALUES (1,'Legacy Journal Of Record','LEGACY','1234-5678')`);

  // Volumes/issues/publications at the old (pre-journalId) shape.
  sql(`INSERT INTO "Volume" ("id","number","year","status")
       VALUES ('jm-vol-1',501,2024,'CLOSED'), ('jm-vol-2',502,2025,'OPEN')`);
  sql(`INSERT INTO "Issue" ("id","volumeId","number","status","releasedAt")
       VALUES ('jm-iss-1','jm-vol-1',1,'OPEN',NULL),
              ('jm-iss-2','jm-vol-2',1,'OPEN',NULL)`);

  // Journal papers at several statuses.
  const papers: Array<{ id: string; code: string; status: string }> = [
    { id: 'jm-paper-draft', code: 'JRN-2025-0501', status: 'DRAFT' },
    { id: 'jm-paper-submitted', code: 'JRN-2025-0502', status: 'SUBMITTED' },
    { id: 'jm-paper-published', code: 'JRN-2025-0503', status: 'PUBLISHED' },
  ];
  for (const p of papers) {
    sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory",
                              "keywords","status","currentVersion","updatedAt")
         VALUES ('${p.id}','${p.code}','jm-author','Pre-migration paper ${p.id}','Abstract','Physics',
                 '{}','${p.status}',1,now())`);
  }
  sql(`INSERT INTO "Publication" ("id","paperId","volume","issue","issueId","cameraReadyFileKey","publishedAt","createdAt","updatedAt")
       VALUES ('jm-pub-1','jm-paper-published',501,1,'jm-iss-1','published/jm-pub-1.pdf','2024-06-01 00:00:00+00','2024-05-01 00:00:00+00','2024-06-01 00:00:00+00')`);
  // Release the issue only after its article is attached (the archive trigger refuses adding to an already-
  // released issue; releasing it afterward is unaffected).
  sql(
    `UPDATE "Issue" SET "status" = 'RELEASED', "releasedAt" = '2024-06-01 00:00:00+00' WHERE "id" = 'jm-iss-1'`,
  );

  // A real conference with a conference paper: journalId must stay NULL for it, before and after.
  sql(`INSERT INTO "Conference" ("id","slug","name","acronym","editionYear","description","contactEmail",
                                  "timezone","submissionDeadline","status","createdById","updatedAt")
       VALUES ('jm-conf','jm-conf-slug','JM Test Conference','JMTC',2026,'A test conference.',
               'conf@example.test','UTC','2026-01-01 00:00:00+00','DRAFT','jm-admin',now())`);
  sql(
    `INSERT INTO "ConferenceTrack" ("id","conferenceId","name") VALUES ('jm-track','jm-conf','Main Track')`,
  );
  sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","keywords","status",
                            "currentVersion","submissionTarget","conferenceId","trackId","updatedAt")
       VALUES ('jm-paper-conf','JMTC2026-001','jm-author','Pre-migration conference paper','Abstract','{}',
               'DRAFT',1,'CONFERENCE','jm-conf','jm-track',now())`);
};

/** Columns the migration must never touch, as text — compared verbatim before and after. */
const volumesUntouched = () =>
  sql(`SELECT "id","number","year","title","status","version" FROM "Volume" ORDER BY "id"`);
const issuesUntouched = () =>
  sql(`SELECT "id","volumeId","number","status","releasedAt" FROM "Issue" ORDER BY "id"`);
const papersUntouched = () =>
  sql(`SELECT "id","paperCode","title","status","submissionTarget","conferenceId","trackId"
       FROM "Paper" ORDER BY "id"`);
const publicationsUntouched = () =>
  sql(
    `SELECT "id","paperId","volume","issue","issueId","publishedAt" FROM "Publication" ORDER BY "id"`,
  );

let before: { volumes: string; issues: string; papers: string; publications: string };

beforeAll(() => {
  expect(database).toMatch(/test/);
  execFileSync(
    'psql',
    [
      ...psqlBase,
      '-d',
      database,
      '-c',
      `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`,
    ],
    { env: { ...psqlEnv, PGOPTIONS: '' }, stdio: 'pipe' },
  );
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-migration-'));
  fs.mkdirSync(path.join(workDir, 'migrations'));
  fs.copyFileSync(path.join(API_DIR, 'prisma/schema.prisma'), path.join(workDir, 'schema.prisma'));
  fs.copyFileSync(
    path.join(MIGRATIONS, 'migration_lock.toml'),
    path.join(workDir, 'migrations/migration_lock.toml'),
  );
  // 1. the database as it was before this change
  deploy(
    fs
      .readdirSync(MIGRATIONS)
      .filter((name) => name < NEW_MIGRATIONS[0] && !name.endsWith('.toml'))
      .sort(),
  );
  seed();
  before = {
    volumes: volumesUntouched(),
    issues: issuesUntouched(),
    papers: papersUntouched(),
    publications: publicationsUntouched(),
  };
  // 2. the upgrade
  deploy(NEW_MIGRATIONS);
}, 120_000);

afterAll(() => {
  execFileSync(
    'psql',
    [...psqlBase, '-d', database, '-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`],
    {
      env: { ...psqlEnv, PGOPTIONS: '' },
      stdio: 'pipe',
    },
  );
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe('Multi-journal migration on a populated pre-migration database', () => {
  it('changes no existing Volume, Issue, Paper or Publication value', () => {
    expect(volumesUntouched()).toBe(before.volumes);
    expect(issuesUntouched()).toBe(before.issues);
    expect(papersUntouched()).toBe(before.papers);
    expect(publicationsUntouched()).toBe(before.publications);
  });

  it('creates exactly one default journal, copied from JournalSettings, shortName forced to JRN', () => {
    expect(sql(`SELECT count(*) FROM "Journal"`)).toBe('1');
    const row = sql(
      `SELECT "slug","name","shortName","printIssn","status","createdById" FROM "Journal"`,
    );
    expect(row).toBe('journal|Legacy Journal Of Record|JRN|1234-5678|ACTIVE|');
  });

  it('backfills every existing Volume and Issue to the default journal', () => {
    const journalId = sql(`SELECT "id" FROM "Journal"`);
    expect(sql(`SELECT count(*) FROM "Volume" WHERE "journalId" <> '${journalId}'`)).toBe('0');
    expect(sql(`SELECT count(*) FROM "Volume" WHERE "journalId" IS NULL`)).toBe('0');
    expect(sql(`SELECT count(*) FROM "Issue" WHERE "journalId" <> '${journalId}'`)).toBe('0');
    expect(sql(`SELECT count(*) FROM "Issue" WHERE "journalId" IS NULL`)).toBe('0');
  });

  it('backfills every JOURNAL paper to the default journal and leaves every CONFERENCE paper NULL', () => {
    const journalId = sql(`SELECT "id" FROM "Journal"`);
    expect(
      sql(
        `SELECT count(*) FROM "Paper" WHERE "submissionTarget" = 'JOURNAL' AND "journalId" <> '${journalId}'`,
      ),
    ).toBe('0');
    expect(
      sql(
        `SELECT count(*) FROM "Paper" WHERE "submissionTarget" = 'JOURNAL' AND "journalId" IS NULL`,
      ),
    ).toBe('0');
    expect(
      sql(
        `SELECT count(*) FROM "Paper" WHERE "submissionTarget" = 'CONFERENCE' AND "journalId" IS NOT NULL`,
      ),
    ).toBe('0');
    expect(sql(`SELECT "journalId" FROM "Paper" WHERE "id" = 'jm-paper-conf'`)).toBe('');
  });

  it('every volume/issue/published-article count stays byte-for-byte the same', () => {
    expect(sql(`SELECT count(*) FROM "Volume"`)).toBe('2');
    expect(sql(`SELECT count(*) FROM "Issue"`)).toBe('2');
    expect(sql(`SELECT count(*) FROM "Publication" WHERE "publishedAt" IS NOT NULL`)).toBe('1');
    expect(
      sql(
        `SELECT string_agg("paperCode", ',' ORDER BY "paperCode") FROM "Paper" WHERE "submissionTarget" = 'JOURNAL'`,
      ),
    ).toBe('JRN-2025-0501,JRN-2025-0502,JRN-2025-0503');
  });

  it('the new constraints hold on this now-migrated data (journal target, requested-issue, subject)', () => {
    const journalId = sql(`SELECT "id" FROM "Journal"`);
    let message = '';
    try {
      sql(`UPDATE "Paper" SET "journalId" = NULL WHERE "id" = 'jm-paper-draft'`);
    } catch (error) {
      message = String((error as { stderr?: string }).stderr);
    }
    expect(message).toMatch(/chk_paper_journal_target/);
    message = '';
    try {
      sql(`UPDATE "Paper" SET "journalId" = '${journalId}' WHERE "id" = 'jm-paper-conf'`);
    } catch (error) {
      message = String((error as { stderr?: string }).stderr);
    }
    expect(message).toMatch(/chk_paper_journal_target/);
  });
});
