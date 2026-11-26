import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';

/**
 * The volume/issue backfill, run the way a real upgrade runs it: a database at the previous schema holding old-style
 * publications, then `prisma migrate deploy`. It uses its own PostgreSQL SCHEMA inside the test database (never the
 * public one, never another database), so it cannot disturb other tests.
 */
const API_DIR = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(API_DIR, 'prisma/migrations');
const SCHEMA = 'archive_backfill';
const NEW_MIGRATIONS = [
  '20261126090000_archive_volumes_issues',
  '20261126090100_archive_backfill',
  '20261126090200_archive_guards',
  '20261126090300_release_email_outbox',
];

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
const sqlFile = (file: string): string =>
  execFileSync('psql', [...psqlBase, '-d', database, '-A', '-t', '-F', '|', '-f', file], {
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

/** One old-style article: its paper in a state the database accepts, then the publication with typed numbers. */
interface Old {
  key: string;
  volume: number;
  issue: number;
  published?: string;
  start?: number;
  end?: number;
  doi?: string;
  articleNumber?: string;
  retracted?: boolean;
  created?: string;
}
const OLD: Old[] = [
  // volume 1 issue 1: two published and one retracted, inserted out of page order
  { key: 'B', volume: 1, issue: 1, published: '2025-03-02 10:00:00+00', start: 11, end: 20 },
  {
    key: 'A',
    volume: 1,
    issue: 1,
    published: '2025-03-05 10:00:00+00',
    start: 1,
    end: 10,
    doi: '10.1000/old.a',
    articleNumber: 'A1',
  },
  {
    key: 'C',
    volume: 1,
    issue: 1,
    published: '2025-03-07 10:00:00+00',
    start: 21,
    end: 25,
    retracted: true,
  },
  // volume 1 issue 2: one published without pages, one still in production with pages
  { key: 'D', volume: 1, issue: 2, published: '2025-06-01 09:00:00+00' },
  { key: 'E', volume: 1, issue: 2, start: 30, end: 40 },
  // volume 2 issue 1: nothing published yet, so the year can only come from the record
  { key: 'F', volume: 2, issue: 1, created: '2024-11-20 08:00:00+00' },
  { key: 'G', volume: 2, issue: 1, created: '2024-12-01 08:00:00+00' },
  // volume 3: published just after new year in UTC
  { key: 'H', volume: 3, issue: 5, published: '2026-01-01 00:30:00+00', doi: '10.1000/old.h' },
];

const seed = () => {
  sql(`INSERT INTO "User" ("id","email","passwordHash","role","updatedAt")
       VALUES ('u1','old.author@example.test','x','AUTHOR',now())`);
  for (const [index, o] of OLD.entries()) {
    const status = o.published ? 'PUBLISHED' : 'IN_PRODUCTION';
    sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory","keywords","status","updatedAt")
         VALUES ('paper-${o.key}','JRN-2020-00${10 + index}','u1','Old paper ${o.key}','Abstract','CS','{}','${status}',now())`);
    const value = (v: string | number | undefined) => (v === undefined ? 'NULL' : `'${v}'`);
    sql(`INSERT INTO "Publication"
         ("id","paperId","doi","volume","issue","articleNumber","startPage","endPage","cameraReadyFileKey","publishedAt",
          "isUnpublished","unpublishReason","unpublishedAt","createdAt","updatedAt")
         VALUES ('pub-${o.key}','paper-${o.key}',${value(o.doi)},${o.volume},${o.issue},${value(o.articleNumber)},
          ${value(o.start)},${value(o.end)},${o.published ? `'published/${o.key}.pdf'` : 'NULL'},${value(o.published)},
          ${o.retracted ? 'true' : 'false'},${o.retracted ? "'Withdrawn for a serious error in the data.'" : 'NULL'},
          ${o.retracted ? "'2025-09-01 00:00:00+00'" : 'NULL'},
          ${value(o.created ?? '2025-01-15 12:00:00+00')},'2025-01-16 12:00:00+00')`);
  }
};

/** Everything the migration must not change, as text. */
const untouched = () =>
  sql(`SELECT "id","paperId","doi","volume","issue","articleNumber","startPage","endPage","cameraReadyFileKey",
              "publishedAt","isUnpublished","unpublishReason","unpublishedAt","createdAt","updatedAt"
       FROM "Publication" ORDER BY "id"`);
const placed = () =>
  sql(`SELECT v."number", i."number", i."status", i."releasedAt", string_agg(substr(p."id", 5), '' ORDER BY p."orderInIssue"),
              string_agg(p."orderInIssue"::text, ',' ORDER BY p."orderInIssue")
       FROM "Issue" i JOIN "Volume" v ON v."id" = i."volumeId" JOIN "Publication" p ON p."issueId" = i."id"
       GROUP BY v."number", i."number", i."status", i."releasedAt" ORDER BY 1, 2`);
const everything = () =>
  [
    untouched(),
    placed(),
    sql(`SELECT * FROM "Volume" ORDER BY "number"`),
    sql(`SELECT * FROM "Issue" ORDER BY "id"`),
    sql(
      `SELECT "id","issueId","orderInIssue","legacyBackfilledAt","isOnlineFirst" FROM "Publication" ORDER BY "id"`,
    ),
  ].join('\n===\n');

let before: string;
let publicBefore: string;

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
    {
      env: { ...psqlEnv, PGOPTIONS: '' },
      stdio: 'pipe',
    },
  );
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-backfill-'));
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
  before = untouched();
  publicBefore = sql(
    `SELECT string_agg("id", ',' ORDER BY "id") FROM "Publication" WHERE "publishedAt" IS NOT NULL`,
  );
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

describe('volume/issue backfill on an upgrade with old-style publications', () => {
  it('changes no existing publication value (dates, DOIs, article numbers, pages, old numbers, files)', () => {
    expect(before.split('\n')).toHaveLength(OLD.length);
    expect(untouched()).toBe(before);
  });

  it('creates one volume per old number, with the year of its first publication (else of its first record)', () => {
    expect(
      sql(`SELECT "number","year","status" FROM "Volume" ORDER BY "number"`).split('\n'),
    ).toEqual([
      '1|2025|OPEN',
      '2|2024|OPEN', // nothing published: from the earliest record
      '3|2026|OPEN', // UTC year, whatever the server's time zone
    ]);
  });

  it('creates one issue per old pair, releases those with published work, and orders by page then date', () => {
    expect(placed().split('\n')).toEqual([
      expect.stringMatching(/^1\|1\|RELEASED\|2025-03-02 [\d:+ -]+\|ABC\|1,2,3$/),
      expect.stringMatching(/^1\|2\|RELEASED\|2025-06-01 [\d:+ -]+\|ED\|1,2$/), // E has pages, D has none
      expect.stringMatching(/^2\|1\|OPEN\|\|FG\|1,2$/),
      expect.stringMatching(/^3\|5\|RELEASED\|20(25|26)-\d\d-\d\d [\d:+ -]+\|H\|1$/),
    ]);
  });

  it('keeps exactly the same articles publicly visible, and leaves no orphan', () => {
    const publicAfter = sql(
      `SELECT string_agg(p."id", ',' ORDER BY p."id") FROM "Publication" p LEFT JOIN "Issue" i ON i."id" = p."issueId"
       WHERE p."publishedAt" IS NOT NULL
         AND (p."isOnlineFirst" OR (i."releasedAt" IS NOT NULL AND i."status" IN ('RELEASED','CLOSED')))`,
    );
    expect(publicAfter).toBe(publicBefore);
    expect(publicAfter.split(',')).toEqual(['pub-A', 'pub-B', 'pub-C', 'pub-D', 'pub-H']);
  });

  it('passes the verification SQL that goes in the report', () => {
    const output = sqlFile(path.join(API_DIR, 'prisma/verify_archive_backfill.sql'));
    const checks = new Map(output.split('\n').map((line) => line.split('|') as [string, string]));
    for (const [name, value] of checks) {
      if (name.startsWith('must be 0')) expect(value, name).toBe('0');
    }
    expect(checks.get('publications')).toBe('8');
    expect(checks.get('publications attached by the backfill')).toBe('8');
    expect(checks.get('volumes')).toBe('3');
    expect(checks.get('issues')).toBe('4');
    expect(checks.get('released issues')).toBe('3');
    expect(checks.get('published articles (publishedAt set)')).toBe('5');
    expect(checks.get('publicly visible articles under the new rule')).toBe('5');
    expect(output).toContain('2|2024'); // the volume whose year needs a look
  });

  it('is idempotent: running the backfill again changes nothing at all', () => {
    const first = everything();
    sqlFile(path.join(MIGRATIONS, NEW_MIGRATIONS[1], 'migration.sql'));
    sqlFile(path.join(MIGRATIONS, NEW_MIGRATIONS[1], 'migration.sql'));
    expect(everything()).toBe(first);
  });

  it('does not put back an article an editor later removed from its issue', () => {
    sql(`UPDATE "Publication" SET "issueId" = NULL, "orderInIssue" = NULL WHERE "id" = 'pub-G'`);
    sqlFile(path.join(MIGRATIONS, NEW_MIGRATIONS[1], 'migration.sql'));
    expect(sql(`SELECT coalesce("issueId", 'none') FROM "Publication" WHERE "id" = 'pub-G'`)).toBe(
      'none',
    );
  });

  it('then enforces in the database that a released issue and its contents are fixed', () => {
    const released = sql(
      `SELECT i."id" FROM "Issue" i JOIN "Volume" v ON v."id" = i."volumeId" WHERE v."number" = 1 AND i."number" = 1`,
    );
    const open = sql(`SELECT "id" FROM "Issue" WHERE "status" = 'OPEN'`);
    const refused = (statement: string, why: RegExp) => {
      let message = '';
      try {
        sql(statement);
      } catch (error) {
        message = String((error as { stderr?: string }).stderr);
      }
      expect(message, statement).toMatch(why);
    };
    for (const status of ['OPEN', 'DRAFT', 'SCHEDULED']) {
      refused(
        `UPDATE "Issue" SET "status" = '${status}' WHERE "id" = '${released}'`,
        /cannot return|chk_issue/,
      );
    }
    refused(`UPDATE "Issue" SET "releasedAt" = now() WHERE "id" = '${released}'`, /release date/);
    refused(`UPDATE "Issue" SET "number" = 9 WHERE "id" = '${released}'`, /citations/);
    refused(`DELETE FROM "Issue" WHERE "id" = '${released}'`, /cannot be deleted/);
    refused(`UPDATE "Volume" SET "number" = 9 WHERE "number" = 1`, /released issues/);
    refused(
      `UPDATE "Publication" SET "orderInIssue" = 9 WHERE "id" = 'pub-A'`,
      /place cannot change/,
    );
    refused(
      `UPDATE "Publication" SET "issueId" = '${open}', "orderInIssue" = 9 WHERE "id" = 'pub-A'`,
      /place cannot change/,
    );
    refused(
      `UPDATE "Publication" SET "issueId" = NULL, "orderInIssue" = NULL WHERE "id" = 'pub-A'`,
      /place cannot change/,
    );
    refused(
      `UPDATE "Publication" SET "issueId" = '${released}', "orderInIssue" = 9 WHERE "id" = 'pub-G'`,
      /no article can be added/,
    );
    refused(`DELETE FROM "Publication" WHERE "id" = 'pub-A'`, /place cannot change/);
    // retraction keeps the slot, so it is still allowed
    sql(
      `UPDATE "Publication" SET "isUnpublished" = true, "unpublishReason" = 'A later correction was required here.', "unpublishedAt" = now() WHERE "id" = 'pub-A'`,
    );
    // RELEASED may only become CLOSED
    sql(`UPDATE "Issue" SET "status" = 'CLOSED' WHERE "id" = '${released}'`);
    refused(`UPDATE "Issue" SET "status" = 'RELEASED' WHERE "id" = '${released}'`, /cannot return/);
    // two articles cannot share a position, and an issue or volume that holds something cannot be deleted
    refused(
      `UPDATE "Publication" SET "orderInIssue" = 1 WHERE "id" = 'pub-G' AND false; UPDATE "Publication" SET "issueId" = '${open}', "orderInIssue" = 1 WHERE "id" = 'pub-G'`,
      /uq_publication_issue_order/,
    );
    refused(`DELETE FROM "Issue" WHERE "id" = '${open}'`, /Publication_issueId_fkey/);
    refused(`DELETE FROM "Volume" WHERE "number" = 2`, /Issue_volumeId_fkey/);
    refused(
      `INSERT INTO "JournalSettings" ("id","journalName") VALUES (2,'Second')`,
      /chk_journal_settings_singleton/,
    );
  });
});
