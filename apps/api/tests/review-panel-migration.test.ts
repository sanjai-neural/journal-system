import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';

/**
 * Evaluator continuity, chunk 1 (docs/EVALUATOR_CONTINUITY_DESIGN.md §2, §10.1). Run the way a real upgrade
 * runs it: a database at the previous schema holding real pre-existing rounds/assignments, then
 * `prisma migrate deploy`, then the backfill script (`scripts/backfill-review-panel.ts`) run for real against
 * this isolated schema — never against journal_db. Then the new guards are attacked directly with SQL. Uses
 * its own PostgreSQL SCHEMA inside the test database, so it cannot disturb other tests.
 */
const API_DIR = path.resolve(__dirname, '..');
const MIGRATIONS = path.join(API_DIR, 'prisma/migrations');
const SCHEMA = 'review_panel_continuity';
const NEW_MIGRATIONS = [
  '20261208094500_decision_basis_admin_terminated',
  '20261208095000_review_panel_continuity',
  '20261208100000_review_round_cap_excludes_cancelled',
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
    stdio: 'pipe',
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
    { cwd: API_DIR, env: { ...process.env, DATABASE_URL: prismaUrl }, stdio: 'pipe' },
  );
};

const runBackfill = (...args: string[]): string =>
  execFileSync('npx', ['tsx', 'scripts/backfill-review-panel.ts', ...args], {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: prismaUrl },
    encoding: 'utf8',
    stdio: 'pipe',
  });

/** One PaperVersion + however many ReviewRounds/ReviewAssignments a paper needs, all via raw SQL (pre-migration). */
const seedVersion = (paperId: string) =>
  sql(`INSERT INTO "PaperVersion" ("id","paperId","versionNumber","manuscriptFileKey","blindedFileKey","fileSizeBytes","fileChecksum")
       VALUES ('v-${paperId}','${paperId}',1,'m/${paperId}','b/${paperId}',1,'x')`);
const seedRound = (
  id: string,
  paperId: string,
  roundNumber: number,
  status: string,
  isEditorOnly = false,
) =>
  sql(`INSERT INTO "ReviewRound" ("id","paperId","paperVersionId","roundNumber","status","isEditorOnly","targetDeadline")
       VALUES ('${id}','${paperId}','v-${paperId}',${roundNumber},'${status}',${isEditorOnly},now())`);
const seedAssignment = (
  id: string,
  roundId: string,
  evaluatorId: string,
  slotNumber: number,
  status: string,
  respondedAt: string | null,
) =>
  sql(`INSERT INTO "ReviewAssignment" ("id","reviewRoundId","evaluatorId","slotNumber","status","respondedAt","deadlineAt")
       VALUES ('${id}','${roundId}','${evaluatorId}',${slotNumber},'${status}',
               ${respondedAt ? `'${respondedAt}'` : 'NULL'},now())`);
const seedReview = (id: string, assignmentId: string) =>
  sql(`INSERT INTO "Review" ("id","assignmentId","recommendation","commentsForAuthor","isLocked")
       VALUES ('${id}','${assignmentId}','ACCEPT','Fine.',true)`);

const activePanel = (paperId: string) =>
  sql(`SELECT "slotNumber","evaluatorId","establishedInRoundId" FROM "ReviewPanelMember"
       WHERE "paperId" = '${paperId}' AND "replacedAt" IS NULL ORDER BY "slotNumber"`);
