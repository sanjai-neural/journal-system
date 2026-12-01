import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReleaseEmailStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import {
  closeSubmissions,
  conferenceWithPC,
  recordConferenceDecision,
  releasedConferenceDecisionEmail,
  startReview,
  submittedAndScreened,
  toDecisionPending,
} from './helpers/conference-factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { ConferenceReleaseService } from '../src/modules/conferences/conference-release.service.js';
import { sendPendingConferenceDecisionEmails } from '../src/modules/conferences/conference-release-email.service.js';

/**
 * C3c close-out item 1: deterministic concurrency proofs, same technique as
 * `reminders.test.ts`'s "AuditService.claim is atomic under a real, deterministic race" — a real,
 * uncommitted database transaction holds a row lock open, and a bounded poll of `pg_stat_activity`
 * confirms the system under test is genuinely *waiting* on that lock (not just "probably slow enough"),
 * before the holder is let go. Nothing here depends on how fast any call happens to run.
 */

/** Resolves externally — lets a test hold one side of a real race open while it inspects the other. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Bounded poll of pg_stat_activity: waits until some backend is genuinely blocked waiting for a lock
 * whose query text matches `querySnippet`, or throws after `timeoutMs`. Never a blind sleep: this is the
 * authoritative source for "is anything actually waiting right now," re-checked every 25ms. */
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

describe('1a. Release vs. a concurrent decision change — the paper lock (deterministic)', () => {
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

  it('a decision replaced while release is genuinely blocked on the paper lock releases the NEW outcome, never a stale one', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'lockrace');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'lockrace');
    const original = await recordConferenceDecision(admin, paper.id, 'ACCEPT');
    await stepUpAdmin(admin);

    // Connection A: holds the SAME row release will need, inside a real, uncommitted transaction.
    const release = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
      await release.promise; // held open deliberately
      // While still holding the lock: replace the decision with the OPPOSITE outcome.
      await tx.conferenceDecision.update({
        where: { id: original.id },
        data: { isCurrent: false },
      });
      await tx.conferenceDecision.create({
        data: {
          paperId: paper.id,
          conferenceId: conference.id,
          reviewRoundId: (await tx.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } }))
            .id,
          decidedById: admin.id,
          outcome: 'REJECT',
          decisionLetter: 'x'.repeat(25),
          isCurrent: true,
          isOverride: true,
          previousDecisionId: original.id,
          overrideReason:
            'A conflicting late-breaking concern was raised after the original decision.',
        },
      });
    });

    // Release starts only once A's lock is confirmed held (the 50ms gap in the reminders.test.ts
    // precedent exists for the same reason: give A's statement time to actually reach Postgres first).
    await new Promise((r) => setTimeout(r, 50));
    const releasePromise = ConferenceReleaseService.release(conference.id, started.version, admin);
    let releaseSettled = false;
    releasePromise.then(
      () => (releaseSettled = true),
      () => (releaseSettled = true),
    );

    await waitUntilBlockedOnLock('FOR UPDATE');
    expect(releaseSettled).toBe(false); // genuinely still waiting, not just slow

    release.resolve();
    await txA;
    const result = await releasePromise;

    expect(result).toEqual({ released: 1, accepted: 0, rejected: 1 });
    const finalPaper = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
    expect(finalPaper.status).toBe('REJECTED'); // never ACCEPTED with a current REJECT, or vice versa
    const finalDecision = await prisma.conferenceDecision.findFirstOrThrow({
      where: { paperId: paper.id, isCurrent: true },
    });
    expect(finalDecision.outcome).toBe('REJECT');
    expect(finalDecision.releasedAt).not.toBeNull();
    const staleDecision = await prisma.conferenceDecision.findUniqueOrThrow({
      where: { id: original.id },
    });
    expect(staleDecision.releasedAt).toBeNull(); // the stale ACCEPT was never the one released
  });

  it('a paper moved to WITHDRAWAL_REQUESTED while release is blocked on its lock makes release refuse and release nothing', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'lockwd');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'lockwd');
    await recordConferenceDecision(admin, paper.id, 'ACCEPT');
    await stepUpAdmin(admin);

    const release = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
      await release.promise;
      await tx.$executeRaw`UPDATE "Paper" SET "status" = 'WITHDRAWAL_REQUESTED', "statusBeforeWithdrawal" = 'DECISION_PENDING' WHERE "id" = ${paper.id}`;
    });
    await new Promise((r) => setTimeout(r, 50));

    const releasePromise = ConferenceReleaseService.release(conference.id, started.version, admin);
    let releaseSettled = false;
    releasePromise.catch(() => undefined).then(() => (releaseSettled = true));

    await waitUntilBlockedOnLock('FOR UPDATE');
    expect(releaseSettled).toBe(false);

    release.resolve();
    await txA;
    await expect(releasePromise).rejects.toMatchObject({
      message: expect.stringContaining('cannot be released yet'),
    });

    const finalPaper = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
    expect(finalPaper.status).toBe('WITHDRAWAL_REQUESTED'); // release touched nothing
    const decision = await prisma.conferenceDecision.findFirstOrThrow({
      where: { paperId: paper.id, isCurrent: true },
    });
    expect(decision.releasedAt).toBeNull();
    expect(
      (await prisma.conference.findUniqueOrThrow({ where: { id: conference.id } })).status,
    ).toBe('IN_REVIEW');
  });
});

