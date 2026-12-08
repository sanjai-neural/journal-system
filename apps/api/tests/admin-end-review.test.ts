import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { reviewBody, type FlowActors } from './helpers/flow.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/**
 * Admin end/decline at any stage (docs/EVALUATOR_CONTINUITY_DESIGN.md §5, AGENTS.md Rule 11/15): an
 * editor may terminate a paper as REJECTED, with basis ADMIN_TERMINATED, from any of the ongoing
 * journal-workflow statuses — never from a terminal or pre-screening one.
 */

const REASON =
  'Ending this paper: the venue is being discontinued and no further review is possible.';

const row = (paperId: string) => prisma.paper.findUniqueOrThrow({ where: { id: paperId } });

const endReview = async (
  paperId: string,
  body: Record<string, unknown> = {},
  who: TestUser | null,
) => {
  const paper = await prisma.paper.findUnique({ where: { id: paperId } });
  let req = api()
    .post(`/api/v1/admin/papers/${paperId}/decisions/end`)
    .set('X-Requested-With', 'XMLHttpRequest');
  if (who) req = req.set('Authorization', who.auth);
  return req.send({
    reason: REASON,
    expectedUpdatedAt: paper?.updatedAt.toISOString() ?? new Date().toISOString(),
    ...body,
  });
};

