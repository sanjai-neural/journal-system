import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  addCoAuthor,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { reviewBody } from './helpers/flow.js';
import {
  closeSubmissions,
  createConferenceDraft,
  createPublishedConference,
  inviteCommitteeMember,
  respondToCommitteeInvitation,
  reviewedConferencePaper,
  startReview,
  type ReviewedConferencePaperResult,
} from './helpers/conference-factory.js';

/**
 * Recording, replacing and clearing a conference paper's editorial decision (C3b, AGENTS.md §3.5). Never
 * touches `Paper` (no status change, no `updatedAt`) and is invisible to everyone but admins until a
 * batch-release action (C3c, not built) exists — covered by conference-decision-leak-tests.test.ts.
 */
describe('Conference decisions — record, replace, clear', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let fixture: ReviewedConferencePaperResult;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({ role: UserRole.EVALUATOR });
    e2 = await createUser({ role: UserRole.EVALUATOR });
    fixture = await reviewedConferencePaper(admin, author, e1, e2);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const decisionUrl = (paperId: string) => `/api/v1/admin/conference-papers/${paperId}/decision`;
  const record = (paperId: string, actor: TestUser, body: Record<string, unknown>) =>
    api().post(decisionUrl(paperId)).set('Authorization', actor.auth).send(body);
  const getCurrent = (paperId: string, actor: TestUser) =>
    api().get(decisionUrl(paperId)).set('Authorization', actor.auth);
  const clearDecision = (paperId: string, actor: TestUser) =>
    api().delete(decisionUrl(paperId)).set('Authorization', actor.auth).send({});

  it('GET reports canRecord:false with a reason when the paper is not DECISION_PENDING', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    const status = await getCurrent(draft.id, admin);
    expect(status.status).toBe(200);
    expect(status.body.data.canRecord).toBe(false);
    expect(status.body.data.blockedReason).toMatch(/DECISION_PENDING/);
    expect(status.body.data.decision).toBeNull();
  });

  it('GET reports canRecord:true at DECISION_PENDING', async () => {
    const status = await getCurrent(fixture.paper.id, admin);
    expect(status.status).toBe(200);
    expect(status.body.data.canRecord).toBe(true);
    expect(status.body.data.blockedReason).toBeNull();
  });

  it('a paper not yet at DECISION_PENDING refuses recording (409 DECISION_NOT_ALLOWED)', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    const res = await record(draft.id, admin, {
      outcome: 'ACCEPT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DECISION_NOT_ALLOWED');
  });

  it('a journal paper 404s (this route is conference-only)', async () => {
    const journalPaper = await submitPaperViaApi(author);
    const res = await record(journalPaper.id, admin, {
      outcome: 'ACCEPT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(res.status).toBe(404);
  });

  it('non-admins cannot reach the route', async () => {
    const res = await record(fixture.paper.id, author, {
      outcome: 'ACCEPT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(res.status).toBe(403);
  });

  it('refuses an admin with a conflict of interest (co-author by e-mail match)', async () => {
    const conflictedAdmin = await createUser({ role: UserRole.ADMIN });
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
    await addCoAuthor(author, draft.id, {
      firstName: 'Co',
      lastName: 'Author',
      email: conflictedAdmin.email,
      authorOrder: 2,
      isCorresponding: false,
    });
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('conflict-decision-original'),
      blinded: await samplePdf('conflict-decision-blinded'),
    });
    expect(upload.status).toBe(201);
    const submit = await api()
      .post(`/api/v1/papers/${draft.id}/submit`)
      .set('Authorization', author.auth);
    expect(submit.status).toBe(200);

    const e3 = await createUser({ role: UserRole.EVALUATOR });
    const e4 = await createUser({ role: UserRole.EVALUATOR });
    await screenPaper(admin, draft.id);
    for (const e of [e3, e4]) {
      await inviteCommitteeMember(admin, conference.id, e.email);
      await respondToCommitteeInvitation(e.email, 'ACCEPT');
    }
    await closeSubmissions(admin, conference.id, conference.version);
    await startReview(admin, conference.id, conference.version + 1);
    const assign = await assignEvaluators(admin, draft.id, [e3, e4]);
    expect(assign.status).toBe(201);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e3, s1.assignmentId);
    await acceptAssignment(e4, s2.assignmentId);
    for (const [evaluator, assignmentId, tag] of [
      [e3, s1.assignmentId, 'C1'],
      [e4, s2.assignmentId, 'C2'],
    ] as const) {
      const r = await api()
        .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
        .set('Authorization', evaluator.auth)
        .send(reviewBody('ACCEPT', tag));
      expect(r.status).toBe(201);
    }

    const status = await getCurrent(draft.id, conflictedAdmin);
    expect(status.body.data.canRecord).toBe(false);
    expect(status.body.data.blockedReason).toMatch(/another administrator/i);
    // A different, unconflicted admin sees the opposite for the SAME paper.
    expect((await getCurrent(draft.id, admin)).body.data.canRecord).toBe(true);

    const res = await record(draft.id, conflictedAdmin, {
      outcome: 'ACCEPT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EDITOR_CONFLICT_OF_INTEREST');
  });

  it('records a decision at DECISION_PENDING, readable via GET', async () => {
    const res = await record(fixture.paper.id, admin, {
      outcome: 'ACCEPT',
      decisionLetter: 'A clear and well-supported contribution.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({
      paperId: fixture.paper.id,
      outcome: 'ACCEPT',
      isOverride: false,
      previousDecisionId: null,
      releasedAt: null,
    });

    const get = await getCurrent(fixture.paper.id, admin);
    expect(get.status).toBe(200);
    expect(get.body.data.decision.outcome).toBe('ACCEPT');
    expect(get.body.data.canRecord).toBe(true);
    expect(get.body.data.blockedReason).toBeNull();
  });

  it('rejects a short decision letter and an invalid outcome', async () => {
    const tooShort = await record(fixture.paper.id, admin, {
      outcome: 'ACCEPT',
      decisionLetter: 'short',
    });
    expect(tooShort.status).toBe(400);
    const badOutcome = await record(fixture.paper.id, admin, {
      outcome: 'MAJOR_REVISION',
      decisionLetter: 'x'.repeat(25),
    });
    expect(badOutcome.status).toBe(400);
  });

  it('replacing without overrideReason is refused; with one, it replaces and chains previousDecisionId', async () => {
    const noReason = await record(fixture.paper.id, admin, {
      outcome: 'REJECT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('VALIDATION_ERROR');

    const before = await getCurrent(fixture.paper.id, admin);
    const previousId = before.body.data.decision.id;

    const replaced = await record(fixture.paper.id, admin, {
      outcome: 'REJECT',
      decisionLetter: 'On reflection, this does not meet the bar.',
      overrideReason: 'A second reviewer-level concern surfaced after the first read.',
    });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(201);
    expect(replaced.body.data).toMatchObject({
      outcome: 'REJECT',
      isOverride: true,
      previousDecisionId: previousId,
    });

    const current = await getCurrent(fixture.paper.id, admin);
    expect(current.body.data.decision.id).toBe(replaced.body.data.id);
    expect(current.body.data.decision.outcome).toBe('REJECT');

    // Exactly one current decision, enforced by the partial unique index too (not just service logic).
    const rows = await prisma.conferenceDecision.findMany({ where: { paperId: fixture.paper.id } });
    expect(rows.filter((r) => r.isCurrent)).toHaveLength(1);
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it('clears the current decision, no replacement', async () => {
    const cleared = await clearDecision(fixture.paper.id, admin);
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    const after = await getCurrent(fixture.paper.id, admin);
    expect(after.body.data.decision).toBeNull();
  });

  it('refuses to clear when there is no current decision', async () => {
    const res = await clearDecision(fixture.paper.id, admin);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NO_CURRENT_DECISION');
  });

  it('refuses to replace or clear once the decision is released', async () => {
    const recorded = await record(fixture.paper.id, admin, {
      outcome: 'ACCEPT',
      decisionLetter: 'x'.repeat(25),
    });
    expect(recorded.status).toBe(201);
    await prisma.conferenceDecision.update({
      where: { id: recorded.body.data.id },
      data: { releasedAt: new Date() },
    });

    const replaceAttempt = await record(fixture.paper.id, admin, {
      outcome: 'REJECT',
      decisionLetter: 'x'.repeat(25),
      overrideReason: 'x'.repeat(30),
    });
    expect(replaceAttempt.status).toBe(409);
    expect(replaceAttempt.body.error.code).toBe('DECISION_ALREADY_RELEASED');

    const clearAttempt = await clearDecision(fixture.paper.id, admin);
    expect(clearAttempt.status).toBe(409);
    expect(clearAttempt.body.error.code).toBe('DECISION_ALREADY_RELEASED');
  });
});