describe('1b. Outbox claim under contention — the claimedAt guard (deterministic)', () => {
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

  it('a second sender genuinely blocked on the first, uncommitted claim loses once it commits — never both send', async () => {
    const row = await releasedConferenceDecisionEmail(admin, author, 'claimrace');
    // Put it back to a fresh, unclaimed PENDING state, as if two senders are about to race on it.
    await prisma.conferenceDecisionEmail.update({
      where: { id: row.id },
      data: { status: ReleaseEmailStatus.PENDING, claimedAt: null, sentAt: null, attempts: 0 },
    });

    const release = deferred<void>();
    let aClaimCount: number | undefined;
    const txA = prisma.$transaction(async (tx) => {
      const claim = await tx.conferenceDecisionEmail.updateMany({
        where: { id: row.id, claimedAt: null },
        data: { claimedAt: new Date() },
      });
      aClaimCount = claim.count;
      await release.promise; // "sender A" has claimed but not yet committed — exactly a crash-mid-send shape
    });
    await new Promise((r) => setTimeout(r, 50));

    // "Sender B": the real production function, over the same conference.
    const sendBPromise = sendPendingConferenceDecisionEmails();
    let bSettled = false;
    sendBPromise.then(() => (bSettled = true));

    await waitUntilBlockedOnLock('"ConferenceDecisionEmail"');
    expect(bSettled).toBe(false);

    release.resolve();
    await txA;
    const bResult = await sendBPromise;

    expect(aClaimCount).toBe(1);
    expect(bResult).toEqual({ sent: 0, failed: 0 }); // B's conditional claim matched 0 rows once A committed
    const final = await prisma.conferenceDecisionEmail.findUniqueOrThrow({ where: { id: row.id } });
    expect(final.status).toBe('PENDING'); // A only claimed (never sent); B never got to try
    expect(final.attempts).toBe(0);
  });

  it('two full concurrent sends over the same two PENDING rows each send exactly once', async () => {
    const row1 = await releasedConferenceDecisionEmail(admin, author, 'tworace1');
    const row2 = await releasedConferenceDecisionEmail(admin, author, 'tworace2');
    for (const row of [row1, row2]) {
      await prisma.conferenceDecisionEmail.update({
        where: { id: row.id },
        data: { status: ReleaseEmailStatus.PENDING, claimedAt: null, sentAt: null, attempts: 0 },
      });
    }

    const [r1, r2] = await Promise.all([
      sendPendingConferenceDecisionEmails(),
      sendPendingConferenceDecisionEmails(),
    ]);
    const totalSent = r1.sent + r2.sent;
    expect(totalSent).toBe(2); // exactly one send per row, however the two calls split the work
    for (const row of [row1, row2]) {
      const final = await prisma.conferenceDecisionEmail.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(final.status).toBe('SENT');
      expect(final.attempts).toBe(1);
    }
  });
});
