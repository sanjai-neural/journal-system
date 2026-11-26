import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';

/**
 * The editorial-direct migrations run the way a real upgrade runs them: a database at the previous schema holding old
 * papers and decisions, then `prisma migrate deploy`. Then the new database guards are attacked directly with SQL.
 * It uses its own PostgreSQL SCHEMA inside the test database, so it cannot disturb other tests.
 */
const API_DIR = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(API_DIR, 'prisma/migrations');
const SCHEMA = 'direct_publication_upgrade';
const NEW_MIGRATIONS = [
  '20261127090000_direct_publication_schema',
  '20261127090100_direct_publication_guards',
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

const run = (args: string[], environment: NodeJS.ProcessEnv = psqlEnv): string =>
  execFileSync('psql', [...psqlBase, '-d', database, '-A', '-t', '-F', '|', ...args], {
    env: environment,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
const sql = (statements: string): string => run(['-c', statements]);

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
    { cwd: API_DIR, env: { ...process.env, DATABASE_URL: prismaUrl }, stdio: 'pipe' },
  );
};

/** One old paper. `submitted` reviews gives a completed round with that many locked, submitted reviews. */
const seedPaper = (key: string, n: number, status: string, submitted: number | null) => {
  sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory","keywords","status","updatedAt")
       VALUES ('p-${key}','JRN-2021-00${10 + n}','author','Old paper ${key}','Abstract','CS','{}','${status}','2025-01-16 12:00:00+00')`);
  if (submitted === null) return;
  sql(`INSERT INTO "PaperVersion" ("id","paperId","versionNumber","manuscriptFileKey","blindedFileKey","fileSizeBytes","fileChecksum")
       VALUES ('v-${key}','p-${key}',1,'m/${key}','b/${key}',1,'x');
       INSERT INTO "ReviewRound" ("id","paperId","paperVersionId","status","targetDeadline")
       VALUES ('r-${key}','p-${key}','v-${key}','COMPLETED',now())`);
  for (let slot = 1; slot <= submitted; slot += 1) {
    sql(`INSERT INTO "ReviewAssignment" ("id","reviewRoundId","evaluatorId","slotNumber","status","deadlineAt")
         VALUES ('a-${key}-${slot}','r-${key}','evaluator-${slot}',${slot},'SUBMITTED',now());
         INSERT INTO "Review" ("id","assignmentId","recommendation","commentsForAuthor","isLocked")
         VALUES ('rv-${key}-${slot}','a-${key}-${slot}','ACCEPT','Fine.',true)`);
  }
};
const oldDecision = (key: string, type: string, at = '2025-02-01 10:00:00+00') =>
  sql(`INSERT INTO "EditorialDecision" ("id","paperId","reviewRoundId","editorId","decisionType","decisionLetter","renderedAt")
       VALUES ('d-${key}','p-${key}','r-${key}','admin','${type}','The original letter.','${at}')`);

const OLD_COLUMNS = {
  Paper: '"id","paperCode","title","status","updatedAt","currentVersion"',
  EditorialDecision:
    '"id","paperId","reviewRoundId","editorId","decisionType","decisionLetter","isCurrent","isOverride","renderedAt"',
  ReviewRound: '"id","paperId","status","isEditorOnly","completedAt"',
  ReviewAssignment: '"id","status","cancelledAt"',
  Review: '"id","recommendation","commentsForAuthor","isLocked","submittedAt"',
};
const untouched = () =>
  Object.entries(OLD_COLUMNS)
    .map(([table, columns]) => sql(`SELECT ${columns} FROM "${table}" ORDER BY "id"`))
    .join('\n===\n');

let before: string;

beforeAll(() => {
  expect(database).toMatch(/test/);
  run(['-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`], {
    ...psqlEnv,
    PGOPTIONS: '',
  });
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-publication-'));
  fs.mkdirSync(path.join(workDir, 'migrations'));
  fs.copyFileSync(path.join(API_DIR, 'prisma/schema.prisma'), path.join(workDir, 'schema.prisma'));
  fs.copyFileSync(
    path.join(MIGRATIONS, 'migration_lock.toml'),
    path.join(workDir, 'migrations/migration_lock.toml'),
  );
  deploy(
    fs
      .readdirSync(MIGRATIONS)
      .filter((name) => name < NEW_MIGRATIONS[0] && !name.endsWith('.toml'))
      .sort(),
  );
  for (const [id, role] of [
    ['author', 'AUTHOR'],
    ['admin', 'ADMIN'],
    ['evaluator-1', 'EVALUATOR'],
    ['evaluator-2', 'EVALUATOR'],
  ]) {
    sql(`INSERT INTO "User" ("id","email","passwordHash","role","updatedAt")
         VALUES ('${id}','${id}@example.test','x','${role}',now())`);
  }
  seedPaper('reviewed', 0, 'ACCEPTED', 2);
  oldDecision('reviewed', 'ACCEPT');
  seedPaper('onereview', 1, 'ACCEPTED', 1);
  oldDecision('onereview', 'ACCEPT');
  seedPaper('rejected', 2, 'ACCEPTED', 2);
  oldDecision('rejected', 'REJECT');
  seedPaper('published', 3, 'PUBLISHED', null);
  seedPaper('stranded', 4, 'IN_PRODUCTION', null);
  seedPaper('fresh', 5, 'SUBMITTED', null);
  before = untouched();
  deploy(NEW_MIGRATIONS);
}, 120_000);

