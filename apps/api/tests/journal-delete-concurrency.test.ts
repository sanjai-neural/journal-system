import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { JournalsService } from '../src/modules/journals/journals.service.js';

/**
 * Chunk-3 follow-up (AGENTS.md §3.6): JournalsService.remove()'s pre-lock paper/volume count was a
 * TOCTOU race — a Paper could be inserted, referencing the journal, in the window between that count and
 * the journal row's lock, letting a stale "empty" count slip a referenced journal through to the delete,
 * which would then fail closed only as a raw 500 from the FK RESTRICT constraint. The fix re-checks the
 * count authoritatively after the lock is held. Same deterministic technique as
 * `conference-release-concurrency.test.ts`.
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

describe('Journal delete vs. a concurrent paper insert — deterministic race (chunk 3 follow-up)', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(admin);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('a delete genuinely blocked on the journal lock re-checks after the lock and refuses cleanly (409), never a raw 500', async () => {
    const journal = await prisma.journal.create({
      data: { slug: 'delete-race-journal', name: 'Delete Race Journal', shortName: 'DRJ' },
    });

    // Connection A: holds the journal row lock open, inside a real, uncommitted transaction — exactly
    // what inserting a new Paper referencing this journal would also need (Postgres takes a FOR KEY SHARE
    // lock on the referenced row for the FK check), simulating the race window directly.
    const proceed = deferred<void>();
    let paperId: string | undefined;
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Journal" WHERE "id" = ${journal.id} FOR UPDATE`;
      await proceed.promise; // held open deliberately, simulating "remove() is mid-flight"
      const author = await tx.user.findFirstOrThrow({ where: { role: UserRole.AUTHOR } });
      const created = await tx.paper.create({
        data: {
          submittingUserId: author.id,
          paperCode: `DRJ-2026-${Math.floor(Math.random() * 9000 + 1000)}`,
          title: 'A Paper Inserted While The Journal Delete Is Mid-Flight',
          abstract: 'x'.repeat(60),
          subjectCategory: 'Testing',
          keywords: ['race'],
          journalId: journal.id,
        },
      });
      paperId = created.id;
    });

    // Needs at least one AUTHOR row to exist for the FK on submittingUserId.
    await createUser({ role: UserRole.AUTHOR });
    await new Promise((r) => setTimeout(r, 50));

    const removePromise = JournalsService.remove(journal.id, journal.version, admin);
    let removeSettled = false;
    removePromise.then(
      () => (removeSettled = true),
      () => (removeSettled = true),
    );

    await waitUntilBlockedOnLock('"Journal"');
    expect(removeSettled).toBe(false); // genuinely still waiting, not just slow

    proceed.resolve();
    await txA;

    // remove() must now see the paper that txA committed, and refuse cleanly — never a raw DB 500.
    await expect(removePromise).rejects.toMatchObject({
      statusCode: 409,
      code: 'JOURNAL_NOT_EMPTY',
    });

    const stillExists = await prisma.journal.findUnique({ where: { id: journal.id } });
    expect(stillExists).not.toBeNull();
    expect(await prisma.paper.findUnique({ where: { id: paperId! } })).not.toBeNull();
  });
});
