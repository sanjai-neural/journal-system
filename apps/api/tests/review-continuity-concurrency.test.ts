import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, PaperStatus, RoundStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  continueWithPanel,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { reviewBody, DECISION_LETTER, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';

/**
 * Evaluator continuity concurrency (docs/EVALUATOR_CONTINUITY_DESIGN.md §7): every transaction this
 * design adds locks `Paper` first, exactly like `assignEvaluators`/`DirectPublishService`, so a race is
 * always serialized by Postgres — never a stale read, never corrupted state. Same held-transaction +
 * `pg_stat_activity` polling technique as `journal-submission-concurrency.test.ts`.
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

const submitReview = (evaluator: TestUser, assignmentId: string, body: Record<string, unknown>) =>
  api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
    .set('Authorization', evaluator.auth)
    .send(body);

const decide = (admin: TestUser, paperId: string, decisionType: string) =>
  api()
    .post(`/api/v1/admin/papers/${paperId}/decisions`)
    .set('Authorization', admin.auth)
    .send({ decisionType, decisionLetter: DECISION_LETTER });

const revisionRequest = async (author: TestUser, paperId: string) => {
  const unique = Math.random().toString(36).slice(2);
  return api()
    .post(`/api/v1/papers/${paperId}/revisions`)
    .set('Authorization', author.auth)
    .attach('manuscript', await samplePdf(`conc-original-${unique}`), 'revised.pdf')
    .attach('blindedManuscript', await samplePdf(`conc-blinded-${unique}`), 'revised-blinded.pdf')
    .attach('rebuttalLetter', await samplePdf(`conc-response-${unique}`), 'response.pdf')
    .field('changeSummary', 'Addressed every reviewer comment in the resubmission.')
    .field('blindedConfirmed', 'true');
};

/** A paper at REVISION_SUBMITTED with a bootstrapped e1/e2 panel, ready for a round-2 continuity race. */
async function paperReadyForRound2(ctx: FlowActors, title: string) {
  const paper = await submitPaperViaApi(ctx.author, { title });
  await screenPaper(ctx.admin, paper.id);
  const assign = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
  const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(ctx.e1, s1.assignmentId);
  await acceptAssignment(ctx.e2, s2.assignmentId);
  await submitReview(ctx.e1, s1.assignmentId, reviewBody('ACCEPT', 'CR1'));
  await submitReview(ctx.e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'CR2'));
  await decide(ctx.admin, paper.id, 'MINOR_REVISION');
  await revisionRequest(ctx.author, paper.id);
  return paper;
}

const endReview = (paperId: string, admin: TestUser, reason: string) =>
  api()
    .post(`/api/v1/admin/papers/${paperId}/decisions/end`)
    .set('X-Requested-With', 'XMLHttpRequest')
    .set('Authorization', admin.auth)
    .send({ reason, expectedUpdatedAt: new Date().toISOString() });

describe('evaluator continuity — deterministic races (design §7)', () => {
  let ctx: FlowActors;

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
      e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
    };
    const { stepUpAdmin } = await import('./helpers/two-factor.js');
    await stepUpAdmin(ctx.admin);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('continueWithPanel racing a slot already occupied by a concurrent replace: the later caller gets its own clean conflict, not a second round', async () => {
    const paper = await paperReadyForRound2(ctx, 'Concurrency Continue Vs Replace Study');
    const cont1 = await continueWithPanel(ctx.admin, paper.id);
    const [a1, a2] = cont1.body.data.assignments as Array<{
      assignmentId: string;
      evaluatorId: string;
    }>;
    const slot2Assignment = [a1, a2].find((a) => a.evaluatorId === ctx.e2.id)!;

    const hold = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
      await hold.promise;
      // Simulates a concurrent admin's replaceSlot having just occupied slot 2 with a new evaluator.
      await tx.reviewAssignment.update({
        where: { id: slot2Assignment.assignmentId },
        data: { status: AssignmentStatus.CANCELLED },
      });
    });
    await new Promise((r) => setTimeout(r, 50));

    const racePromise = continueWithPanel(ctx.admin, paper.id);
    let raceSettled = false;
    racePromise.then(() => (raceSettled = true));

    await waitUntilBlockedOnLock('"Paper"');
    expect(raceSettled).toBe(false);

    hold.resolve();
    await txA;
    const race = await racePromise;

    // The still-INVITED/ACCEPTED slot 1 assignment makes the round "has active assignments", so the
    // second continueWithPanel gets its own clean conflict instead of silently opening a second round.
    expect(race.status).toBe(409);
    expect(race.body.error.code).toBe('SLOT_OCCUPIED');
    expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(2);
  });

  it('continueWithPanel racing a concurrent endReview: whichever commits first wins, the loser sees the new status and refuses cleanly', async () => {
    const paper = await paperReadyForRound2(ctx, 'Concurrency Continue Vs End Study');

    const hold = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
      await hold.promise;
      // Simulates a concurrent endReview having just rejected the paper.
      await tx.paper.update({ where: { id: paper.id }, data: { status: PaperStatus.REJECTED } });
    });
    await new Promise((r) => setTimeout(r, 50));

    const racePromise = continueWithPanel(ctx.admin, paper.id);
    let raceSettled = false;
    racePromise.then(() => (raceSettled = true));

    await waitUntilBlockedOnLock('"Paper"');
    expect(raceSettled).toBe(false);

    hold.resolve();
    await txA;
    const race = await racePromise;

    expect(race.status).toBe(409);
    expect(race.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
      PaperStatus.REJECTED,
    );
    expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(1); // no 2nd round opened
  });

  it('two concurrent endReview calls: the second sees the paper already REJECTED and refuses cleanly, never a duplicate decision', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'Concurrency Double End Study' });
    await screenPaper(ctx.admin, paper.id);

    const hold = deferred<void>();
    const txA = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Paper" WHERE "id" = ${paper.id} FOR UPDATE`;
      await hold.promise;
      // Simulates a first, concurrent endReview having just succeeded.
      await tx.paper.update({ where: { id: paper.id }, data: { status: PaperStatus.REJECTED } });
    });
    await new Promise((r) => setTimeout(r, 50));

    const racePromise = endReview(
      paper.id,
      ctx.admin,
      'Second concurrent end attempt on this paper.',
    );
    let raceSettled = false;
    racePromise.then(() => (raceSettled = true));

    await waitUntilBlockedOnLock('"Paper"');
    expect(raceSettled).toBe(false);

    hold.resolve();
    await txA;
    const race = await racePromise;

    expect(race.status).toBe(409);
    expect(race.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(0); // the first
    // commit here was a raw status flip, not a real decision row — proving no decision was ever
    // doubled is the point: the second call never got far enough to create one.
  });
});
