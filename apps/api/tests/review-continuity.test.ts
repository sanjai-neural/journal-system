import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RoundStatus, UserRole } from '@prisma/client';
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
import { reviewBody, DECISION_LETTER } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { AuditService } from '../src/modules/audit/audit.service.js';

/**
 * Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §3, §5): the panel bootstrapped on round 1
 * is re-invited for later rounds instead of letting an editor pick a fresh pair each time, free-choice
 * assignment is refused once a panel exists, replacement at accept-time keeps the panel current, and
 * the paper may have at most 3 real (non-editor-only, non-cancelled) review rounds.
 */

const submitReview = (evaluator: TestUser, assignmentId: string, body: Record<string, unknown>) =>
  api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
    .set('Authorization', evaluator.auth)
    .send(body);

const decide = (
  admin: TestUser,
  paperId: string,
  decisionType: string,
  extra: Record<string, unknown> = {},
) =>
  api()
    .post(`/api/v1/admin/papers/${paperId}/decisions`)
    .set('Authorization', admin.auth)
    .send({ decisionType, decisionLetter: DECISION_LETTER, ...extra });

const revisionRequest = async (author: TestUser, paperId: string) => {
  const unique = Math.random().toString(36).slice(2);
  return api()
    .post(`/api/v1/papers/${paperId}/revisions`)
    .set('Authorization', author.auth)
    .attach('manuscript', await samplePdf(`rev-original-${unique}`), 'revised.pdf')
    .attach('blindedManuscript', await samplePdf(`rev-blinded-${unique}`), 'revised-blinded.pdf')
    .attach('rebuttalLetter', await samplePdf(`rev-response-${unique}`), 'response.pdf')
    .field('changeSummary', 'Addressed every reviewer comment in the resubmission.')
    .field('blindedConfirmed', 'true');
};

