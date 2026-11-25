import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, PaperStatus, RoundStatus, UserRole } from '@prisma/client';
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
import { decide, reviewBody } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { assignmentAccessFor, buildSlots } from '../src/modules/editorial/editorial.queries.js';

/**
 * One slot at a time: PUT /admin/papers/:paperId/assignments/slots/:slotNumber (real router, real database).
 * It must go through exactly the same rules as the two-evaluator flow: conflicts, availability, capacity, invitation,
 * notification, audit and the round trigger, in ONE transaction under the paper lock.
 */

const SHARED_AFFILIATION = 'Test University'; // the affiliation helpers give to the author's roster entry
const LONG_REASON = 'The evaluator told the office they can no longer review this manuscript.';

describe('assigning, changing and clearing one slot', () => {
  let admin: TestUser;
  let author: TestUser;
  let a: TestUser;
  let b: TestUser;
  let c: TestUser;
  let d: TestUser;
  let sameAffiliation: TestUser;
  let sharedDomain: TestUser;
  let coAuthorEvaluator: TestUser;
  let declared: TestUser;
  let deactivated: TestUser;
  let unavailable: TestUser;
  let atCapacity: TestUser;

  const url = (paperId: string, slot: number) =>
    `/api/v1/admin/papers/${paperId}/assignments/slots/${slot}`;

  const put = (
    paperId: string,
    slot: number,
    body: Record<string, unknown>,
    as: TestUser | null = admin,
  ) => {
    const req = api().put(url(paperId, slot));
    return (as ? req.set('Authorization', as.auth) : req).send(body);
  };

  /** A slot request with sensible defaults: the editor saw the slot empty. */
  const assign = (
    paperId: string,
    slot: number,
    evaluator: TestUser | null,
    extra: Record<string, unknown> = {},
  ) =>
    put(paperId, slot, {
      evaluatorId: evaluator?.id ?? null,
      expectedAssignmentId: null,
      ...extra,
    });

  /** A submitted and screened paper, awaiting reviewer assignment. */
  const freshPaper = async (title?: string) => {
    const paper = await submitPaperViaApi(author, {
      title:
        title ??
        `A Careful Study Of Slot Assignment Number ${Math.random().toString(36).slice(2, 8)}`,
      coAuthors: [
        {
          firstName: 'Linus',
          lastName: 'Coauthor',
          email: coAuthorEvaluator.email,
          affiliation: 'Coauthor Lab',
        },
      ],
    });
    await screenPaper(admin, paper.id);
    return paper;
  };

  const rows = (paperId: string) =>
    prisma.reviewAssignment.findMany({
      where: { reviewRound: { paperId } },
      orderBy: [{ slotNumber: 'asc' }, { invitedAt: 'asc' }],
    });
  const activeRows = async (paperId: string) =>
    (await rows(paperId)).filter((r) =>
      (['INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED'] as string[]).includes(r.status),
    );
  const auditActions = async (entityId: string) =>
    (await prisma.auditLog.findMany({ where: { entityId } })).map((r) => r.action);

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' });
    const ev = (extra: Parameters<typeof createUser>[0] = {}) =>
      createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50, ...extra });
    a = await ev({ firstName: 'Alan', lastName: 'Turing' });
    b = await ev({ firstName: 'Claude', lastName: 'Shannon' });
    c = await ev({ firstName: 'Edsger', lastName: 'Dijkstra' });
    d = await ev({ firstName: 'Barbara', lastName: 'Liskov' });
    sameAffiliation = await ev({
      firstName: 'Grace',
      lastName: 'Hopper',
      affiliation: SHARED_AFFILIATION,
    });
    sharedDomain = await ev({ email: `colleague@${author.email.split('@')[1]}` });
    coAuthorEvaluator = await ev({ firstName: 'Linus', lastName: 'Coauthor' });
    declared = await ev({ firstName: 'Declan', lastName: 'Conflicted' });
    deactivated = await ev({ firstName: 'Dora', lastName: 'Gone', active: false });
    unavailable = await ev({ firstName: 'Una', lastName: 'Busy', available: false });
    atCapacity = await ev({ firstName: 'Cap', lastName: 'Full', maxActiveReviews: 1 });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('filling empty slots', () => {
    it('invites one evaluator, opening the PENDING round; the other slot joins the same round; both accepting starts it', async () => {
      const paper = await freshPaper();
      outbox.clear();

      const first = await assign(paper.id, 1, a);
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.data).toMatchObject({
        slotNumber: 1,
        reviewRoundNumber: 1,
        evaluatorId: a.id,
        status: 'INVITED',
        replacedAssignmentId: null,
      });

      let round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.PENDING);
      expect(await activeRows(paper.id)).toHaveLength(1);

      // invitation: hashed single-use token, blinded in-app notice, e-mail, audit
      const assignmentId = first.body.data.assignmentId as string;
      const token = await prisma.invitationToken.findFirstOrThrow({ where: { assignmentId } });
      expect(token.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(
        await prisma.notification.count({ where: { userId: a.id, type: 'REVIEW_INVITATION' } }),
      ).toBe(1);
      expect(outbox.to(a.email)).toHaveLength(1);
      expect(await auditActions(assignmentId)).toContain('REVIEW_ASSIGNMENT_CREATED');
      expect(await auditActions(round.id)).toEqual(
        expect.arrayContaining(['REVIEW_ROUND_CREATED', 'REVIEW_SLOT_ASSIGNED']),
      );

      const second = await assign(paper.id, 2, b);
      expect(second.status, JSON.stringify(second.body)).toBe(200);
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(1);
      expect((await activeRows(paper.id)).map((r) => r.slotNumber)).toEqual([1, 2]);

      // the round trigger still applies: it starts only when BOTH slots accepted
      expect((await acceptAssignment(a, assignmentId)).status).toBe(200);
      round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.PENDING);
      expect((await acceptAssignment(b, second.body.data.assignmentId)).status).toBe(200);
      round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.IN_PROGRESS);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
    });

    it('never lets the same evaluator sit in both slots (409 DUPLICATE_EVALUATOR)', async () => {
      const paper = await freshPaper();
      expect((await assign(paper.id, 1, a)).status).toBe(200);
      const twice = await assign(paper.id, 2, a);
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('DUPLICATE_EVALUATOR');
      expect(await activeRows(paper.id)).toHaveLength(1);
    });

    it('refuses evaluators who conflict, are deactivated, unavailable, at capacity, or not evaluators, and creates nothing', async () => {
      const paper = await freshPaper();
      await prisma.conflictOfInterest.create({
        data: {
          evaluatorId: declared.id,
          paperId: paper.id,
          reason: 'Former supervisor of the author',
        },
      });
      // atCapacity already holds one active review elsewhere
      const other = await freshPaper();
      expect((await assign(other.id, 1, atCapacity)).status).toBe(200);

      const cases: Array<[string, TestUser, number, string]> = [
        ['an author or co-author', coAuthorEvaluator, 409, 'EVALUATOR_CONFLICT_OF_INTEREST'],
        [
          'a shared institutional e-mail domain',
          sharedDomain,
          409,
          'EVALUATOR_CONFLICT_OF_INTEREST',
        ],
        ['a declared conflict of interest', declared, 409, 'EVALUATOR_CONFLICT_OF_INTEREST'],
        ['a deactivated evaluator', deactivated, 409, 'EVALUATOR_UNAVAILABLE'],
        ['an evaluator marked unavailable', unavailable, 409, 'EVALUATOR_UNAVAILABLE'],
        ['an evaluator at their capacity', atCapacity, 409, 'EVALUATOR_AT_CAPACITY'],
        ['someone who is not an evaluator', author, 404, 'EVALUATOR_NOT_FOUND'],
      ];
      for (const [label, who, status, code] of cases) {
        const res = await assign(paper.id, 1, who);
        expect(res.status, label).toBe(status);
        expect(res.body.error.code, label).toBe(code);
      }
      expect(await rows(paper.id)).toHaveLength(0);
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(0);

      // capacity can be overridden, the absolute rules cannot
      const overridden = await assign(paper.id, 1, atCapacity, { overrideCapacity: true });
      expect(overridden.status, JSON.stringify(overridden.body)).toBe(200);
      const stillBlocked = await assign(paper.id, 2, sharedDomain, { overrideCapacity: true });
      expect(stillBlocked.status).toBe(409);
    });

    it('blocks an evaluator with the same affiliation as an author unless the editor gives an audited reason of 20+ characters', async () => {
      const paper = await freshPaper();
      const blocked = await assign(paper.id, 1, sameAffiliation);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('AFFILIATION_OVERRIDE_REQUIRED');

      const noReason = await assign(paper.id, 1, sameAffiliation, { overrideAffiliation: true });
      expect(noReason.status).toBe(400);
      const shortReason = await assign(paper.id, 1, sameAffiliation, {
        overrideAffiliation: true,
        affiliationOverrideReason: 'too short',
      });
      expect(shortReason.status).toBe(400);
      expect(await rows(paper.id)).toHaveLength(0);

      const reason =
        'No other qualified evaluator is available in this field; the editor accepts the risk.';
      const ok = await assign(paper.id, 1, sameAffiliation, {
        overrideAffiliation: true,
        affiliationOverrideReason: reason,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const entry = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'REVIEW_AFFILIATION_OVERRIDE', entityId: ok.body.data.assignmentId },
      });
      expect(entry.details).toMatchObject({ evaluatorId: sameAffiliation.id, reason });
    });

    it('applies the same-affiliation rule to the two-evaluator and replacement flows too', async () => {
      const paper = await freshPaper();
      const both = await assignEvaluators(admin, paper.id, [sameAffiliation, a]);
      expect(both.status).toBe(409);
      expect(both.body.error.code).toBe('AFFILIATION_OVERRIDE_REQUIRED');
      const withReason = await assignEvaluators(admin, paper.id, [sameAffiliation, a], {
        overrideAffiliation: true,
        affiliationOverrideReason:
          'Reviewed and accepted by the managing editor after checking the roster.',
      });
      expect(withReason.status, JSON.stringify(withReason.body)).toBe(201);
    });

    it('refuses the wrong paper status, an unknown paper, and every role but an administrator', async () => {
      const unscreened = await submitPaperViaApi(author, {
        title: 'A Manuscript That Has Not Been Screened By The Editors Yet',
      });
      const early = await assign(unscreened.id, 1, a);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('PAPER_STATUS_CONFLICT');

      const paper = await freshPaper();
      expect((await assign('00000000-0000-4000-8000-000000000000', 1, a)).status).toBe(404);
      expect(
        (await put(paper.id, 1, { evaluatorId: a.id, expectedAssignmentId: null }, null)).status,
      ).toBe(401);
      for (const who of [author, a]) {
        const res = await put(paper.id, 1, { evaluatorId: a.id, expectedAssignmentId: null }, who);
        expect(res.status).toBe(403);
      }
      expect(await rows(paper.id)).toHaveLength(0);
    });

    it('validates the body: slot 1 or 2, uuids, a required expectedAssignmentId, no stray fields', async () => {
      const paper = await freshPaper();
      expect((await assign(paper.id, 3, a)).status).toBe(400);
      expect((await put(paper.id, 1, { evaluatorId: a.id })).status).toBe(400); // expectedAssignmentId missing
      expect(
        (await put(paper.id, 1, { evaluatorId: 'nope', expectedAssignmentId: null })).status,
      ).toBe(400);
      expect(
        (await put(paper.id, 1, { evaluatorId: a.id, expectedAssignmentId: null, extra: 1 }))
          .status,
      ).toBe(400);
      expect(await rows(paper.id)).toHaveLength(0);
    });

    it('needs a verified blinded copy of the latest version to invite anyone', async () => {
      const paper = await freshPaper();
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paper.id } });
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "PaperVersion" DISABLE TRIGGER trg_guard_paper_version',
      );
      try {
        await prisma.paperVersion.update({
          where: { id: version.id },
          data: { blindedScrubVerifiedAt: null },
        });
        const res = await assign(paper.id, 1, a);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('BLINDED_FILE_NOT_ANONYMISABLE');
        expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(0);
      } finally {
        await prisma.paperVersion.update({
          where: { id: version.id },
          data: { blindedScrubVerifiedAt: new Date() },
        });
        await prisma.$executeRawUnsafe(
          'ALTER TABLE "PaperVersion" ENABLE TRIGGER trg_guard_paper_version',
        );
      }
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('changing and removing', () => {
    it('changes a pending invitation atomically, keeps the old record and its history, and tells both people', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      outbox.clear();

      const changed = await put(paper.id, 1, {
        evaluatorId: b.id,
        expectedAssignmentId: first.assignmentId,
      });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body.data.replacedAssignmentId).toBe(first.assignmentId);

      const old = await prisma.reviewAssignment.findUniqueOrThrow({
        where: { id: first.assignmentId },
      });
      expect(old.status).toBe(AssignmentStatus.CANCELLED);
      expect(old.cancelledAt).toBeInstanceOf(Date);
      expect(
        (await prisma.invitationToken.findMany({ where: { assignmentId: old.id } })).every(
          (t) => t.usedAt,
        ),
      ).toBe(true);

      const slotRows = (await rows(paper.id)).filter((r) => r.slotNumber === 1);
      expect(slotRows.map((r) => r.status)).toEqual([
        AssignmentStatus.CANCELLED,
        AssignmentStatus.INVITED,
      ]);
      expect(await auditActions(old.id)).toContain('REVIEW_ASSIGNMENT_CANCELLED');
      expect(
        await prisma.notification.count({
          where: { userId: a.id, title: 'Review assignment withdrawn' },
        }),
      ).toBe(1);
      expect(outbox.to(b.email)).toHaveLength(1); // the new invitation
      expect(outbox.to(a.email).length).toBeGreaterThanOrEqual(1); // the withdrawal notice
    });

    it('does not allow re-picking an evaluator who was previously removed from the same round', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      const second = (
        await put(paper.id, 1, { evaluatorId: b.id, expectedAssignmentId: first.assignmentId })
      ).body.data;
      const back = await put(paper.id, 1, {
        evaluatorId: a.id,
        expectedAssignmentId: second.assignmentId,
      });
      expect(back.status).toBe(409);
      expect(back.body.error.code).toBe('DUPLICATE_EVALUATOR');
      expect(
        (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: second.assignmentId } }))
          .status,
      ).toBe('INVITED');
    });

    it('leaves the current evaluator untouched when the replacement is refused (atomic)', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      const refused = await put(paper.id, 1, {
        evaluatorId: coAuthorEvaluator.id,
        expectedAssignmentId: first.assignmentId,
      });
      expect(refused.status).toBe(409);
      const after = await rows(paper.id);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({
        id: first.assignmentId,
        status: 'INVITED',
        evaluatorId: a.id,
      });
      expect(await auditActions(first.assignmentId)).not.toContain('REVIEW_ASSIGNMENT_CANCELLED');
    });

    it('needs a reason of 20+ characters to change or remove an evaluator who accepted or started', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      expect((await acceptAssignment(a, first.assignmentId)).status).toBe(200);

      const change = (reason?: string) =>
        put(paper.id, 1, {
          evaluatorId: b.id,
          expectedAssignmentId: first.assignmentId,
          ...(reason ? { reason } : {}),
        });
      expect((await change()).status).toBe(400);
      expect((await change('too short for this')).status).toBe(400);
      expect(
        (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: first.assignmentId } }))
          .status,
      ).toBe('ACCEPTED');

      const ok = await change(LONG_REASON);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const cancelled = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'REVIEW_ASSIGNMENT_CANCELLED', entityId: first.assignmentId },
      });
      expect(cancelled.details).toMatchObject({ previousStatus: 'ACCEPTED', reason: LONG_REASON });

      // an evaluator who already started the review is treated the same way
      const second = await assign(paper.id, 2, c);
      const secondId = second.body.data.assignmentId as string;
      await prisma.reviewAssignment.update({
        where: { id: secondId },
        data: { status: 'IN_PROGRESS' },
      });
      const start = await put(paper.id, 2, { evaluatorId: d.id, expectedAssignmentId: secondId });
      expect(start.status).toBe(400);
      expect(
        (
          await put(paper.id, 2, {
            evaluatorId: d.id,
            expectedAssignmentId: secondId,
            reason: LONG_REASON,
          })
        ).status,
      ).toBe(200);
    });

    it('clears a slot (evaluatorId null), keeping the record, with the same reason rules', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      const cleared = await put(paper.id, 1, {
        evaluatorId: null,
        expectedAssignmentId: first.assignmentId,
      });
      expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
      expect(cleared.body.data).toMatchObject({
        assignmentId: null,
        evaluatorId: null,
        status: null,
      });
      expect(
        (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: first.assignmentId } }))
          .status,
      ).toBe('CANCELLED');
      expect(await activeRows(paper.id)).toHaveLength(0);
      expect(
        await prisma.auditLog.count({ where: { action: 'REVIEW_SLOT_CLEARED' } }),
      ).toBeGreaterThan(0);

      // clearing an empty slot is a stale request, not a silent no-op
      const again = await put(paper.id, 1, { evaluatorId: null, expectedAssignmentId: null });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('ASSIGNMENT_STALE');

      const second = (await assign(paper.id, 2, b)).body.data;
      await acceptAssignment(b, second.assignmentId);
      expect(
        (await put(paper.id, 2, { evaluatorId: null, expectedAssignmentId: second.assignmentId }))
          .status,
      ).toBe(400);
      expect(
        (
          await put(paper.id, 2, {
            evaluatorId: null,
            expectedAssignmentId: second.assignmentId,
            reason: LONG_REASON,
          })
        ).status,
      ).toBe(200);
    });

    it('changes a running round (UNDER_REVIEW) but never a submitted review', async () => {
      const paper = await freshPaper();
      const both = await assignEvaluators(admin, paper.id, [a, b]);
      const [s1, s2] = both.body.data.assignments as Array<{ assignmentId: string }>;
      await acceptAssignment(a, s1.assignmentId);
      await acceptAssignment(b, s2.assignmentId);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );

      // evaluator 1 submits; evaluator 2 is replaced while the round runs
      const review = await api()
        .post(`/api/v1/evaluator/assignments/${s1.assignmentId}/review`)
        .set('Authorization', a.auth)
        .send(reviewBody('ACCEPT', 'A'));
      expect(review.status, JSON.stringify(review.body)).toBe(201);

      const locked = await put(paper.id, 1, {
        evaluatorId: c.id,
        expectedAssignmentId: s1.assignmentId,
        reason: LONG_REASON,
      });
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe('ASSIGNMENT_STATUS_CONFLICT');
      expect(await prisma.review.count({ where: { assignmentId: s1.assignmentId } })).toBe(1);
      expect(
        (await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: s1.assignmentId } }))
          .status,
      ).toBe('SUBMITTED');

      const replaced = await put(paper.id, 2, {
        evaluatorId: c.id,
        expectedAssignmentId: s2.assignmentId,
        reason: LONG_REASON,
      });
      expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.IN_PROGRESS);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
    });

    it('refuses changes once the round is complete (DECISION_PENDING)', async () => {
      const paper = await freshPaper();
      const both = await assignEvaluators(admin, paper.id, [a, b]);
      const ids = (both.body.data.assignments as Array<{ assignmentId: string }>).map(
        (x) => x.assignmentId,
      );
      await acceptAssignment(a, ids[0]);
      await acceptAssignment(b, ids[1]);
      for (const [who, id, tag] of [
        [a, ids[0], 'A'],
        [b, ids[1], 'B'],
      ] as const) {
        expect(
          (
            await api()
              .post(`/api/v1/evaluator/assignments/${id}/review`)
              .set('Authorization', who.auth)
              .send(reviewBody('ACCEPT', tag))
          ).status,
        ).toBe(201);
      }
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.DECISION_PENDING,
      );
      const res = await put(paper.id, 1, {
        evaluatorId: c.id,
        expectedAssignmentId: ids[0],
        reason: LONG_REASON,
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('two editors at once', () => {
    it('refuses a stale view: nothing is overwritten and the message says why', async () => {
      const paper = await freshPaper();
      const first = (await assign(paper.id, 1, a)).body.data;
      // another editor changed the slot first
      expect(
        (await put(paper.id, 1, { evaluatorId: b.id, expectedAssignmentId: first.assignmentId }))
          .status,
      ).toBe(200);

      const stale = await put(paper.id, 1, {
        evaluatorId: c.id,
        expectedAssignmentId: first.assignmentId,
      });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('ASSIGNMENT_STALE');
      expect(stale.body.error.message).toMatch(/changed by someone else/);

      const saw = await assign(paper.id, 1, c); // "I saw it empty" while it is occupied
      expect(saw.status).toBe(409);
      expect(saw.body.error.code).toBe('ASSIGNMENT_STALE');
      expect((await activeRows(paper.id)).map((r) => r.evaluatorId)).toEqual([b.id]);
    });

    it('lets exactly one of two simultaneous requests for the same empty slot win', async () => {
      const paper = await freshPaper();
      const results = await Promise.all([assign(paper.id, 1, a), assign(paper.id, 1, b)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)?.body.error.code).toBe('ASSIGNMENT_STALE');
      expect(await activeRows(paper.id)).toHaveLength(1);
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(1);
    });

    it('keeps one evaluator out of both slots even when both requests race', async () => {
      const paper = await freshPaper();
      const results = await Promise.all([assign(paper.id, 1, a), assign(paper.id, 2, a)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)?.body.error.code).toBe('DUPLICATE_EVALUATOR');
      expect(
        await prisma.reviewAssignment.count({
          where: { reviewRound: { paperId: paper.id }, evaluatorId: a.id },
        }),
      ).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('re-review after a revision', () => {
    it('opens round 2 on the new version when the first evaluator is chosen', async () => {
      const paper = await freshPaper('A Paper Whose Revision Is Sent Back To Two Evaluators');
      const both = await assignEvaluators(admin, paper.id, [a, b]);
      const ids = (both.body.data.assignments as Array<{ assignmentId: string }>).map(
        (x) => x.assignmentId,
      );
      await acceptAssignment(a, ids[0]);
      await acceptAssignment(b, ids[1]);
      for (const [who, id, tag] of [
        [a, ids[0], 'A'],
        [b, ids[1], 'B'],
      ] as const) {
        await api()
          .post(`/api/v1/evaluator/assignments/${id}/review`)
          .set('Authorization', who.auth)
          .send(reviewBody('ACCEPT', tag));
      }
      expect((await decide(admin, paper.id, 'MINOR_REVISION')).status).toBe(201);
      const revised = await api()
        .post(`/api/v1/papers/${paper.id}/revisions`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('rev original'), 'revised.pdf')
        .attach('blindedManuscript', await samplePdf('rev blinded'), 'revised-blinded.pdf')
        .attach('rebuttalLetter', await samplePdf('rev response'), 'response.pdf')
        .field(
          'changeSummary',
          'Addressed every point raised; the methods section was rewritten completely.',
        )
        .field('blindedConfirmed', 'true');
      expect(revised.status, JSON.stringify(revised.body)).toBe(201);

      // list: round 1 is finished, so the editable slots are empty and the row is open for assignment
      const list = await api()
        .get(`/api/v1/admin/papers?search=${paper.paperCode}`)
        .set('Authorization', admin.auth);
      expect(list.body.data[0]).toMatchObject({ assignmentAccess: 'OPEN' });
      expect(list.body.data[0].slots.map((s: { assignment: unknown }) => s.assignment)).toEqual([
        null,
        null,
      ]);

      // the same evaluators may review again: round 2 is a new round
      const res = await assign(paper.id, 1, a);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.reviewRoundNumber).toBe(2);
      const v2 = await prisma.paperVersion.findFirstOrThrow({
        where: { paperId: paper.id, versionNumber: 2 },
      });
      const round2 = await prisma.reviewRound.findFirstOrThrow({
        where: { paperId: paper.id, roundNumber: 2 },
      });
      expect(round2.paperVersionId).toBe(v2.id);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the submissions list', () => {
    it('returns both slots with the evaluator, the access mode and the vacated record, with pagination intact', async () => {
      const paper = await freshPaper('A Paper For The Slot Overview In The Submissions List');
      const s1 = (await assign(paper.id, 1, a)).body.data;
      const s2 = (await assign(paper.id, 2, b)).body.data;
      await acceptAssignment(b, s2.assignmentId);
      // evaluator 1 declines: their slot shows as vacated
      expect(
        (
          await api()
            .post(`/api/v1/evaluator/assignments/${s1.assignmentId}/respond`)
            .set('Authorization', a.auth)
            .send({ action: 'DECLINE', declineReason: 'Not my field' })
        ).status,
      ).toBe(200);

      const res = await api()
        .get(`/api/v1/admin/papers?search=${paper.paperCode}&pageSize=15`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.meta).toMatchObject({ page: 1, pageSize: 15, totalCount: 1 });
      const item = res.body.data[0];
      expect(item.assignmentAccess).toBe('OPEN');
      expect(item.evaluatorCount).toBe(1);
      const [one, two] = item.slots;
      expect(one).toMatchObject({ slotNumber: 1, assignment: null });
      expect(one.vacated).toMatchObject({ status: 'DECLINED', evaluatorName: 'Alan Turing' });
      expect(two.assignment).toMatchObject({ assignmentId: s2.assignmentId, status: 'ACCEPTED' });
      expect(two.assignment.evaluator).toMatchObject({
        id: b.id,
        name: 'Claude Shannon',
        email: b.email,
      });
      expect(Object.keys(two.assignment.evaluator).sort()).toEqual([
        'affiliation',
        'department',
        'discipline',
        'email',
        'id',
        'name',
        'salutation',
      ]);
    });

    it('maps every paper status to the right access mode', () => {
      const expected: Record<PaperStatus, string> = {
        DRAFT: 'READ_ONLY',
        SUBMITTED: 'NEEDS_SCREENING',
        ADMIN_SCREENING: 'NEEDS_SCREENING',
        DESK_REJECTED: 'READ_ONLY',
        AWAITING_REVIEWER_ASSIGNMENT: 'OPEN',
        UNDER_REVIEW: 'CHANGE_ONLY',
        REVIEWS_COMPLETED: 'READ_ONLY',
        DECISION_PENDING: 'READ_ONLY',
        REVISION_REQUIRED: 'READ_ONLY',
        REVISION_SUBMITTED: 'OPEN',
        ACCEPTED: 'READ_ONLY',
        REJECTED: 'READ_ONLY',
        IN_PRODUCTION: 'READ_ONLY',
        PUBLISHED: 'READ_ONLY',
        WITHDRAWAL_REQUESTED: 'READ_ONLY',
        WITHDRAWN: 'READ_ONLY',
      };
      for (const [status, access] of Object.entries(expected)) {
        expect(assignmentAccessFor(status as PaperStatus), status).toBe(access);
      }
      expect(Object.keys(expected)).toHaveLength(Object.keys(PaperStatus).length);
    });

    it('draws two empty slots when there is no round at all', () => {
      const slots = buildSlots(null, 'NEEDS_SCREENING');
      expect(slots.map((s) => [s.slotNumber, s.assignment, s.vacated])).toEqual([
        [1, null, null],
        [2, null, null],
      ]);
    });

    it('is admin-only: other roles get 403', async () => {
      for (const who of [author, a]) {
        expect(
          (await api().get('/api/v1/admin/papers').set('Authorization', who.auth)).status,
        ).toBe(403);
      }
      expect((await api().get('/api/v1/admin/papers')).status).toBe(401);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('evaluator identities stay with the editors (double-blind)', () => {
    it('appear in no author, other-evaluator or public response', async () => {
      const paper = await freshPaper('A Paper Whose Evaluators Must Stay Anonymous To Everyone');
      const s1 = (await assign(paper.id, 1, a)).body.data;
      const s2 = (await assign(paper.id, 2, b)).body.data;
      await acceptAssignment(a, s1.assignmentId);
      await acceptAssignment(b, s2.assignmentId);

      const identities = (u: TestUser) => [u.email, `${u.firstName} ${u.lastName}`, u.id];
      const sweep = async (path: string, as: TestUser | null, hidden: string[]) => {
        const req = api().get(`/api/v1${path}`);
        const res = await (as ? req.set('Authorization', as.auth) : req);
        const text = JSON.stringify(res.body);
        for (const secret of hidden) expect(text, `${path} leaked ${secret}`).not.toContain(secret);
      };

      // the author never learns who evaluates
      for (const path of [
        `/papers/${paper.id}`,
        `/papers/${paper.id}/feedback`,
        `/papers/${paper.id}/timeline`,
        '/papers',
        '/notifications',
      ]) {
        await sweep(path, author, [...identities(a), ...identities(b)]);
      }
      // evaluator 2 never learns evaluator 1 (and vice versa)
      for (const path of [
        '/evaluator/assignments',
        `/evaluator/assignments/${s2.assignmentId}`,
        '/evaluator/workload',
        '/evaluator/history',
        '/notifications',
      ]) {
        await sweep(path, b, identities(a));
      }
      for (const path of [
        '/evaluator/assignments',
        `/evaluator/assignments/${s1.assignmentId}`,
        '/notifications',
      ]) {
        await sweep(path, a, identities(b));
      }
      // an evaluator is never shown the author either
      await sweep(`/evaluator/assignments/${s1.assignmentId}`, a, [
        author.email,
        `${author.firstName} ${author.lastName}`,
      ]);
      // and the public archive knows nothing of it
      for (const path of ['/public/archive/papers', '/public/archive/volumes']) {
        await sweep(path, null, [...identities(a), ...identities(b)]);
      }
    });
  });
});