describe('admin end/decline at any stage (design §5)', () => {
  let ctx: FlowActors;

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
      e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
    };
    await stepUpAdmin(ctx.admin);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is refused without a recent step-up', async () => {
    const fresh = await createUser({ role: UserRole.ADMIN });
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review Step-Up Study' });
    await screenPaper(ctx.admin, paper.id);
    const res = await endReview(paper.id, {}, fresh);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await row(paper.id)).status).toBe(PaperStatus.AWAITING_REVIEWER_ASSIGNMENT);
  });

  it('is closed to anonymous callers, authors and evaluators', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review Role Guard Study' });
    await screenPaper(ctx.admin, paper.id);
    expect((await endReview(paper.id, {}, null)).status).toBe(401);
    expect((await endReview(paper.id, {}, ctx.author)).status).toBe(403);
    expect((await endReview(paper.id, {}, ctx.e1)).status).toBe(403);
  });

  it('ends a paper with no open assignments immediately (AWAITING_REVIEWER_ASSIGNMENT)', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review From Awaiting Study' });
    await screenPaper(ctx.admin, paper.id);
    outbox.clear();

    const res = await endReview(paper.id, {}, ctx.admin);
    expect(res.status).toBe(201);
    expect(res.body.data.paperStatus).toBe('REJECTED');

    const paperRow = await row(paper.id);
    expect(paperRow.status).toBe(PaperStatus.REJECTED);

    const decision = await prisma.editorialDecision.findFirstOrThrow({
      where: { paperId: paper.id, isCurrent: true },
    });
    expect(decision).toMatchObject({
      decisionType: 'REJECT',
      basis: 'ADMIN_TERMINATED',
      directReason: REASON,
    });

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EDITORIAL_DECISION_RENDERED', entityId: decision.id },
    });
    expect(audit).toMatchObject({ userId: ctx.admin.id, userRole: 'ADMIN' });
    expect((audit!.details as Record<string, unknown>).basis).toBe('ADMIN_TERMINATED');

    expect(outbox.to(ctx.author.email).length).toBeGreaterThanOrEqual(1);
  });

  it('mutation (k): refuses to end a paper with open assignments unless the admin confirms cancelling them, then cancels them on confirm', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review Open Reviews Study' });
    await screenPaper(ctx.admin, paper.id);
    const assign = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(ctx.e1, s1.assignmentId);
    await acceptAssignment(ctx.e2, s2.assignmentId);
    expect((await row(paper.id)).status).toBe(PaperStatus.UNDER_REVIEW);

    const refused = await endReview(paper.id, {}, ctx.admin);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('OPEN_REVIEWS_NOT_CONFIRMED');
    expect((await row(paper.id)).status).toBe(PaperStatus.UNDER_REVIEW);
    expect(
      (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: s1.assignmentId } })).status,
    ).toBe('ACCEPTED');

    const confirmed = await endReview(paper.id, { confirmCancelOpenReviews: true }, ctx.admin);
    expect(confirmed.status).toBe(201);
    expect((await row(paper.id)).status).toBe(PaperStatus.REJECTED);
    for (const assignmentId of [s1.assignmentId, s2.assignmentId]) {
      expect(
        (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: assignmentId } })).status,
      ).toBe('CANCELLED');
    }
    const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
    expect(round.status).toBe('CANCELLED');
  });

  it('mutation (j): an admin who is a co-author of the paper may never end its review', async () => {
    const editor = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(editor);
    const paper = await submitPaperViaApi(ctx.author, {
      title: 'End Review Conflict Of Interest Study',
      coAuthors: [{ firstName: 'Co', lastName: 'Editor', email: editor.email.toUpperCase() }],
    });
    await screenPaper(ctx.admin, paper.id);

    const res = await endReview(paper.id, {}, editor);
    expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
    expect((await row(paper.id)).status).toBe(PaperStatus.AWAITING_REVIEWER_ASSIGNMENT);

    // another admin, uninvolved, can
    expect((await endReview(paper.id, {}, ctx.admin)).status).toBe(201);
  });

  it('refuses a stale expectedUpdatedAt', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review Stale Version Study' });
    await screenPaper(ctx.admin, paper.id);
    const res = await endReview(
      paper.id,
      { expectedUpdatedAt: '2000-01-01T00:00:00.000Z' },
      ctx.admin,
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_VERSION');
  });

  it('ends every reachable journal-workflow source status, never a terminal or pre-screening one', async () => {
    const reachable: Array<[PaperStatus, (paperId: string) => Promise<void>]> = [
      [PaperStatus.AWAITING_REVIEWER_ASSIGNMENT, async () => {}],
      [
        PaperStatus.DECISION_PENDING,
        async (paperId) => {
          const assign = await assignEvaluators(ctx.admin, paperId, [ctx.e1, ctx.e2]);
          const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
          await acceptAssignment(ctx.e1, s1.assignmentId);
          await acceptAssignment(ctx.e2, s2.assignmentId);
          await api()
            .post(`/api/v1/evaluator/assignments/${s1.assignmentId}/review`)
            .set('Authorization', ctx.e1.auth)
            .send(reviewBody('ACCEPT', 'EER1'));
          await api()
            .post(`/api/v1/evaluator/assignments/${s2.assignmentId}/review`)
            .set('Authorization', ctx.e2.auth)
            .send(reviewBody('MINOR_REVISION', 'EER2'));
        },
      ],
    ];
    for (const [status, setup] of reachable) {
      const paper = await submitPaperViaApi(ctx.author, {
        title: `End Review Source Status ${status} Study`,
      });
      await screenPaper(ctx.admin, paper.id);
      await setup(paper.id);
      expect((await row(paper.id)).status).toBe(status);
      const res = await endReview(paper.id, { confirmCancelOpenReviews: true }, ctx.admin);
      expect(res.status, `status ${status}`).toBe(201);
      expect((await row(paper.id)).status).toBe(PaperStatus.REJECTED);
    }

    // Statuses the live API cannot rest in (transient within one transaction, or reached only via a
    // further admin action) are still real ADMIN_END_SOURCE_STATUSES entries — proven directly.
    for (const status of [
      PaperStatus.REVIEWS_COMPLETED,
      PaperStatus.REVISION_REQUIRED,
      PaperStatus.REVISION_SUBMITTED,
    ]) {
      const paper = await submitPaperViaApi(ctx.author, {
        title: `End Review Fabricated Status ${status} Study`,
      });
      await screenPaper(ctx.admin, paper.id);
      await prisma.paper.update({ where: { id: paper.id }, data: { status } });
      const res = await endReview(paper.id, { confirmCancelOpenReviews: true }, ctx.admin);
      expect(res.status, `status ${status}`).toBe(201);
      expect((await row(paper.id)).status).toBe(PaperStatus.REJECTED);
    }

    // Never from a terminal or pre-screening status
    for (const status of [
      PaperStatus.SUBMITTED,
      PaperStatus.DESK_REJECTED,
      PaperStatus.ACCEPTED,
      PaperStatus.REJECTED,
    ]) {
      const paper = await submitPaperViaApi(ctx.author, {
        title: `End Review Refused Status ${status} Study`,
      });
      await prisma.paper.update({ where: { id: paper.id }, data: { status } });
      const res = await endReview(paper.id, { confirmCancelOpenReviews: true }, ctx.admin);
      expect(res.status, `status ${status}`).toBe(409);
      expect(res.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    }
  });

  it('mutation (e): the DB still refuses an ADMIN_TERMINATED decision that is not a non-empty-reason REJECT, even bypassing the service', async () => {
    const paper = await submitPaperViaApi(ctx.author, { title: 'End Review DB Check Study' });
    await screenPaper(ctx.admin, paper.id);

    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          editorId: ctx.admin.id,
          decisionType: 'ACCEPT', // must be REJECT for ADMIN_TERMINATED
          basis: 'ADMIN_TERMINATED',
          directReason: 'This reason is long enough to pass the length check on its own.',
          decisionLetter: 'N/A',
        },
      }),
    ).rejects.toThrow(/chk_editorial_decision_basis|constraint/i);

    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          editorId: ctx.admin.id,
          decisionType: 'REJECT',
          basis: 'ADMIN_TERMINATED',
          directReason: 'too short', // under 25 characters
          decisionLetter: 'N/A',
        },
      }),
    ).rejects.toThrow(/chk_editorial_decision_basis|constraint/i);

    await expect(
      prisma.editorialDecision.create({
        data: {
          paperId: paper.id,
          editorId: ctx.admin.id,
          decisionType: 'REJECT',
          basis: 'ADMIN_TERMINATED',
          directReason: null, // required for ADMIN_TERMINATED
          decisionLetter: 'N/A',
        },
      }),
    ).rejects.toThrow(/chk_editorial_decision_basis|constraint|null/i);
  });
});
