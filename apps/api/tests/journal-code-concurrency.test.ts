import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser, type TestUser } from './helpers/factory.js';
import { JournalCodeService } from '../src/modules/journals/journal-code.service.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

/**
 * Multi-journal support, chunk 3 (docs/MULTI_JOURNAL_DESIGN.md §2.5; AGENTS.md §3.6): JournalCodeService's
 * per-journal advisory lock, proven deterministically — same technique as
 * `tests/conference-release-concurrency.test.ts`: a real, uncommitted transaction holds the advisory lock
 * open, and a bounded poll of `pg_stat_activity` confirms a second call is genuinely *blocked* on it before
 * the holder is let go. Nothing here depends on how fast either call happens to run.
 */

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function waitUntilBlockedOnLock(querySnippet: string, timeoutMs = 5000): Promise<void> {
  const pattern = `%${querySnippet}%`;
  const start = Date.now();
  for (;;) {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND query ILIKE ${pattern}`;
    if (Number(rows[0].n) > 0) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for a backend blocked on "${querySnippet}"`,
      );
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('JournalCodeService: per-journal advisory lock (deterministic)', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** A real Paper row with this code: generateCode only reflects what actually got committed with that code. */
  const insertPaperWithCode = (
    tx: { paper: { create: (args: unknown) => Promise<unknown> } },
    journalId: string,
    code: string,
  ) =>
    tx.paper.create({
      data: {
        journalId,
        paperCode: code,
        submittingUserId: author.id,
        title: `Code race paper ${code}`,
        abstract: 'Abstract for a code-generation concurrency test paper.',
        subjectCategory: 'Physics',
        keywords: [],
        status: 'DRAFT',
        currentVersion: 1,
      },
    });

  it('(a) two concurrent submissions to the SAME journal are serialised and get distinct sequential codes', async () => {
    const journal = await prisma.journal.create({
      data: { slug: 'code-race-journal-a', name: 'Code Race Journal A', shortName: 'CRJA' },
    });

    const release = deferred<void>();
    let codeA: string | undefined;
    const txA = prisma.$transaction(async (tx) => {
      codeA = await JournalCodeService.generateCode(tx, journal);
      await insertPaperWithCode(tx, journal.id, codeA);
      await release.promise; // held open deliberately, genuinely uncommitted
    });
    await new Promise((r) => setTimeout(r, 50)); // let A's advisory-lock statement reach Postgres first

    let codeB: string | undefined;
    const txBPromise = prisma.$transaction(async (tx) => {
      codeB = await JournalCodeService.generateCode(tx, journal);
      await insertPaperWithCode(tx, journal.id, codeB);
    });
    let bSettled = false;
    txBPromise.then(() => (bSettled = true));

    await waitUntilBlockedOnLock('pg_advisory_xact_lock');
    expect(bSettled).toBe(false); // B is genuinely blocked on A's open advisory lock, not just slow

    release.resolve();
    await txA;
    await txBPromise;

    expect(codeA).toBeDefined();
    expect(codeB).toBeDefined();
    expect(codeA).not.toBe(codeB);
    const year = new Date().getFullYear();
    expect([codeA, codeB].sort()).toEqual([`CRJA-${year}-0001`, `CRJA-${year}-0002`]);
  });

  it('(b) concurrent submissions to TWO different journals do not block each other, each starting at 0001', async () => {
    const journalX = await prisma.journal.create({
      data: { slug: 'code-race-journal-x', name: 'Code Race Journal X', shortName: 'CRJX' },
    });
    const journalY = await prisma.journal.create({
      data: { slug: 'code-race-journal-y', name: 'Code Race Journal Y', shortName: 'CRJY' },
    });

    const release = deferred<void>();
    let codeX: string | undefined;
    const txX = prisma.$transaction(async (tx) => {
      codeX = await JournalCodeService.generateCode(tx, journalX);
      await release.promise;
    });
    await new Promise((r) => setTimeout(r, 50));

    // Journal Y's generation must NOT need to wait for journal X's held lock: it should complete on its own,
    // well before X's lock is ever released.
    let codeY: string | undefined;
    const txYPromise = prisma.$transaction(async (tx) => {
      codeY = await JournalCodeService.generateCode(tx, journalY);
    });
    await txYPromise; // if this hung waiting on X's lock, the test's own timeout would fail it here

    expect(codeY).toBe(`CRJY-${new Date().getFullYear()}-0001`);

    release.resolve();
    await txX;
    expect(codeX).toBe(`CRJX-${new Date().getFullYear()}-0001`);
  });

  it('(c) the default journal still produces JRN-<year>-<next>, unaffected by any other journal', async () => {
    const defaultJournal = await prisma.journal.findUniqueOrThrow({
      where: { slug: DEFAULT_JOURNAL_SLUG },
    });
    const year = new Date().getFullYear();
    const existing = await prisma.paper.count({
      where: { journalId: defaultJournal.id, paperCode: { startsWith: `JRN-${year}-` } },
    });
    const code = await prisma.$transaction((tx) =>
      JournalCodeService.generateCode(tx, defaultJournal),
    );
    expect(code).toBe(`JRN-${year}-${String(existing + 1).padStart(4, '0')}`);
  });
});
