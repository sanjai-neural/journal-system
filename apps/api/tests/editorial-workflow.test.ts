import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, PaperStatus, RoundStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  continueWithPanel,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import { stepUpAdmin } from './helpers/two-factor.js';

const CRITERIA = [
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS',
] as const;

const review = (recommendation: string, tag: string) => ({
  recommendation,
  scores: CRITERIA.map((criterion, i) => ({
    criterion,
    score: 3 + (i % 3),
    remarks: `${tag}-remark-${i}`,
  })),
  commentsForAuthor: `${tag}: The methodology section is well structured but the evaluation should include additional baselines and ablations.`,
  confidentialComments: `${tag}-CONFIDENTIAL-EDITOR-NOTE`,
  readyToPublish: true,
});

const LETTER =
  'Dear Author, following careful consideration of the independent reviews we have reached the decision below.';
const CHANGE_SUMMARY =
  'We added three baselines, an ablation study, and rewrote Section 4 following the reviewers’ comments in detail.';

describe('Editorial decisions, revisions, overrides & withdrawal (Phase 7)', () => {
  let admin: TestUser;
  let author: TestUser;
  let otherAuthor: TestUser;
  let e1: TestUser;
  let e2: TestUser;

  const submitReview = (evaluator: TestUser, assignmentId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(body);

  /** submitted → screened → assigned → accepted → both reviews in → DECISION_PENDING */
  const reviewedPaper = async (
    title = 'Efficient Garbage Collection For Latency Sensitive Services',
  ) => {
    const paper = await submitPaperViaApi(author, { title });
    await screenPaper(admin, paper.id);
    const res = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, s1.assignmentId);
    await acceptAssignment(e2, s2.assignmentId);
    expect((await submitReview(e1, s1.assignmentId, review('ACCEPT', 'E1'))).status).toBe(201);
    expect((await submitReview(e2, s2.assignmentId, review('MAJOR_REVISION', 'E2'))).status).toBe(
      201,
    );
    return { paper, a1: s1.assignmentId, a2: s2.assignmentId };
  };

  const decide = (paperId: string, decisionType: string, extra: Record<string, unknown> = {}) =>
    api()
      .post(`/api/v1/admin/papers/${paperId}/decisions`)
      .set('Authorization', admin.auth)
      .send({ decisionType, decisionLetter: LETTER, ...extra });

  const statusOf = async (paperId: string) =>
    (await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status;

  const revisionRequest = async (
    author_: TestUser,
    paperId: string,
    overrides: { omit?: string[]; summary?: string; confirm?: boolean } = {},
  ) => {
    let req = api().post(`/api/v1/papers/${paperId}/revisions`).set('Authorization', author_.auth);
    const unique = Math.random().toString(36).slice(2);
    if (!overrides.omit?.includes('manuscript'))
      req = req.attach(
        'manuscript',
        await samplePdf(`rev-original-${unique}`, { author: 'Dr. Identifiable Author' }),
        'revised.pdf',
      );
    if (!overrides.omit?.includes('blindedManuscript'))
      req = req.attach(
        'blindedManuscript',
        await samplePdf(`rev-blinded-${unique}`),
        'revised-blinded.pdf',
      );
    if (!overrides.omit?.includes('rebuttalLetter'))
      req = req.attach('rebuttalLetter', await samplePdf(`rev-response-${unique}`), 'response.pdf');
    req = req.field('changeSummary', overrides.summary ?? CHANGE_SUMMARY);
    if (overrides.confirm !== false) req = req.field('blindedConfirmed', 'true');
    return req;
  };

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN, firstName: 'Edith', lastName: 'Editor' });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@ivory-tower.example.edu',
    });
    otherAuthor = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Alan',
      lastName: 'Turing',
      email: 'alan@rev-one.org',
      maxActiveReviews: 100,
    });
    e2 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Claude',
      lastName: 'Shannon',
      email: 'claude@rev-two.org',
      maxActiveReviews: 100,
    });
    await stepUpAdmin(admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -----------------------------------------------------------------------------------------
  describe('decision studio and formal decisions', () => {
    it('shows editors both reviews with identities and confidential notes (editors only)', async () => {
      const { paper } = await reviewedPaper();
      const res = await api()
        .get(`/api/v1/admin/papers/${paper.id}/reviews`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        roundNumber: 1,
        paperVersionNumber: 1,
        roundStatus: 'COMPLETED',
        isEditorOnly: false,
        currentDecision: null,
      });
      expect(res.body.data.reviews).toHaveLength(2);
      const [r1, r2] = res.body.data.reviews;
      expect(r1).toMatchObject({
        slotNumber: 1,
        evaluatorName: 'Alan Turing',
        evaluatorEmail: 'alan@rev-one.org',
        recommendation: 'ACCEPT',
        confidentialComments: 'E1-CONFIDENTIAL-EDITOR-NOTE',
      });
      expect(r2).toMatchObject({
        slotNumber: 2,
        evaluatorName: 'Claude Shannon',
        recommendation: 'MAJOR_REVISION',
      });
      expect(r1.scores).toHaveLength(6);

      expect(
        (
          await api()
            .get(`/api/v1/admin/papers/${paper.id}/reviews`)
            .set('Authorization', author.auth)
        ).status,
      ).toBe(403);
      expect(
        (await api().get(`/api/v1/admin/papers/${paper.id}/reviews`).set('Authorization', e1.auth))
          .status,
      ).toBe(403);
      const none = await submitPaperViaApi(author);
      expect(
        (
          await api()
            .get(`/api/v1/admin/papers/${none.id}/reviews`)
            .set('Authorization', admin.auth)
        ).status,
      ).toBe(404);
    });

    it('only admins may decide, only while DECISION_PENDING, with a substantive letter', async () => {
      const { paper } = await reviewedPaper();
      for (const actor of [author, e1]) {
        const res = await api()
          .post(`/api/v1/admin/papers/${paper.id}/decisions`)
          .set('Authorization', actor.auth)
          .send({ decisionType: 'ACCEPT', decisionLetter: LETTER });
        expect(res.status).toBe(403);
      }
      expect((await decide(paper.id, 'ACCEPT', { decisionLetter: 'too short' })).status).toBe(400);
      expect((await decide(paper.id, 'MAYBE')).status).toBe(400);

      const early = await submitPaperViaApi(author);
      const wrongState = await decide(early.id, 'ACCEPT');
      expect(wrongState.status).toBe(409);
      expect(wrongState.body.error.code).toBe('DECISION_NOT_ALLOWED');
    });

    it('keeps the decision separate from evaluator recommendations and notifies the author', async () => {
      const { paper } = await reviewedPaper();
      outbox.clear();
      const res = await decide(paper.id, 'MINOR_REVISION', { revisionDeadlineDays: 10 });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        paperStatus: 'REVISION_REQUIRED',
        decisionType: 'MINOR_REVISION',
        isCurrent: true,
        isOverride: false,
        previousDecisionId: null,
      });

      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      const days = ((stored.revisionDeadline as Date).getTime() - Date.now()) / 864e5;
      expect(days).toBeGreaterThan(9.9);
      expect(days).toBeLessThan(10.1);

      // Rule 10: recommendations remain exactly as the evaluators submitted them
      const recs = (
        await prisma.review.findMany({
          where: { assignment: { reviewRound: { paperId: paper.id } } },
          orderBy: { assignment: { slotNumber: 'asc' } },
        })
      ).map((r) => r.recommendation);
      expect(recs).toEqual(['ACCEPT', 'MAJOR_REVISION']);
      expect(
        (await prisma.editorialDecision.findFirstOrThrow({ where: { paperId: paper.id } }))
          .decisionType,
      ).toBe('MINOR_REVISION');

      expect(
        await prisma.notification.count({
          where: { userId: author.id, type: 'REVISION_REQUESTED' },
        }),
      ).toBeGreaterThanOrEqual(1);
      const mail = outbox.to(author.email).find((m) => m.subject.includes('Editorial decision'));
      expect(mail?.text).toContain(LETTER);
      expect(mail?.subject).toContain('Minor revision required');
      // The e-mail never reveals evaluator identity or confidential comments
      expect(`${mail?.text}${mail?.html}`).not.toMatch(/Turing|Shannon|CONFIDENTIAL/);

      expect((await decide(paper.id, 'ACCEPT')).status).toBe(409); // already decided → use override
    });

    it('maps ACCEPT and REJECT to ACCEPTED and REJECTED and applies default revision windows', async () => {
      const accepted = await reviewedPaper(
        'Accepted Manuscript On Probabilistic Programming Languages',
      );
      expect((await decide(accepted.paper.id, 'ACCEPT')).body.data.paperStatus).toBe('ACCEPTED');
      expect(
        (await prisma.paper.findUniqueOrThrow({ where: { id: accepted.paper.id } }))
          .revisionDeadline,
      ).toBeNull();

      const rejected = await reviewedPaper('Rejected Manuscript On Perpetual Motion Compilers');
      expect((await decide(rejected.paper.id, 'REJECT')).body.data.paperStatus).toBe('REJECTED');

      const major = await reviewedPaper('Major Revision Manuscript On Approximate Computing');
      await decide(major.paper.id, 'MAJOR_REVISION');
      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: major.paper.id } });
      const days = ((stored.revisionDeadline as Date).getTime() - Date.now()) / 864e5;
      expect(days).toBeGreaterThan(44.9);
      expect(days).toBeLessThan(45.1);
    });

    it('makes decisions permanent at the database level', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'REJECT');
      const decision = await prisma.editorialDecision.findFirstOrThrow({
        where: { paperId: paper.id },
      });
      await expect(
        prisma.editorialDecision.update({
          where: { id: decision.id },
          data: { decisionLetter: 'rewritten history' },
        }),
      ).rejects.toThrow(/permanent/);
      await expect(prisma.editorialDecision.delete({ where: { id: decision.id } })).rejects.toThrow(
        /cannot be deleted/,
      );
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('author feedback & timeline (double-blind, Rules 8–10)', () => {
    it('reveals nothing before a decision exists', async () => {
      const { paper } = await reviewedPaper();
      const res = await api()
        .get(`/api/v1/papers/${paper.id}/feedback`)
        .set('Authorization', author.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ paperStatus: 'DECISION_PENDING', rounds: [] });
      expect(JSON.stringify(res.body)).not.toMatch(/E1-remark|E2-remark|CONFIDENTIAL/);
    });

    it('after the decision, shows anonymised reviews without recommendations, confidential notes or identities', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'MAJOR_REVISION');
      const res = await api()
        .get(`/api/v1/papers/${paper.id}/feedback`)
        .set('Authorization', author.auth);
      expect(res.status).toBe(200);
      const [round] = res.body.data.rounds;
      expect(round).toMatchObject({ roundNumber: 1, versionNumber: 1 });
      expect(round.decision).toMatchObject({
        decisionType: 'MAJOR_REVISION',
        decisionLetter: LETTER,
        isOverride: false,
      });
      expect(round.reviews.map((r: { label: string }) => r.label)).toEqual([
        'Reviewer 1',
        'Reviewer 2',
      ]);
      expect(round.reviews[0].commentsForAuthor).toContain('E1:');
      expect(round.reviews[0].scores).toHaveLength(6);
      expect(round.reviews[0].scores[0].remarks).toBe('E1-remark-0');

      const raw = JSON.stringify(res.body);
      expect(raw).not.toMatch(
        /CONFIDENTIAL|confidentialComments|recommendation|Turing|Shannon|rev-one|rev-two|evaluatorId|assignmentId/,
      );
    });

    it('is limited to the owning author', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'REJECT');
      expect((await api().get(`/api/v1/papers/${paper.id}/feedback`)).status).toBe(401);
      expect(
        (
          await api()
            .get(`/api/v1/papers/${paper.id}/feedback`)
            .set('Authorization', otherAuthor.auth)
        ).status,
      ).toBe(403);
      expect(
        (await api().get(`/api/v1/papers/${paper.id}/feedback`).set('Authorization', e1.auth))
          .status,
      ).toBe(403);
      expect(
        (await api().get(`/api/v1/papers/${paper.id}/feedback`).set('Authorization', admin.auth))
          .status,
      ).toBe(403);
      expect(
        (
          await api()
            .get(`/api/v1/papers/${paper.id}/timeline`)
            .set('Authorization', otherAuthor.auth)
        ).status,
      ).toBe(403);
    });

    it('presents a lifecycle timeline using author-safe wording only', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'ACCEPT');
      const res = await api()
        .get(`/api/v1/papers/${paper.id}/timeline`)
        .set('Authorization', author.auth);
      expect(res.status).toBe(200);
      const labels = res.body.data.map((e: { label: string }) => e.label);
      expect(labels).toEqual([
        'Manuscript submitted',
        'Editorial screening started',
        'Passed editorial screening',
        'Peer review started',
        'Peer review complete — awaiting editorial decision',
        'Accepted for publication',
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/Turing|Shannon|evaluator|slot/i);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('revision cycle (immutable versions, Rule 12)', () => {
    it('refuses revisions unless the editors requested one, and validates every input', async () => {
      const { paper } = await reviewedPaper();
      const early = await await revisionRequest(author, paper.id);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('REVISION_NOT_REQUESTED');

      await decide(paper.id, 'MINOR_REVISION');
      expect((await revisionRequest(otherAuthor, paper.id)).status).toBe(403);
      for (const omit of ['manuscript', 'blindedManuscript', 'rebuttalLetter']) {
        expect(
          (await revisionRequest(author, paper.id, { omit: [omit] })).status,
          `missing ${omit}`,
        ).toBe(400);
      }
      expect((await revisionRequest(author, paper.id, { summary: 'too short' })).status).toBe(400);
      expect((await revisionRequest(author, paper.id, { confirm: false })).status).toBe(400);
      expect(await prisma.paperVersion.count({ where: { paperId: paper.id } })).toBe(1);
      expect(await statusOf(paper.id)).toBe(PaperStatus.REVISION_REQUIRED);
    });

    it('creates an immutable v2 with its own files and response letter and leaves v1 untouched', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'MAJOR_REVISION');
      const v1Before = await prisma.paperVersion.findFirstOrThrow({
        where: { paperId: paper.id, versionNumber: 1 },
      });
      const v1Path = FileStorageService.getAbsolutePath(v1Before.manuscriptFileKey);
      const v1Bytes = fs.readFileSync(v1Path);

      outbox.clear();
      const res = await revisionRequest(author, paper.id);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        versionNumber: 2,
        paperStatus: 'REVISION_SUBMITTED',
        isLocked: true,
        hasBlindedManuscript: true,
        hasRebuttalLetter: true,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/FileKey|manuscripts\//);

      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      expect(stored.currentVersion).toBe(2);
      expect(stored.revisionDeadline).toBeNull();

      const versions = await prisma.paperVersion.findMany({
        where: { paperId: paper.id },
        orderBy: { versionNumber: 'asc' },
      });
      expect(versions.map((v) => v.versionNumber)).toEqual([1, 2]);
      const [v1, v2] = versions;
      expect(v2.isLocked).toBe(true);
      expect(v2.rebuttalFileKey).toBeTruthy();
      expect(
        new Set([v1.manuscriptFileKey, v2.manuscriptFileKey, v2.blindedFileKey, v2.rebuttalFileKey])
          .size,
      ).toBe(4);
      // v1 files/rows are byte-for-byte unchanged
      expect(Buffer.compare(fs.readFileSync(v1Path), v1Bytes)).toBe(0);
      expect(v1.fileChecksum).toBe(v1Before.fileChecksum);

      // PostgreSQL immutability
      await expect(
        prisma.paperVersion.update({ where: { id: v2.id }, data: { changeSummary: 'tampered' } }),
      ).rejects.toThrow(/locked and cannot be updated/);

      expect(
        await prisma.auditLog.count({ where: { action: 'REVISION_SUBMITTED', entityId: v2.id } }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, type: 'REVISION_SUBMITTED' },
        }),
      ).toBeGreaterThanOrEqual(1);
      expect(outbox.to(author.email).some((m) => m.subject.includes('Revision received'))).toBe(
        true,
      );

      // A second revision is not possible until the editors ask again
      const again = await revisionRequest(author, paper.id);
      expect(again.status).toBe(409);

      // Authors and admins may fetch the response letter; evaluators never can
      const letter = await api()
        .get(`/api/v1/papers/${paper.id}/versions/${v2.id}/download?file=rebuttal`)
        .set('Authorization', author.auth);
      expect(letter.status).toBe(200);
      expect(
        (
          await api()
            .get(`/api/v1/papers/${paper.id}/versions/${v2.id}/download?file=rebuttal`)
            .set('Authorization', e1.auth)
        ).status,
      ).toBe(403);
    });

    it('supports a second review round on v2 with the same evaluators, then acceptance', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'MINOR_REVISION');
      expect((await revisionRequest(author, paper.id)).status).toBe(201);

      const detail = await api()
        .get(`/api/v1/admin/papers/${paper.id}`)
        .set('Authorization', admin.auth);
      expect(detail.body.data.status).toBe('REVISION_SUBMITTED');
      expect(detail.body.data.availableActions).toEqual([
        'CONTINUE_WITH_PANEL',
        'START_EDITOR_ONLY_ROUND',
        'END_REVIEW',
      ]);

      // The panel (e1, e2) is already established from round 1 — continue with it rather
      // than a free assignment, which is now refused once a panel exists.
      const second = await continueWithPanel(admin, paper.id);
      expect(second.status).toBe(201);
      expect(second.body.data.reviewRoundNumber).toBe(2);
      const round2 = await prisma.reviewRound.findFirstOrThrow({
        where: { paperId: paper.id, roundNumber: 2 },
        include: { paperVersion: true },
      });
      expect(round2.paperVersion.versionNumber).toBe(2); // Rule 13: round 2 evaluates v2
      expect(await statusOf(paper.id)).toBe(PaperStatus.REVISION_SUBMITTED);

      const [s1, s2] = second.body.data.assignments as Array<{ assignmentId: string }>;
      await acceptAssignment(e1, s1.assignmentId);
      await acceptAssignment(e2, s2.assignmentId);
      expect(await statusOf(paper.id)).toBe(PaperStatus.UNDER_REVIEW);

      // Evaluators can read v2 (blinded) through the new assignment
      const v2 = await prisma.paperVersion.findFirstOrThrow({
        where: { paperId: paper.id, versionNumber: 2 },
      });
      const v2Download = await api()
        .get(`/api/v1/papers/${paper.id}/versions/${v2.id}/download`)
        .set('Authorization', e1.auth);
      expect(v2Download.status).toBe(200);

      await submitReview(e1, s1.assignmentId, review('ACCEPT', 'R2E1'));
      await submitReview(e2, s2.assignmentId, review('ACCEPT', 'R2E2'));
      expect(await statusOf(paper.id)).toBe(PaperStatus.DECISION_PENDING);
      expect((await decide(paper.id, 'ACCEPT')).body.data.paperStatus).toBe('ACCEPTED');

      // The author now sees BOTH rounds, each tied to its own version
      const feedback = await api()
        .get(`/api/v1/papers/${paper.id}/feedback`)
        .set('Authorization', author.auth);
      expect(
        feedback.body.data.rounds.map((r: { roundNumber: number; versionNumber: number }) => [
          r.roundNumber,
          r.versionNumber,
        ]),
      ).toEqual([
        [1, 1],
        [2, 2],
      ]);
      expect(feedback.body.data.rounds[0].decision.decisionType).toBe('MINOR_REVISION');
      expect(feedback.body.data.rounds[1].decision.decisionType).toBe('ACCEPT');
    });

    it('supports a direct editor decision on a revision (editor-only round)', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'MINOR_REVISION');
      await revisionRequest(author, paper.id);

      const start = await api()
        .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
        .set('Authorization', admin.auth);
      expect(start.status).toBe(201);
      expect(start.body.data).toMatchObject({ roundNumber: 2, status: 'DECISION_PENDING' });
      const round = await prisma.reviewRound.findFirstOrThrow({
        where: { paperId: paper.id, roundNumber: 2 },
        include: { paperVersion: true, assignments: true },
      });
      expect(round).toMatchObject({ isEditorOnly: true, status: RoundStatus.COMPLETED });
      expect(round.paperVersion.versionNumber).toBe(2);
      expect(round.assignments).toHaveLength(0);

      const studio = await api()
        .get(`/api/v1/admin/papers/${paper.id}/reviews`)
        .set('Authorization', admin.auth);
      expect(studio.body.data).toMatchObject({ roundNumber: 2, isEditorOnly: true, reviews: [] });

      expect((await decide(paper.id, 'ACCEPT')).body.data.paperStatus).toBe('ACCEPTED');
      expect(
        (
          await api()
            .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
            .set('Authorization', admin.auth)
        ).status,
      ).toBe(409);
    });

    it('refuses an editor-only round while a re-review is already underway', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'MINOR_REVISION');
      await revisionRequest(author, paper.id);
      await continueWithPanel(admin, paper.id);
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(409);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('administrative override (Rule 11)', () => {
    it('demands a substantive justification, a different verdict and an existing decision', async () => {
      const { paper } = await reviewedPaper();
      const body = {
        newDecisionType: 'ACCEPT',
        decisionLetter: LETTER,
        overrideReason: 'Editorial board unanimously agreed after reassessment of the manuscript.',
      };
      const noDecision = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send(body);
      expect(noDecision.status).toBe(409); // still DECISION_PENDING
      expect(noDecision.body.error.code).toBe('DECISION_NOT_ALLOWED');

      await decide(paper.id, 'REJECT');
      const short = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send({ ...body, overrideReason: 'because I said so' });
      expect(short.status).toBe(400);
      const same = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send({ ...body, newDecisionType: 'REJECT' });
      expect(same.status).toBe(400);
      const forbidden = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', author.auth)
        .send(body);
      expect(forbidden.status).toBe(403);
      expect(await statusOf(paper.id)).toBe(PaperStatus.REJECTED);
    });

    it('archives the prior decision in an immutable chain, updates the status and notifies the author', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'REJECT');
      const reason =
        'Post-review verification confirmed the theoretical consistency of the main result.';
      outbox.clear();
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send({ newDecisionType: 'ACCEPT', decisionLetter: LETTER, overrideReason: reason });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        paperStatus: 'ACCEPTED',
        isCurrent: true,
        isOverride: true,
      });

      const decisions = await prisma.editorialDecision.findMany({
        where: { paperId: paper.id },
        orderBy: { renderedAt: 'asc' },
      });
      expect(decisions).toHaveLength(2);
      expect(decisions.map((d) => [d.decisionType, d.isCurrent, d.isOverride])).toEqual([
        ['REJECT', false, false],
        ['ACCEPT', true, true],
      ]);
      expect(decisions[1].previousDecisionId).toBe(decisions[0].id);
      expect(decisions[1].overrideReason).toBe(reason);
      await expect(
        prisma.editorialDecision.delete({ where: { id: decisions[0].id } }),
      ).rejects.toThrow(/cannot be deleted/);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'DECISION_OVERRIDDEN', entityId: decisions[1].id },
      });
      expect(audit.details).toMatchObject({
        previousDecision: 'REJECT',
        newDecision: 'ACCEPT',
        reason,
      });
      const mail = outbox.to(author.email).find((m) => m.subject.includes('Editorial decision'));
      expect(mail?.text).toContain('updated');

      // Authors only ever see the current decision, flagged as revised
      const feedback = await api()
        .get(`/api/v1/papers/${paper.id}/feedback`)
        .set('Authorization', author.auth);
      expect(feedback.body.data.rounds[0].decision).toMatchObject({
        decisionType: 'ACCEPT',
        isOverride: true,
      });
      expect(JSON.stringify(feedback.body)).not.toContain(reason);

      // A further override continues the chain
      const again = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send({
          newDecisionType: 'MAJOR_REVISION',
          decisionLetter: LETTER,
          overrideReason: 'New concerns about statistical power were raised by the board.',
        });
      expect(again.status).toBe(200);
      expect(again.body.data.paperStatus).toBe('REVISION_REQUIRED');
      expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(3);
      expect(
        await prisma.editorialDecision.count({ where: { paperId: paper.id, isCurrent: true } }),
      ).toBe(1);
    });

    it('cannot be used once the paper has entered production (publication gate)', async () => {
      const { paper } = await reviewedPaper();
      await decide(paper.id, 'ACCEPT');
      await prisma.paper.update({
        where: { id: paper.id },
        data: { status: PaperStatus.IN_PRODUCTION },
      });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', admin.auth)
        .send({
          newDecisionType: 'REJECT',
          decisionLetter: LETTER,
          overrideReason: 'Attempting to reverse an accepted paper in production.',
        });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DECISION_NOT_ALLOWED');
    });
  });

  // -----------------------------------------------------------------------------------------
  // Security review area A: renderDecision, overrideDecision and startEditorOnlyRound never
  // checked admin self-conflict, unlike the sibling direct-publish/assign-evaluators/conference
  // paths (docs/SECURITY_REVIEW.md, finding A-1).
  describe('an editor never decides on their own work', () => {
    const conflictedAdmin = async () => createUser({ role: UserRole.ADMIN });

    it('renderDecision refuses an admin who is the submitter', async () => {
      const editor = await conflictedAdmin();
      const { paper } = await reviewedPaper('Decision Conflict As Submitter');
      await prisma.paper.update({
        where: { id: paper.id },
        data: { submittingUserId: editor.id },
      });
      const before = await statusOf(paper.id);
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions`)
        .set('Authorization', editor.auth)
        .send({ decisionType: 'ACCEPT', decisionLetter: LETTER });
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect(await statusOf(paper.id)).toBe(before);
      expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(0);
      // another, uninvolved admin can
      expect((await decide(paper.id, 'ACCEPT')).status).toBe(201);
    });

    it('renderDecision refuses an admin with a declared conflict of interest', async () => {
      const editor = await conflictedAdmin();
      const { paper } = await reviewedPaper('Decision Conflict Declared');
      await prisma.conflictOfInterest.create({
        data: { evaluatorId: editor.id, paperId: paper.id, reason: 'Former doctoral supervisor' },
      });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions`)
        .set('Authorization', editor.auth)
        .send({ decisionType: 'ACCEPT', decisionLetter: LETTER });
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(0);
    });

    it('overrideDecision refuses an admin who is the submitter', async () => {
      const editor = await conflictedAdmin();
      await stepUpAdmin(editor);
      const { paper } = await reviewedPaper('Override Conflict As Submitter');
      await decide(paper.id, 'REJECT');
      await prisma.paper.update({
        where: { id: paper.id },
        data: { submittingUserId: editor.id },
      });
      const before = await prisma.editorialDecision.count({ where: { paperId: paper.id } });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions/override`)
        .set('Authorization', editor.auth)
        .send({
          newDecisionType: 'ACCEPT',
          decisionLetter: LETTER,
          overrideReason: 'Reconsidering after a conflicted admin attempted to intervene.',
        });
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(before);
    });

    it('startEditorOnlyRound refuses an admin who is the submitter', async () => {
      const editor = await conflictedAdmin();
      const { paper } = await reviewedPaper('Editor-Only Round Conflict As Submitter');
      await decide(paper.id, 'MINOR_REVISION');
      await revisionRequest(author, paper.id);
      await prisma.paper.update({
        where: { id: paper.id },
        data: { submittingUserId: editor.id },
      });
      const before = await prisma.reviewRound.count({ where: { paperId: paper.id } });
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
        .set('Authorization', editor.auth)
        .send({});
      expect([res.status, res.body.error.code]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(before);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('withdrawal', () => {
    it('lets the owner request withdrawal and puts the paper on hold', async () => {
      const paper = await submitPaperViaApi(author);
      const short = await api()
        .post(`/api/v1/papers/${paper.id}/withdraw`)
        .set('Authorization', author.auth)
        .send({ reason: 'no' });
      expect(short.status).toBe(400);
      expect(
        (
          await api()
            .post(`/api/v1/papers/${paper.id}/withdraw`)
            .set('Authorization', otherAuthor.auth)
            .send({ reason: 'Not my paper at all, but trying' })
        ).status,
      ).toBe(403);

      const res = await api()
        .post(`/api/v1/papers/${paper.id}/withdraw`)
        .set('Authorization', author.auth)
        .send({ reason: 'We found a flaw in the main proof.' });
      expect(res.status).toBe(200);
      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      expect(stored).toMatchObject({
        status: 'WITHDRAWAL_REQUESTED',
        statusBeforeWithdrawal: 'SUBMITTED',
        withdrawalReason: 'We found a flaw in the main proof.',
      });
      expect(
        await prisma.notification.count({ where: { userId: admin.id, type: 'WITHDRAWAL_UPDATE' } }),
      ).toBeGreaterThanOrEqual(1);

      const dup = await api()
        .post(`/api/v1/papers/${paper.id}/withdraw`)
        .set('Authorization', author.auth)
        .send({ reason: 'Requesting it a second time here' });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('WITHDRAWAL_NOT_ALLOWED');
    });

    it('refuses withdrawal for drafts, desk-rejected and production-stage papers', async () => {
      const draftId = (await (await import('./helpers/factory.js')).createDraft(author)).id;
      expect(
        (
          await api()
            .post(`/api/v1/papers/${draftId}/withdraw`)
            .set('Authorization', author.auth)
            .send({ reason: 'Drafts are simply deleted' })
        ).status,
      ).toBe(409);

      const rejected = await submitPaperViaApi(author);
      await api()
        .post(`/api/v1/admin/papers/${rejected.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this journal.' });
      expect(
        (
          await api()
            .post(`/api/v1/papers/${rejected.id}/withdraw`)
            .set('Authorization', author.auth)
            .send({ reason: 'Already rejected at the desk' })
        ).status,
      ).toBe(409);

      const { paper } = await reviewedPaper();
      await decide(paper.id, 'ACCEPT');
      await prisma.paper.update({
        where: { id: paper.id },
        data: { status: PaperStatus.IN_PRODUCTION },
      });
      expect(
        (
          await api()
            .post(`/api/v1/papers/${paper.id}/withdraw`)
            .set('Authorization', author.auth)
            .send({ reason: 'Too late once in production' })
        ).status,
      ).toBe(409);
    });

    it('restores the previous status when the editors decline the request', async () => {
      const { paper } = await reviewedPaper();
      await api()
        .post(`/api/v1/papers/${paper.id}/withdraw`)
        .set('Authorization', author.auth)
        .send({ reason: 'Considering withdrawal for now' });
      expect(await statusOf(paper.id)).toBe(PaperStatus.WITHDRAWAL_REQUESTED);

      expect(
        (
          await api()
            .post(`/api/v1/admin/papers/${paper.id}/withdrawal`)
            .set('Authorization', author.auth)
            .send({ action: 'REJECT' })
        ).status,
      ).toBe(403);
      outbox.clear();
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/withdrawal`)
        .set('Authorization', admin.auth)
        .send({ action: 'REJECT', note: 'Please complete the process.' });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('DECISION_PENDING');
      const stored = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      expect(stored).toMatchObject({
        status: 'DECISION_PENDING',
        statusBeforeWithdrawal: null,
        withdrawalReason: null,
      });
      expect(outbox.to(author.email).some((m) => m.subject.includes('declined'))).toBe(true);
      // the editorial process continues normally
      expect((await decide(paper.id, 'ACCEPT')).status).toBe(201);
    });

    it('withdraws the paper on approval and cancels every open evaluator assignment', async () => {
      const paper = await submitPaperViaApi(author);
      await screenPaper(admin, paper.id);
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [s1] = res.body.data.assignments as Array<{ assignmentId: string }>;
      await acceptAssignment(e1, s1.assignmentId);

      await api()
        .post(`/api/v1/papers/${paper.id}/withdraw`)
        .set('Authorization', author.auth)
        .send({ reason: 'We have decided to publish elsewhere.' });
      // pending invitations are on hold while a withdrawal request is open
      const held = await acceptAssignment(e2, res.body.data.assignments[1].assignmentId);
      expect(held.status).toBe(409);
      expect(held.body.error.code).toBe('WITHDRAWAL_PENDING');

      outbox.clear();
      const approve = await api()
        .post(`/api/v1/admin/papers/${paper.id}/withdrawal`)
        .set('Authorization', admin.auth)
        .send({ action: 'APPROVE', note: 'Approved.' });
      expect(approve.status).toBe(200);
      expect(approve.body.data.status).toBe('WITHDRAWN');
      expect(
        (await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).withdrawnAt,
      ).not.toBeNull();

      const assignments = await prisma.reviewAssignment.findMany({
        where: { reviewRound: { paperId: paper.id } },
      });
      expect(assignments.every((a) => a.status === AssignmentStatus.CANCELLED)).toBe(true);
      expect(outbox.to(e1.email).some((m) => m.subject.includes('withdrawn'))).toBe(true);
      expect(outbox.to(author.email).some((m) => m.subject.includes('approved'))).toBe(true);

      // terminal: nothing left to resolve
      const again = await api()
        .post(`/api/v1/admin/papers/${paper.id}/withdrawal`)
        .set('Authorization', admin.auth)
        .send({ action: 'APPROVE' });
      expect(again.status).toBe(409);
    });
  });
});