const statusOf = async (paperId: string) =>
  (await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status;

const panelOf = (paperId: string) =>
  prisma.reviewPanelMember.findMany({
    where: { paperId },
    orderBy: [{ slotNumber: 'asc' }, { assignedAt: 'asc' }],
  });

describe('evaluator continuity — panel bootstrap, continuation, replacement, cap', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let e3: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    e2 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    e3 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    await stepUpAdmin(admin);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('bootstraps the panel only when round 1 actually starts both committed slots, never before', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Bootstrap Timing Study' });
    await screenPaper(admin, paper.id);
    const res = await assignEvaluators(admin, paper.id, [e1, e2]);
    expect(res.status).toBe(201);
    const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;

    expect(await panelOf(paper.id)).toEqual([]); // mutation (a) guard: nothing before both accept

    await acceptAssignment(e1, s1.assignmentId);
    expect(await panelOf(paper.id)).toEqual([]); // still nothing with only one slot committed

    await acceptAssignment(e2, s2.assignmentId);
    const panel = await panelOf(paper.id);
    expect(panel).toHaveLength(2);
    expect(panel.map((m) => [m.slotNumber, m.evaluatorId, m.replacedAt])).toEqual([
      [1, e1.id, null],
      [2, e2.id, null],
    ]);
  });

  it('refuses free assignEvaluators once a panel exists, and continueWithPanel re-invites the same two evaluators', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Round Two Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'R1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'R1E2'));
    expect((await decide(admin, paper.id, 'MINOR_REVISION')).status).toBe(201);
    expect((await revisionRequest(author, paper.id)).status).toBe(201);
    expect(await statusOf(paper.id)).toBe('REVISION_SUBMITTED');

    // mutation (b) guard: a fresh, free choice of evaluators must be refused, not silently allowed
    const free = await assignEvaluators(admin, paper.id, [e1, e2]);
    expect(free.status).toBe(409);
    expect(free.body.error.code).toBe('CONTINUITY_PANEL_EXISTS');

    const cont = await continueWithPanel(admin, paper.id);
    expect(cont.status).toBe(201);
    expect(cont.body.data.reviewRoundNumber).toBe(2);
    expect(cont.body.data.vacantSlots).toEqual([]);
    const assignments = cont.body.data.assignments as Array<{
      assignmentId: string;
      slotNumber: number;
      evaluatorId: string;
    }>;
    expect(assignments.map((a) => [a.slotNumber, a.evaluatorId]).sort()).toEqual([
      [1, e1.id],
      [2, e2.id],
    ]);

    const round2 = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id, roundNumber: 2 },
      include: { paperVersion: true },
    });
    expect(round2.paperVersion.versionNumber).toBe(2); // Rule 13

    const a1 = assignments.find((a) => a.evaluatorId === e1.id)!.assignmentId;
    const a2 = assignments.find((a) => a.evaluatorId === e2.id)!.assignmentId;
    await acceptAssignment(e1, a1);
    await acceptAssignment(e2, a2);
    expect(await statusOf(paper.id)).toBe('UNDER_REVIEW');
    await submitReview(e1, a1, reviewBody('ACCEPT', 'R2E1'));
    await submitReview(e2, a2, reviewBody('ACCEPT', 'R2E2'));
    expect((await decide(admin, paper.id, 'ACCEPT')).body.data.paperStatus).toBe('ACCEPTED');
  });

  it('exposes the current panel over GET /admin/papers/:paperId/review-panel', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Panel Read Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);

    const res = await api()
      .get(`/api/v1/admin/papers/${paper.id}/review-panel`)
      .set('Authorization', admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.members).toHaveLength(2);
    expect(
      res.body.data.members.map((m: { slotNumber: number; evaluatorId: string }) => [
        m.slotNumber,
        m.evaluatorId,
      ]),
    ).toEqual([
      [1, e1.id],
      [2, e2.id],
    ]);
    expect(res.body.data.members[0].establishedInRound).toBe(1);
  });

  it('replaces a panel slot at accept-time, and round 3 continues with the replacement, not the original', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Replacement Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'RR1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'RR1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const r2 = await continueWithPanel(admin, paper.id);
    const r2Assignments = r2.body.data.assignments as Array<{
      assignmentId: string;
      slotNumber: number;
      evaluatorId: string;
    }>;
    const r2a1 = r2Assignments.find((a) => a.evaluatorId === e1.id)!;
    const r2a2 = r2Assignments.find((a) => a.evaluatorId === e2.id)!;

    // e2 declines round 2; the admin replaces slot 2 with e3, who accepts
    await api()
      .post(`/api/v1/evaluator/assignments/${r2a2.assignmentId}/respond`)
      .set('Authorization', e2.auth)
      .send({ action: 'DECLINE', declineReason: 'No longer available' });
    const replace = await api()
      .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/2/replace`)
      .set('Authorization', admin.auth)
      .send({ evaluatorId: e3.id });
    expect(replace.status).toBe(201);
    const newAssignmentId = replace.body.data.assignmentId as string;
    await acceptAssignment(e3, newAssignmentId);

    // mutation (i) guard: the panel now says slot 2 = e3, not e2
    const panel = await panelOf(paper.id);
    const slot2 = panel.filter((m) => m.slotNumber === 2);
    expect(slot2).toHaveLength(2);
    expect(slot2.find((m) => m.evaluatorId === e2.id)?.replacedAt).not.toBeNull();
    expect(slot2.find((m) => m.evaluatorId === e3.id)?.replacedAt).toBeNull();

    // mutation (r) guard: the closed row records WHO replaced it (the admin who called replaceSlot) and why
    const closedSlot2 = slot2.find((m) => m.evaluatorId === e2.id)!;
    expect(closedSlot2.replacedById).toBe(admin.id);
    expect(closedSlot2.replaceReason).toBeTruthy();

    // mutation (h) guard: e2, now replaced, can no longer reach the manuscript through the old assignment
    const stale = await api()
      .get(`/api/v1/evaluator/assignments/${r2a2.assignmentId}/manuscript`)
      .set('Authorization', e2.auth);
    expect(stale.status).toBe(403);

    await acceptAssignment(e1, r2a1.assignmentId);
    await submitReview(e1, r2a1.assignmentId, reviewBody('ACCEPT', 'RR2E1'));
    await submitReview(e3, newAssignmentId, reviewBody('MINOR_REVISION', 'RR2E3'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const r3 = await continueWithPanel(admin, paper.id);
    expect(r3.status).toBe(201);
    const r3Assignments = r3.body.data.assignments as Array<{ evaluatorId: string }>;
    expect(r3Assignments.map((a) => a.evaluatorId).sort()).toEqual([e1.id, e3.id].sort());
    expect(r3Assignments.some((a) => a.evaluatorId === e2.id)).toBe(false);
  });

  it('caps a paper at 3 real review rounds: a 4th is refused by continueWithPanel and by a revision decision', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Cap Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    let [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'C1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'C1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION'); // round 1 real, decided

    for (let round = 2; round <= 3; round++) {
      await revisionRequest(author, paper.id);
      const cont = await continueWithPanel(admin, paper.id);
      expect(cont.status).toBe(201);
      const assignments = cont.body.data.assignments as Array<{
        assignmentId: string;
        evaluatorId: string;
      }>;
      s1 = assignments.find((a) => a.evaluatorId === e1.id)!;
      s2 = assignments.find((a) => a.evaluatorId === e2.id)!;
      await acceptAssignment(e1, s1.assignmentId);
      await acceptAssignment(e2, s2.assignmentId);
      await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', `C${round}E1`));
      await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', `C${round}E2`));
      if (round < 3) {
        await decide(admin, paper.id, 'MINOR_REVISION');
      }
    }

    const rounds = await prisma.reviewRound.count({ where: { paperId: paper.id } });
    expect(rounds).toBe(3);

    // mutation (d) guard: round 3 is the 3rd real round — a revision decision must be refused
    const revisionAtCap = await decide(admin, paper.id, 'MINOR_REVISION');
    expect(revisionAtCap.status).toBe(409);
    expect(revisionAtCap.body.error.code).toBe('REVIEW_ROUND_CAP_REACHED');

    // ACCEPT/REJECT remain possible at the cap
    expect((await decide(admin, paper.id, 'ACCEPT')).status).toBe(201);
    expect(await statusOf(paper.id)).toBe('ACCEPTED');
  });

  it('mutation (d): overrideDecision also refuses a revision verdict once a paper is at the 3-real-round cap', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Override Cap Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    let [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'OC1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'OC1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');

    for (let round = 2; round <= 3; round++) {
      await revisionRequest(author, paper.id);
      const cont = await continueWithPanel(admin, paper.id);
      const assignments = cont.body.data.assignments as Array<{
        assignmentId: string;
        evaluatorId: string;
      }>;
      s1 = assignments.find((a) => a.evaluatorId === e1.id)!;
      s2 = assignments.find((a) => a.evaluatorId === e2.id)!;
      await acceptAssignment(e1, s1.assignmentId);
      await acceptAssignment(e2, s2.assignmentId);
      await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', `OC${round}E1`));
      await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', `OC${round}E2`));
      await decide(admin, paper.id, round < 3 ? 'MINOR_REVISION' : 'REJECT');
    }
    expect(await statusOf(paper.id)).toBe('REJECTED');

    const override = await api()
      .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
      .set('Authorization', admin.auth)
      .send({
        newDecisionType: 'MINOR_REVISION',
        decisionLetter: DECISION_LETTER,
        overrideReason: 'Reassessment after reconsidering the reviewers’ final comments in full.',
      });
    expect(override.status).toBe(409);
    expect(override.body.error.code).toBe('REVIEW_ROUND_CAP_REACHED');
    expect(await statusOf(paper.id)).toBe('REJECTED'); // untouched
  });

  it('does not count a CANCELLED real round toward the cap, in the continueWithPanel service check too', async () => {
    // Direct-insert setup (same technique as review-panel-migration.test.ts's trigger test): this state
    // — 2 completed real rounds plus 1 cancelled real round — is only reachable in the live API through
    // endReview, which terminates the paper; we need it mid-flight to exercise the SERVICE-level check
    // (continueWithPanel), not just the DB trigger already covered in review-panel-migration.test.ts.
    const paper = await submitPaperViaApi(author, { title: 'Continuity Cancelled Round Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'CC1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'CC1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const round1 = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id, roundNumber: 1 },
    });
    const version = await prisma.paperVersion.findFirstOrThrow({
      where: { paperId: paper.id, versionNumber: 2 },
    });
    // Fabricate round 2 (COMPLETED, real) and round 3 (CANCELLED, real) directly, then let the live
    // paper sit at REVISION_SUBMITTED as if round 3 had been cancelled by an admin action.
    await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 2,
        status: RoundStatus.COMPLETED,
        isEditorOnly: false,
        targetDeadline: round1.targetDeadline,
        startedAt: round1.startedAt,
        completedAt: new Date(),
      },
    });
    await prisma.reviewRound.create({
      data: {
        paperId: paper.id,
        paperVersionId: version.id,
        roundNumber: 3,
        status: RoundStatus.CANCELLED,
        isEditorOnly: false,
        targetDeadline: round1.targetDeadline,
      },
    });

    // 3 real round rows exist, but one is CANCELLED, so only 2 count — the 3rd real (counted) round
    // must still be allowed to open.
    const cont = await continueWithPanel(admin, paper.id);
    expect(cont.status).toBe(201);
    expect(cont.body.data.reviewRoundNumber).toBe(4);
  });

  it('mutation (c): continueWithPanel itself refuses to open a 4th real round, not only the decision-level check', async () => {
    // This exact state (3 real, non-cancelled rounds, paper still REVISION_SUBMITTED) is never reachable
    // through the live API — the decision-level check (mutation d) already refuses the revision decision
    // that would get a paper to its 4th round. Fabricated directly to prove continueWithPanel carries its
    // own independent cap check too, not just a side effect of the decision-level one.
    const paper = await submitPaperViaApi(author, { title: 'Continuity Direct Cap Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'DC1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'DC1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const round1 = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id, roundNumber: 1 },
    });
    const version = await prisma.paperVersion.findFirstOrThrow({
      where: { paperId: paper.id, versionNumber: 2 },
    });
    for (const roundNumber of [2, 3]) {
      await prisma.reviewRound.create({
        data: {
          paperId: paper.id,
          paperVersionId: version.id,
          roundNumber,
          status: RoundStatus.COMPLETED,
          isEditorOnly: false,
          targetDeadline: round1.targetDeadline,
          startedAt: round1.startedAt,
          completedAt: new Date(),
        },
      });
    }

    const cont = await continueWithPanel(admin, paper.id);
    expect(cont.status).toBe(409);
    expect(cont.body.error.code).toBe('REVIEW_ROUND_CAP_REACHED');
    expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(3);
  });

  it('mutation (r): replacedById is the replacing admin; NULL only for a system-closed row with no creation audit', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity ReplacedBy Null Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'RB1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'RB1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const cont = await continueWithPanel(admin, paper.id);
    const r2 = cont.body.data.assignments as Array<{ assignmentId: string; evaluatorId: string }>;
    const r2a2 = r2.find((a) => a.evaluatorId === e2.id)!;

    // e2 declines round 2, leaving slot 2 vacant (no active assignment) — an ordinary, API-driven decline.
    await api()
      .post(`/api/v1/evaluator/assignments/${r2a2.assignmentId}/respond`)
      .set('Authorization', e2.auth)
      .send({ action: 'DECLINE', declineReason: 'Unavailable' });

    // Directly fabricate a "system-created" successor assignment for the vacant slot — bypassing
    // createInvitedAssignment entirely, so no REVIEW_ASSIGNMENT_CREATED audit row exists for it. This is
    // design §3.4's documented completeness case: every live caller (assignEvaluators, replaceSlot,
    // assignSlot, continueWithPanel) always goes through createInvitedAssignment, so replacedById can only
    // fall back to NULL in a state the live API itself cannot reach — not because it is untested.
    const round2 = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id, roundNumber: 2 },
    });
    const systemAssignment = await prisma.reviewAssignment.create({
      data: {
        reviewRoundId: round2.id,
        evaluatorId: e3.id,
        slotNumber: 2,
        deadlineAt: round2.targetDeadline,
      },
    });
    await prisma.invitationToken.create({
      data: {
        email: e3.email,
        tokenHash: `test-${Math.random().toString(36).slice(2)}`,
        purpose: 'REVIEW_INVITATION',
        assignmentId: systemAssignment.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    await acceptAssignment(e3, systemAssignment.id);

    const panel = await panelOf(paper.id);
    const slot2 = panel.filter((m) => m.slotNumber === 2);
    expect(slot2).toHaveLength(2);
    const closedByDecline = slot2.find((m) => m.evaluatorId === e2.id)!;
    expect(closedByDecline.replacedAt).not.toBeNull();
    expect(closedByDecline.replacedById).toBeNull();
    expect(closedByDecline.replaceReason).toBeTruthy();
    expect(slot2.find((m) => m.evaluatorId === e3.id)?.replacedAt).toBeNull();
  });

  it('vacant slot: an unavailable panel evaluator is skipped, not fatal, and the admin fills it via replaceSlot', async () => {
    const unavailable = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    const paper = await submitPaperViaApi(author, { title: 'Continuity Vacant Slot Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, unavailable]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(unavailable, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'VS1E1'));
    await submitReview(unavailable, s2.assignmentId, reviewBody('MINOR_REVISION', 'VS1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    // Between rounds, this panel evaluator's account becomes inactive — an unrelated admin action.
    await prisma.user.update({ where: { id: unavailable.id }, data: { isActive: false } });

    const cont = await continueWithPanel(admin, paper.id);
    expect(cont.status).toBe(201);
    expect(cont.body.data.reviewRoundNumber).toBe(2);
    const assignments = cont.body.data.assignments as Array<{
      assignmentId: string;
      slotNumber: number;
      evaluatorId: string;
    }>;
    expect(assignments).toHaveLength(1);
    expect(assignments[0]).toMatchObject({ slotNumber: 1, evaluatorId: e1.id });
    const vacant = cont.body.data.vacantSlots as Array<{
      slotNumber: number;
      evaluatorId: string;
      reason: string;
    }>;
    expect(vacant).toHaveLength(1);
    expect(vacant[0].slotNumber).toBe(2);
    expect(vacant[0].evaluatorId).toBe(unavailable.id);
    expect(vacant[0].reason).toBeTruthy();
    // Non-leaky: this response is admin-only, but the reason must still never mention the author or
    // manuscript — it is about the evaluator's own eligibility, nothing else.
    expect(vacant[0].reason).not.toMatch(/author|manuscript|title/i);

    const round2 = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id, roundNumber: 2 },
    });
    expect(round2.status).toBe(RoundStatus.PENDING); // only one slot committed; the round hasn't started
    expect(await statusOf(paper.id)).toBe('REVISION_SUBMITTED'); // unchanged

    const vacantAudit = await prisma.auditLog.findFirst({
      where: { action: 'REVIEW_PANEL_SLOT_VACANT_ON_CONTINUATION', entityId: round2.id },
    });
    expect(vacantAudit).not.toBeNull();
    expect((vacantAudit!.details as Record<string, unknown>).evaluatorId).toBe(unavailable.id);

    // The admin fills the vacant slot with a fresh evaluator via the existing replaceSlot path.
    const e4 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    const replace = await api()
      .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/2/replace`)
      .set('Authorization', admin.auth)
      .send({ evaluatorId: e4.id });
    expect(replace.status).toBe(201);
    await acceptAssignment(e1, assignments[0].assignmentId); // slot 1's own invitation still needs accepting
    await acceptAssignment(e4, replace.body.data.assignmentId as string);
    expect(await statusOf(paper.id)).toBe('UNDER_REVIEW'); // both slots now committed

    const panel = await panelOf(paper.id);
    const slot2 = panel.filter((m) => m.slotNumber === 2);
    expect(slot2.find((m) => m.evaluatorId === unavailable.id)?.replacedAt).not.toBeNull();
    expect(slot2.find((m) => m.evaluatorId === e4.id)?.replacedAt).toBeNull();
  });

  it('atomicity: a failure inside continueWithPanel rolls back the whole transaction, not just the failing part', async () => {
    const paper = await submitPaperViaApi(author, { title: 'Continuity Atomicity Study' });
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    await submitReview(e1, s1.assignmentId, reviewBody('ACCEPT', 'AT1E1'));
    await submitReview(e2, s2.assignmentId, reviewBody('MINOR_REVISION', 'AT1E2'));
    await decide(admin, paper.id, 'MINOR_REVISION');
    await revisionRequest(author, paper.id);

    const before = {
      rounds: await prisma.reviewRound.count({ where: { paperId: paper.id } }),
      assignments: await prisma.reviewAssignment.count({
        where: { reviewRound: { paperId: paper.id } },
      }),
      notifications: await prisma.notification.count(),
      auditRows: await prisma.auditLog.count(),
      panel: await panelOf(paper.id),
      status: await statusOf(paper.id),
    };

    // Inject a failure AFTER both panel slots have already been created inside continueWithPanel's one
    // transaction (the final per-round audit write, made once both slots are processed) — proving that a
    // failure past the point where the first slot "succeeded" still rolls back everything, not only the
    // part that failed.
    const realRecord = AuditService.record.bind(AuditService);
    const spy = vi.spyOn(AuditService, 'record').mockImplementation(async (client, entry) => {
      if (entry.action === 'REVIEW_ROUND_CREATED') {
        throw new Error('INJECTED_FAILURE: simulated crash after both panel slots were created');
      }
      return realRecord(client, entry);
    });
    let res: { status: number };
    try {
      res = await continueWithPanel(admin, paper.id);
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(500); // the injected failure is a generic error, not a clean AppError

    // Nothing from the failed attempt persists: round, assignments, audit rows and notifications all
    // rolled back together, because they were all written inside the one transaction.
    expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(before.rounds);
    expect(
      await prisma.reviewAssignment.count({ where: { reviewRound: { paperId: paper.id } } }),
    ).toBe(before.assignments);
    expect(await prisma.notification.count()).toBe(before.notifications);
    expect(await prisma.auditLog.count()).toBe(before.auditRows);
    expect(await panelOf(paper.id)).toEqual(before.panel);
    expect(await statusOf(paper.id)).toBe(before.status);

    // Cleanly retryable afterward — no half-state left behind to trip up a retry.
    const retry = await continueWithPanel(admin, paper.id);
    expect(retry.status).toBe(201);
  });
});