const allPanel = () =>
  sql(`SELECT "paperId","slotNumber","evaluatorId","establishedInRoundId","replacedAt"
       FROM "ReviewPanelMember" ORDER BY "paperId","slotNumber"`);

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
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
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

  sql(`INSERT INTO "User" ("id","email","passwordHash","role","updatedAt") VALUES
       ('rp-admin','rp.admin@example.test','x','ADMIN',now()),
       ('rp-author','rp.author@example.test','x','AUTHOR',now()),
       ('rp-ev1','rp.ev1@example.test','x','EVALUATOR',now()),
       ('rp-ev2','rp.ev2@example.test','x','EVALUATOR',now()),
       ('rp-ev3','rp.ev3@example.test','x','EVALUATOR',now()),
       ('rp-ev4','rp.ev4@example.test','x','EVALUATOR',now())`);
  sql(`INSERT INTO "Journal" ("id","slug","name","shortName","updatedAt")
       VALUES ('rp-journal','rp-journal-slug','RP Test Journal','RPJ',now())`);
  sql(`INSERT INTO "Conference" ("id","slug","name","acronym","editionYear","description","contactEmail",
                                  "timezone","submissionDeadline","status","createdById","updatedAt")
       VALUES ('rp-conf','rp-conf-slug','RP Test Conference','RPTC',2026,'A test conference.',
               'conf@example.test','UTC','2026-01-01 00:00:00+00','DRAFT','rp-admin',now())`);
  sql(
    `INSERT INTO "ConferenceTrack" ("id","conferenceId","name") VALUES ('rp-track','rp-conf','Main Track')`,
  );

  const journalPaper = (id: string, code: string) =>
    sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory",
                               "keywords","status","journalId","updatedAt")
         VALUES ('${id}','${code}','rp-author','Paper ${id}','Abstract','CS','{}','UNDER_REVIEW','rp-journal',now())`);

  // Two committed slots: backfill must create both panel rows from this one round.
  journalPaper('p-two', 'JRN-2026-9001');
  seedVersion('p-two');
  seedRound('r-two-1', 'p-two', 1, 'COMPLETED');
  seedAssignment('a-two-1', 'r-two-1', 'rp-ev1', 1, 'ACCEPTED', '2026-11-29 10:00:00+00');
  seedAssignment('a-two-2', 'r-two-1', 'rp-ev2', 2, 'SUBMITTED', '2026-11-29 11:00:00+00');
  seedReview('rv-two-2', 'a-two-2');

  // One committed slot, one declined: backfill creates exactly one panel row.
  journalPaper('p-one', 'JRN-2026-9002');
  seedVersion('p-one');
  seedRound('r-one-1', 'p-one', 1, 'COMPLETED');
  seedAssignment('a-one-1', 'r-one-1', 'rp-ev3', 1, 'SUBMITTED', '2026-11-29 12:00:00+00');
  seedReview('rv-one-1', 'a-one-1');
  sql(`INSERT INTO "ReviewAssignment" ("id","reviewRoundId","evaluatorId","slotNumber","status","declineReason","deadlineAt")
       VALUES ('a-one-2','r-one-1','rp-ev4',2,'DECLINED','Conflict of interest.',now())`);

  // Zero committed slots (both still invited): backfill creates nothing for this paper.
  journalPaper('p-zero', 'JRN-2026-9003');
  seedVersion('p-zero');
  seedRound('r-zero-1', 'p-zero', 1, 'PENDING');
  seedAssignment('a-zero-1', 'r-zero-1', 'rp-ev1', 1, 'INVITED', null);
  seedAssignment('a-zero-2', 'r-zero-1', 'rp-ev2', 2, 'INVITED', null);

  // A later round that was cancelled before anyone committed: backfill must still pick round 1, not round 2.
  journalPaper('p-cancel', 'JRN-2026-9004');
  seedVersion('p-cancel');
  seedRound('r-cancel-1', 'p-cancel', 1, 'COMPLETED');
  seedAssignment('a-cancel-1', 'r-cancel-1', 'rp-ev1', 1, 'SUBMITTED', '2026-11-29 13:00:00+00');
  seedAssignment('a-cancel-2', 'r-cancel-1', 'rp-ev2', 2, 'SUBMITTED', '2026-11-29 13:30:00+00');
  seedRound('r-cancel-2', 'p-cancel', 2, 'CANCELLED');

  // A conference paper with two committed slots: backfill must skip it unconditionally.
  sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","keywords","status",
                            "submissionTarget","conferenceId","trackId","updatedAt")
       VALUES ('p-conf','RPTC2026-001','rp-author','Conference paper','Abstract','{}','UNDER_REVIEW',
               'CONFERENCE','rp-conf','rp-track',now())`);
  seedVersion('p-conf');
  seedRound('r-conf-1', 'p-conf', 1, 'COMPLETED');
  seedAssignment('a-conf-1', 'r-conf-1', 'rp-ev1', 1, 'SUBMITTED', '2026-11-29 14:00:00+00');
  seedAssignment('a-conf-2', 'r-conf-1', 'rp-ev2', 2, 'SUBMITTED', '2026-11-29 14:30:00+00');

  // 2. the upgrade
  deploy(NEW_MIGRATIONS);
}, 120_000);