afterAll(() => {
  run(['-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`], { ...psqlEnv, PGOPTIONS: '' });
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe('upgrading existing data', () => {
  it('changes no existing value', () => {
    expect(untouched()).toBe(before);
  });

  it('puts every paper and decision on the peer-review path, with no reason and no article type', () => {
    expect(sql(`SELECT "reviewPath", count(*) FROM "Paper" GROUP BY 1`)).toBe('PEER_REVIEWED|6');
    expect(sql(`SELECT "basis", count(*) FROM "EditorialDecision" GROUP BY 1`)).toBe(
      'PEER_REVIEW|3',
    );
    expect(
      sql(`SELECT count(*) FROM "Paper" WHERE "articleType" IS NOT NULL
           UNION ALL SELECT count(*) FROM "EditorialDecision" WHERE "directReason" IS NOT NULL`),
    ).toBe('0\n0');
  });

  it('passes the verification SQL that goes in the report, and lists papers lacking evidence', () => {
    const report = run(['-f', path.join(API_DIR, 'prisma/verify_direct_publication.sql')]);
    expect(report).toContain('papers on the peer-reviewed path|6');
    expect(report).toContain('papers on the editorial direct path|0');
    expect(report).toContain('decisions with basis PEER_REVIEW|3');
    expect(report).toContain('must be 0: decisions that contradict their basis|0');
    expect(report).toContain('check: in production without the evidence publication now needs|1');
    expect(report).toContain('JRN-2021-0014');
  });
});

describe('the database guards', () => {
  const enter = (key: string) =>
    sql(`UPDATE "Paper" SET "status" = 'IN_PRODUCTION' WHERE "id" = 'p-${key}'`);
  const direct = (key: string, columns: Partial<Record<string, string>> = {}) => {
    const values = {
      id: `'dd-${key}'`,
      paperId: `'p-${key}'`,
      editorId: `'admin'`,
      decisionType: `'ACCEPT'`,
      decisionLetter: `'Accepted by editorial decision.'`,
      basis: `'EDITORIAL_DIRECT'`,
      directReason: `'An invited editorial that needs no external review.'`,
      ...columns,
    };
    const names = Object.keys(values).map((c) => `"${c}"`);
    sql(`INSERT INTO "EditorialDecision" (${names}) VALUES (${Object.values(values)})`);
  };

  it('Rule 14 (a): needs an ACCEPT and a completed round with two submitted reviews', () => {
    expect(() => enter('onereview')).toThrow(/lacks the acceptance evidence/);
    expect(() => enter('rejected')).toThrow(/lacks the acceptance evidence/);
    expect(() => enter('reviewed')).not.toThrow();
    // a paper that reached production before the guard, without evidence, cannot be published
    expect(() =>
      sql(`UPDATE "Paper" SET "status" = 'PUBLISHED' WHERE "id" = 'p-stranded'`),
    ).toThrow(/lacks the acceptance evidence/);
  });

  it('refuses a direct decision that breaks the shape of one', () => {
    for (const bad of [
      { directReason: `'too short'` },
      { directReason: `'                              '` },
      { directReason: 'NULL' },
      { directReason: `repeat('x', 2001)` },
      { decisionType: `'REJECT'` },
    ]) {
      expect(() => direct('fresh', bad), JSON.stringify(bad)).toThrow(
        /chk_editorial_decision_basis/,
      );
    }
    // a peer-review decision still needs its round
    expect(() =>
      sql(`INSERT INTO "EditorialDecision" ("id","paperId","editorId","decisionType","decisionLetter")
           VALUES ('d-roundless','p-fresh','admin','ACCEPT','x')`),
    ).toThrow(/chk_editorial_decision_basis/);
  });

  it('does not let a paper be put on the direct path without a direct decision, or created on it', () => {
    expect(() =>
      sql(`UPDATE "Paper" SET "reviewPath" = 'EDITORIAL_DIRECT' WHERE "id" = 'p-fresh'`),
    ).toThrow(/has no editorial-direct decision/);
    expect(() =>
      sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory","keywords","reviewPath","updatedAt")
           VALUES ('p-born','JRN-2021-0099','author','t','a','CS','{}','EDITORIAL_DIRECT',now())`),
    ).toThrow(/cannot be created on the editorial direct path/);
    expect(() =>
      sql(`UPDATE "Paper" SET "reviewPath" = 'EDITORIAL_DIRECT' WHERE "id" = 'p-published'`),
    ).toThrow(/cannot change in production or after publication/);
  });

  it('Rule 14 (b): a direct decision opens the gate only on the direct path, and the path is then permanent', () => {
    direct('fresh');
    expect(() => direct('fresh', { id: `'dd-second'` })).toThrow(
      /idx_current_direct_decision_per_paper/,
    );
    sql(`UPDATE "Paper" SET "status" = 'ACCEPTED' WHERE "id" = 'p-fresh'`);
    // still marked peer reviewed: a direct decision is not peer-review evidence
    expect(() => enter('fresh')).toThrow(/lacks the acceptance evidence/);
    sql(`UPDATE "Paper" SET "reviewPath" = 'EDITORIAL_DIRECT' WHERE "id" = 'p-fresh'`);
    expect(() => enter('fresh')).not.toThrow();
    expect(() =>
      sql(`UPDATE "Paper" SET "reviewPath" = 'PEER_REVIEWED' WHERE "id" = 'p-fresh'`),
    ).toThrow(/cannot be changed/);
  });

  it('keeps decisions immutable, including the new columns', () => {
    for (const change of [
      `"directReason" = 'A different reason written afterwards.'`,
      `"basis" = 'PEER_REVIEW', "isCurrent" = false`,
      `"directReason" = 'Changed while retiring the decision.', "isCurrent" = false`,
    ]) {
      expect(
        () => sql(`UPDATE "EditorialDecision" SET ${change} WHERE "id" = 'dd-fresh'`),
        change,
      ).toThrow(/permanent and cannot be modified/);
    }
    expect(() => sql(`DELETE FROM "EditorialDecision" WHERE "id" = 'dd-fresh'`)).toThrow(
      /cannot be deleted/,
    );
    // the one permitted change still works for a decision with and without a round
    for (const id of ['dd-fresh', 'd-onereview']) {
      expect(() =>
        sql(`UPDATE "EditorialDecision" SET "isCurrent" = false WHERE "id" = '${id}'`),
      ).not.toThrow();
    }
  });
});
