import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { UserRole, VolumeStatus } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  createDraft,
  createUser,
  addCoAuthor,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { PapersService } from '../src/modules/papers/papers.service.js';
import { DEFAULT_JOURNAL_SLUG } from '../src/modules/journals/default-journal.js';

/**
 * Deterministic concurrency proof for the "submit vs. issue release" race (design §4.5, AGENTS.md §3.6
 * chunk 4): the same held-transaction + `pg_stat_activity` polling technique as
 * `conference-release-concurrency.test.ts`. `assertJournalSubmittableAtSubmit` locks the requested issue
 * `FOR UPDATE` before checking `releasedAt` — the same lock a real release holds — so a submit racing a
 * release is always serialized by Postgres, never a stale read.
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

describe('Submit vs. issue release — deterministic race (chunk 4)', () => {
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    author = await createUser({ role: UserRole.AUTHOR });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('a submit genuinely blocked on the issue lock sees the release and is cleanly refused, never a paper requesting a released issue', async () => {
    const journal = await prisma.journal.findUniqueOrThrow({
      where: { slug: DEFAULT_JOURNAL_SLUG },
    });
    const volume = await prisma.volume.create({
      data: { journalId: journal.id, number: 950, year: 2026, status: VolumeStatus.OPEN },
    });
    const issue = await prisma.issue.create({
      data: { journalId: journal.id, volumeId: volume.id, number: 950 },
    });

    const draft = await createDraft(author, { requestedIssueId: issue.id });
    await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('original'),
      blinded: await samplePdf('blinded'),
    });
    if (upload.status !== 201) {
      throw new Error(`upload failed: ${upload.status} ${JSON.stringify(upload.body)}`);
    }

    // Connection A: holds the SAME lock a real release holds on this issue, inside a real, uncommitted
    // transaction — simulating "release is genuinely in progress" without needing the full release gate.
    const release = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Issue" WHERE "id" = ${issue.id} FOR UPDATE`;
      await release.promise; // held open deliberately
      await tx.issue.update({
        where: { id: issue.id },
        data: { releasedAt: new Date(), status: 'RELEASED' },
      });
    });
    await new Promise((r) => setTimeout(r, 50));

    const submitPromise = PapersService.submitPaper(draft.id, author.id);
    let submitSettled = false;
    submitPromise.then(
      () => (submitSettled = true),
      () => (submitSettled = true),
    );

    await waitUntilBlockedOnLock('"Issue"');
    expect(submitSettled).toBe(false); // genuinely still waiting, not just slow

    release.resolve();
    await txA;

    await expect(submitPromise).rejects.toMatchObject({
      message: expect.stringContaining('released'),
    });

    const paper = await prisma.paper.findUniqueOrThrow({ where: { id: draft.id } });
    expect(paper.status).toBe('DRAFT'); // never submitted
    expect(paper.requestedIssueId).toBe(issue.id); // the request itself is untouched, just refused
  });
});