afterAll(() => {
  execFileSync(
    'psql',
    [...psqlBase, '-d', database, '-c', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`],
    { env: { ...psqlEnv, PGOPTIONS: '' }, stdio: 'pipe' },
  );
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe('Review.readyToPublish on rows that existed before the migration', () => {
  it('is NULL (never backfilled — a historical review genuinely was never asked)', () => {
    expect(sql(`SELECT "id" FROM "Review" WHERE "readyToPublish" IS NOT NULL`)).toBe('');
    expect(sql(`SELECT count(*) FROM "Review"`)).toBe('2');
  });
});

describe('backfill-review-panel.ts, run for real against this upgraded schema', () => {
  it('dry-run prints the plan and writes nothing', () => {
    const output = runBackfill('--dry-run');
    expect(output).toContain('[dry run]');
    expect(output).toContain('JRN-2026-9001'); // p-two
    expect(output).toContain('JRN-2026-9002'); // p-one
    expect(output).not.toContain('JRN-2026-9003'); // p-zero
    expect(output).not.toContain('RPTC2026-001'); // p-conf
    expect(allPanel()).toBe('');
  });

  it('picks the latest round with a committed assignment, for each committed slot, skipping vacant slots', () => {
    runBackfill();
    expect(activePanel('p-two')).toBe('1|rp-ev1|r-two-1\n2|rp-ev2|r-two-1');
    expect(activePanel('p-one')).toBe('1|rp-ev3|r-one-1'); // slot 2 stays vacant
  });

  it('creates no panel row for a paper with zero committed slots', () => {
    expect(activePanel('p-zero')).toBe('');
  });

  it('picks the round that actually has a committed assignment, not merely the latest round', () => {
    expect(activePanel('p-cancel')).toBe('1|rp-ev1|r-cancel-1\n2|rp-ev2|r-cancel-1');
  });

  it('skips a conference paper unconditionally, even with two committed slots', () => {
    expect(activePanel('p-conf')).toBe('');
  });

  it('is idempotent: running it again inserts nothing further', () => {
    const before = allPanel();
    const output = runBackfill();
    expect(output).toContain('Nothing to backfill');
    expect(allPanel()).toBe(before);
  });
});

describe('guard trigger: ReviewPanelMember is permanent history', () => {
  const close = (id: string, by = 'rp-admin', reason = 'Evaluator replaced at accept time.') =>
    sql(
      `UPDATE "ReviewPanelMember" SET "replacedAt" = now(), "replacedById" = '${by}', "replaceReason" = '${reason}' WHERE "id" = '${id}'`,
    );

  it('slotNumber must be 1 or 2', () => {
    expect(() =>
      sql(`INSERT INTO "ReviewPanelMember" ("id","paperId","slotNumber","evaluatorId","establishedInRoundId")
           VALUES ('pm-badslot','p-two',3,'rp-ev1','r-two-1')`),
    ).toThrow(/chk_panel_slot_number/);
  });

  it('replacedAt and replaceReason must be set together, or neither', () => {
    expect(() =>
      sql(`INSERT INTO "ReviewPanelMember" ("id","paperId","slotNumber","evaluatorId","establishedInRoundId","replacedAt")
           VALUES ('pm-badclose','p-one',2,'rp-ev4','r-one-1',now())`),
    ).toThrow(/chk_panel_replace_consistent/);
  });

  it('at most one active row per paper+slot (the partial unique index)', () => {
    expect(() =>
      sql(`INSERT INTO "ReviewPanelMember" ("id","paperId","slotNumber","evaluatorId","establishedInRoundId")
           VALUES ('pm-dupe','p-two',1,'rp-ev3','r-two-1')`),
    ).toThrow(/idx_current_panel_member_per_slot/);
  });

  it('cannot be deleted', () => {
    const [id] = sql(
      `SELECT "id" FROM "ReviewPanelMember" WHERE "paperId" = 'p-two' AND "slotNumber" = 1`,
    ).split('|');
    expect(() => sql(`DELETE FROM "ReviewPanelMember" WHERE "id" = '${id}'`)).toThrow(
      /cannot be deleted/,
    );
  });

  it('an UPDATE may never touch evaluatorId, paperId, slotNumber, assignedAt or establishedInRoundId', () => {
    const [id] = sql(
      `SELECT "id" FROM "ReviewPanelMember" WHERE "paperId" = 'p-two' AND "slotNumber" = 1`,
    ).split('|');
    expect(() =>
      sql(
        `UPDATE "ReviewPanelMember" SET "evaluatorId" = 'rp-ev3', "replacedAt" = now(), "replaceReason" = 'x' WHERE "id" = '${id}'`,
      ),
    ).toThrow(/Only replacedAt, replacedById and replaceReason may change/);
  });

  it('an UPDATE on an active row must close it, never leave it active', () => {
    const [id] = sql(
      `SELECT "id" FROM "ReviewPanelMember" WHERE "paperId" = 'p-two' AND "slotNumber" = 1`,
    ).split('|');
    expect(() =>
      sql(`UPDATE "ReviewPanelMember" SET "replaceReason" = 'noop' WHERE "id" = '${id}'`),
    ).toThrow(/must close it/);
  });

  it('the one allowed update closes an active row exactly once', () => {
    const [id] = sql(
      `SELECT "id" FROM "ReviewPanelMember" WHERE "paperId" = 'p-two' AND "slotNumber" = 1`,
    ).split('|');
    expect(() => close(id)).not.toThrow();
    expect(() => close(id)).toThrow(/already closed/);
  });

  it('a new active row for the same slot is allowed once the old one is closed', () => {
    expect(() =>
      sql(`INSERT INTO "ReviewPanelMember" ("id","paperId","slotNumber","evaluatorId","establishedInRoundId")
           VALUES ('pm-replacement','p-two',1,'rp-ev3','r-two-1')`),
    ).not.toThrow();
    expect(activePanel('p-two')).toBe('1|rp-ev3|r-two-1\n2|rp-ev2|r-two-1');
  });
});

describe('chk_editorial_decision_basis, widened for ADMIN_TERMINATED', () => {
  const terminated = (
    id: string,
    paperId: string,
    columns: Partial<Record<string, string>> = {},
  ) => {
    const values = {
      id: `'${id}'`,
      paperId: `'${paperId}'`,
      editorId: `'rp-admin'`,
      basis: `'ADMIN_TERMINATED'`,
      decisionType: `'REJECT'`,
      decisionLetter: `'The paper was ended by the editor.'`,
      directReason: `'Both evaluators withdrew and no replacement could be found.'`,
      ...columns,
    };
    const names = Object.keys(values).map((c) => `"${c}"`);
    sql(`INSERT INTO "EditorialDecision" (${names}) VALUES (${Object.values(values)})`);
  };

  it('accepts a valid admin-terminated decision, with or without a round', () => {
    expect(() => terminated('d-term-1', 'p-zero')).not.toThrow();
    expect(() => terminated('d-term-2', 'p-one', { reviewRoundId: `'r-one-1'` })).not.toThrow();
  });

  it('rejects a reason shorter than 25 characters', () => {
    expect(() => terminated('d-term-bad1', 'p-cancel', { directReason: `'too short'` })).toThrow(
      /chk_editorial_decision_basis/,
    );
  });

  it('rejects any decisionType other than REJECT', () => {
    expect(() => terminated('d-term-bad2', 'p-cancel', { decisionType: `'ACCEPT'` })).toThrow(
      /chk_editorial_decision_basis/,
    );
  });

  it('rejects a NULL reason', () => {
    expect(() => terminated('d-term-bad3', 'p-cancel', { directReason: 'NULL' })).toThrow(
      /chk_editorial_decision_basis/,
    );
  });
});

describe('trg_guard_review_round_cap: a JOURNAL paper may not open a 4th REAL round', () => {
  const freshPaper = (id: string, code: string, target: 'JOURNAL' | 'CONFERENCE') =>
    target === 'JOURNAL'
      ? sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","subjectCategory",
                                   "keywords","status","journalId","updatedAt")
             VALUES ('${id}','${code}','rp-author','Paper ${id}','Abstract','CS','{}','UNDER_REVIEW','rp-journal',now())`)
      : sql(`INSERT INTO "Paper" ("id","paperCode","submittingUserId","title","abstract","keywords","status",
                                   "submissionTarget","conferenceId","trackId","updatedAt")
             VALUES ('${id}','${code}','rp-author','Paper ${id}','Abstract','{}','UNDER_REVIEW',
                     'CONFERENCE','rp-conf','rp-track',now())`);

  it('counts real rounds, never roundNumber: an editor-only round does not inflate or block the count', () => {
    freshPaper('p-cap', 'JRN-2026-9100', 'JOURNAL');
    seedVersion('p-cap');
    seedRound('r-cap-1', 'p-cap', 1, 'COMPLETED', false); // real round 1
    seedRound('r-cap-2', 'p-cap', 2, 'COMPLETED', true); // editor-only — never counted
    seedRound('r-cap-3', 'p-cap', 3, 'COMPLETED', false); // real round 2
    // a 3rd real round (roundNumber 4 on this paper) is still allowed
    expect(() => seedRound('r-cap-4', 'p-cap', 4, 'PENDING', false)).not.toThrow();
    // a 4th real round is refused
    expect(() => seedRound('r-cap-5', 'p-cap', 5, 'PENDING', false)).toThrow(
      /4th REAL review round/,
    );
    // another editor-only round is still unaffected by the cap already being hit
    expect(() => seedRound('r-cap-6', 'p-cap', 6, 'PENDING', true)).not.toThrow();
  });

  it('leaves a CONFERENCE paper unaffected by the cap', () => {
    freshPaper('p-conf-cap', 'RPTC2026-100', 'CONFERENCE');
    seedVersion('p-conf-cap');
    for (const n of [1, 2, 3, 4]) {
      expect(() => seedRound(`r-confcap-${n}`, 'p-conf-cap', n, 'PENDING', false)).not.toThrow();
    }
  });

  it('does not count a CANCELLED real round (chunk 2, Stage 0): a cancelled round never produced reviews, so it does not consume one of the 3 chances', () => {
    freshPaper('p-cap-cancel', 'JRN-2026-9101', 'JOURNAL');
    seedVersion('p-cap-cancel');
    seedRound('r-cc-1', 'p-cap-cancel', 1, 'COMPLETED', false); // real round 1
    seedRound('r-cc-2', 'p-cap-cancel', 2, 'CANCELLED', false); // real but cancelled — must not count
    seedRound('r-cc-3', 'p-cap-cancel', 3, 'COMPLETED', false); // real round 2 (non-cancelled)
    // a 3rd non-cancelled real round is still allowed, even though this is the paper's 4th round by number
    expect(() => seedRound('r-cc-4', 'p-cap-cancel', 4, 'PENDING', false)).not.toThrow();
    // a 4th non-cancelled real round is refused
    expect(() => seedRound('r-cc-5', 'p-cap-cancel', 5, 'PENDING', false)).toThrow(
      /4th REAL review round/,
    );
  });
});
