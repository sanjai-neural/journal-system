import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  INVITATION_TOKEN_PATTERN,
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  tokenFromEmail,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewBody } from './helpers/flow.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/**
 * Deactivating an evaluator who still holds review assignments must not leave a paper waiting for someone who can no longer
 * act: the open assignments are cancelled in the same transaction, listed, and refilled slot by slot through the EXISTING
 * replace flow.
 */
const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
const REASON = 'Left the editorial board and no longer reviews for the journal';

describe('deactivating an evaluator with open assignments', () => {
  let admin: TestUser;
  let author: TestUser;
  let leaving: TestUser; // the evaluator who is deactivated
  let partner: TestUser; // holds the other slot of the same papers
  let spare1: TestUser;
  let spare2: TestUser;
  let spare3: TestUser;

  const as = (u: TestUser) => ({ Authorization: u.auth, ...csrf });
  const deactivate = (id: string, who: TestUser = admin) =>
    api().post(`/api/v1/admin/users/${id}/deactivate`).set(as(who)).send({ reason: REASON });
  const vacated = (id: string, who: TestUser = admin) =>
    api().get(`/api/v1/admin/users/${id}/vacated-slots`).set('Authorization', who.auth);
  const replace = (paperId: string, slot: number, evaluator: TestUser) =>
    api()
      .post(`/api/v1/admin/papers/${paperId}/assignments/slots/${slot}/replace`)
      .set(as(admin))
      .send({ evaluatorId: evaluator.id });
  const submitReview = (who: TestUser, assignmentId: string) =>
    api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', who.auth)
      .send(reviewBody('MINOR_REVISION', 'R'));

  // A deactivated person's sessions are revoked for good (reactivating restores the account, not the old tokens), so each
  // scenario that needs them to act uses a fresh one.
  const newEvaluator = (name: string) =>
    createUser({
      role: UserRole.EVALUATOR,
      firstName: name,
      lastName: 'Evaluator',
      maxActiveReviews: 50,
    });

  /** A screened paper whose two slots are held by `leaving` (slot 1) and `partner` (slot 2). */
  const assignedPaper = async (title: string, options: { acceptBoth?: boolean } = {}) => {
    const paper = await submitPaperViaApi(author, { title });
    await screenPaper(admin, paper.id);
    const res = await assignEvaluators(admin, paper.id, [leaving, partner]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [a1, a2] = res.body.data.assignments as Array<{ assignmentId: string }>;
    if (options.acceptBoth) {
      await acceptAssignment(leaving, a1.assignmentId);
      await acceptAssignment(partner, a2.assignmentId);
    }
    return { paper, a1: a1.assignmentId, a2: a2.assignmentId };
  };

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Xenia',
      lastName: 'Identifiable',
      email: 'xenia@deactivation-authors.example.test',
    });
    const evaluator = (name: string) =>
      createUser({
        role: UserRole.EVALUATOR,
        firstName: name,
        lastName: 'Evaluator',
        maxActiveReviews: 50,
      });
    leaving = await evaluator('Leaving');
    partner = await evaluator('Partner');
    spare1 = await evaluator('Spareone');
    spare2 = await evaluator('Sparetwo');
    spare3 = await evaluator('Sparethree');
    await stepUpAdmin(admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('cancels every open assignment in the same transaction and lists the slots left empty, per paper', async () => {
    const invited = await assignedPaper('Deactivation Paper One With An Invitation Pending');
    const accepted = await assignedPaper('Deactivation Paper Two With An Accepted Review', {
      acceptBoth: true,
    });
    const since = new Date();
    outbox.clear();

    const res = await deactivate(leaving.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ isActive: false });
    const slots = res.body.data.vacatedSlots as Array<{
      paperId: string;
      paperCode: string;
      paperTitle: string;
      slotNumber: number;
      roundNumber: number;
      paperStatus: string;
      canReplace: boolean;
    }>;
    expect(slots).toHaveLength(2);
    expect(slots.map((s) => s.paperId).sort()).toEqual(
      [invited.paper.id, accepted.paper.id].sort(),
    );
    for (const s of slots)
      expect(s).toMatchObject({ slotNumber: 1, roundNumber: 1, canReplace: true });
    expect(slots.find((s) => s.paperId === accepted.paper.id)?.paperStatus).toBe(
      PaperStatus.UNDER_REVIEW,
    );
    expect(slots.find((s) => s.paperId === invited.paper.id)?.paperTitle).toBe(
      'Deactivation Paper One With An Invitation Pending',
    );

    // the records are kept as CANCELLED, the partner's assignments are untouched, and links are voided
    const mine = await prisma.reviewAssignment.findMany({ where: { evaluatorId: leaving.id } });
    expect(mine.map((a) => a.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect(mine.every((a) => a.cancelledAt !== null)).toBe(true);
    expect(
      await prisma.reviewAssignment.count({
        where: { evaluatorId: partner.id, status: 'CANCELLED' },
      }),
    ).toBe(0);
    expect(
      await prisma.invitationToken.count({
        where: { assignment: { evaluatorId: leaving.id }, usedAt: null },
      }),
    ).toBe(0);

    // audit: one cancellation per assignment (marked as caused by the deactivation) and the count on the deactivation itself
    const cancellations = await prisma.auditLog.findMany({
      where: { action: 'REVIEW_ASSIGNMENT_CANCELLED', createdAt: { gte: since } },
    });
    expect(cancellations).toHaveLength(2);
    for (const entry of cancellations) {
      expect(entry).toMatchObject({ userId: admin.id, userRole: 'ADMIN' });
      expect(entry.details).toMatchObject({
        viaDeactivation: true,
        slotNumber: 1,
        reason: expect.stringContaining('deactivated'),
      });
    }
    const deactivation = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'USER_DEACTIVATED', entityId: leaving.id },
    });
    expect(deactivation.details).toMatchObject({ cancelledAssignments: 2, reason: REASON });

    // administrators are told which papers need a replacement; the person who left is not e-mailed
    const notices = await prisma.notification.findMany({
      where: { userId: admin.id, title: { contains: 'replacement is needed' } },
    });
    expect(notices).toHaveLength(2);
    expect(notices.some((n) => n.actionUrl === `/admin/papers/${accepted.paper.id}`)).toBe(true);
    expect(outbox.to(leaving.email)).toHaveLength(0);
  });

  it('lists the same slots later, to anyone who is admin and nobody else, and nothing for people without any', async () => {
    const res = await vacated(leaving.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    for (const who of [author, partner]) expect((await vacated(leaving.id, who)).status).toBe(403);
    expect((await api().get(`/api/v1/admin/users/${leaving.id}/vacated-slots`)).status).toBe(401);
    expect((await vacated('00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await vacated('not-a-uuid')).status).toBe(400);
    expect((await vacated(partner.id)).body.data).toEqual([]);
    expect((await vacated(author.id)).body.data).toEqual([]);
    // the payload is about papers and slots, nothing about the author
    expect(JSON.stringify(res.body)).not.toMatch(/Xenia|Identifiable|deactivation-authors/);
  });

  it('shows deactivated evaluators with the number of replacements still needed in the user list', async () => {
    const list = await api()
      .get('/api/v1/admin/users?role=EVALUATOR')
      .set('Authorization', admin.auth);
    const byEmail = new Map(list.body.data.map((u: { email: string }) => [u.email, u]));
    expect(byEmail.get(leaving.email)).toMatchObject({ isActive: false, pendingReplacements: 2 });
    expect(byEmail.get(partner.email)).toMatchObject({ isActive: true, pendingReplacements: null });
  });

  it('refills each slot through the existing replace flow, and a deactivated evaluator cannot be chosen again', async () => {
    const slots = (await vacated(leaving.id)).body.data as Array<{
      paperId: string;
      slotNumber: number;
    }>;
    const refused = await replace(slots[0].paperId, slots[0].slotNumber, leaving);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('EVALUATOR_UNAVAILABLE');

    const candidates = await api()
      .get(`/api/v1/admin/papers/${slots[0].paperId}/evaluator-candidates`)
      .set('Authorization', admin.auth);
    expect(candidates.body.data.some((c: { userId: string }) => c.userId === leaving.id)).toBe(
      false,
    );

    const first = await replace(slots[0].paperId, slots[0].slotNumber, spare1);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((await vacated(leaving.id)).body.data).toHaveLength(1);
    const second = await replace(slots[1].paperId, slots[1].slotNumber, spare2);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await vacated(leaving.id)).body.data).toEqual([]);

    // the old records are preserved next to the new ones
    expect(
      await prisma.reviewAssignment.count({
        where: { evaluatorId: leaving.id, status: 'CANCELLED' },
      }),
    ).toBe(2);
    expect(
      await prisma.reviewAssignment.count({
        where: { evaluatorId: { in: [spare1.id, spare2.id] }, status: 'INVITED' },
      }),
    ).toBe(2);
    const listed = await api()
      .get('/api/v1/admin/users?role=EVALUATOR&status=inactive')
      .set('Authorization', admin.auth);
    expect(listed.body.data[0]).toMatchObject({ pendingReplacements: 0 });
  });

  it('does not leave a paper stuck: the review completes with the replacement and a decision can be rendered', async () => {
    leaving = await newEvaluator('Leaving');
    const flow = await assignedPaper('Deactivation Paper Three That Must Not Get Stuck', {
      acceptBoth: true,
    });
    // the partner finishes; the other reviewer then leaves before submitting
    expect((await submitReview(partner, flow.a2)).status).toBe(201);
    const left = await deactivate(leaving.id);
    expect(left.status).toBe(200);
    const slot = (
      left.body.data.vacatedSlots as Array<{ paperId: string; slotNumber: number }>
    ).find((s) => s.paperId === flow.paper.id)!;
    expect(slot).toBeDefined();
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: flow.paper.id } })).status).toBe(
      PaperStatus.UNDER_REVIEW,
    );

    // without a replacement the round cannot finish: a decision is refused
    expect((await decide(admin, flow.paper.id, 'MINOR_REVISION')).status).toBe(409);

    // the replacement takes over, accepts and submits
    const replaced = await replace(flow.paper.id, slot.slotNumber, spare3);
    expect(replaced.status).toBe(201);
    await acceptAssignment(spare3, replaced.body.data.assignmentId);
    expect((await submitReview(spare3, replaced.body.data.assignmentId)).status).toBe(201);

    expect((await prisma.paper.findUniqueOrThrow({ where: { id: flow.paper.id } })).status).toBe(
      PaperStatus.DECISION_PENDING,
    );
    expect((await decide(admin, flow.paper.id, 'MINOR_REVISION')).status).toBe(201);
    // the reviewer who left kept nothing in the round: no review, only a cancelled record
    expect(await prisma.review.count({ where: { assignment: { evaluatorId: leaving.id } } })).toBe(
      0,
    );
  });

  it('keeps reviews the person already submitted, and lists nothing for them', async () => {
    leaving = await newEvaluator('Leaving');
    const flow = await assignedPaper('Deactivation Paper Four With A Finished Review', {
      acceptBoth: true,
    });
    expect((await submitReview(leaving, flow.a1)).status).toBe(201);
    const res = await deactivate(leaving.id);
    expect(res.status).toBe(200);
    expect(
      res.body.data.vacatedSlots.some((s: { paperId: string }) => s.paperId === flow.paper.id),
    ).toBe(false);
    const kept = await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: flow.a1 } });
    expect(kept.status).toBe('SUBMITTED');
    expect(await prisma.review.count({ where: { assignmentId: flow.a1 } })).toBe(1);
  });

  it('says so when the paper can no longer take a replacement, and reactivation does not resurrect cancelled work', async () => {
    leaving = await newEvaluator('Leaving');
    const flow = await assignedPaper('Deactivation Paper Five That Is Being Withdrawn', {
      acceptBoth: true,
    });
    await prisma.paper.update({
      where: { id: flow.paper.id },
      data: {
        status: PaperStatus.WITHDRAWAL_REQUESTED,
        statusBeforeWithdrawal: PaperStatus.UNDER_REVIEW,
      },
    });
    const res = await deactivate(leaving.id);
    const slot = (
      res.body.data.vacatedSlots as Array<{
        paperId: string;
        canReplace: boolean;
        paperStatus: string;
      }>
    ).find((s) => s.paperId === flow.paper.id);
    expect(slot).toMatchObject({ canReplace: false, paperStatus: 'WITHDRAWAL_REQUESTED' });

    const back = await api()
      .post(`/api/v1/admin/users/${leaving.id}/reactivate`)
      .set(as(admin))
      .send({ reason: 'Returned to the board after a leave of absence' });
    expect(back.status).toBe(200);
    expect(
      (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: flow.a1 } })).status,
    ).toBe('CANCELLED');
    expect(
      await prisma.reviewAssignment.count({
        where: { evaluatorId: leaving.id, status: { in: ['INVITED', 'ACCEPTED', 'IN_PROGRESS'] } },
      }),
    ).toBe(0);
  });

  it('is all or nothing: if recording the cancellation fails, the account stays active and nothing is cancelled', async () => {
    leaving = await newEvaluator('Leaving');
    const flow = await assignedPaper('Deactivation Paper Six For The Atomicity Check');
    // make the audit write for the cancellation fail by dropping the table's insert privilege via a throwing trigger
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION fn_test_block_cancel_audit() RETURNS trigger AS $$ BEGIN IF NEW.action = 'REVIEW_ASSIGNMENT_CANCELLED' THEN RAISE EXCEPTION 'simulated audit failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER trg_test_block_cancel_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fn_test_block_cancel_audit()`,
    );
    try {
      const res = await deactivate(leaving.id);
      expect(res.status).toBeGreaterThanOrEqual(500);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER trg_test_block_cancel_audit ON "AuditLog"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION fn_test_block_cancel_audit()`);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: leaving.id } })).isActive).toBe(
      true,
    );
    expect(
      (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: flow.a1 } })).status,
    ).toBe('INVITED');
    expect(
      await prisma.userSession.count({ where: { userId: leaving.id, isRevoked: false } }),
    ).toBeGreaterThan(0);
  });

  it('answers the invitation link of a deactivated evaluator like any invalid link', async () => {
    leaving = await newEvaluator('Leaving');
    outbox.clear();
    const flow = await assignedPaper('Deactivation Paper Seven With A Pending Link');
    const token = tokenFromEmail(outbox.to(leaving.email)[0], INVITATION_TOKEN_PATTERN);
    expect((await deactivate(leaving.id)).status).toBe(200);
    const unknown = await api().get(`/api/v1/evaluator/invitations/${'f'.repeat(64)}`);
    const preview = await api().get(`/api/v1/evaluator/invitations/${token}`);
    expect(preview.status).toBe(unknown.status);
    expect(
      (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: flow.a1 } })).status,
    ).toBe('CANCELLED');
  });
});
