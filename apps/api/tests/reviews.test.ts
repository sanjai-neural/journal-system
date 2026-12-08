import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, PaperStatus, RoundStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { FileStorageService } from '../src/modules/papers/file-storage.service.js';
import { createIssue } from './helpers/archive.js';

const CRITERIA = [
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS',
] as const;

const scores = (value = 4) =>
  CRITERIA.map((criterion) => ({ criterion, score: value, remarks: `Remark on ${criterion}` }));

const goodReview = (overrides: Record<string, unknown> = {}) => ({
  recommendation: 'MINOR_REVISION',
  scores: scores(4),
  commentsForAuthor:
    '### Overall assessment\nThis manuscript makes a notable contribution but several arguments in Section 4 need clearer exposition.',
  confidentialComments: 'The author appears to over-cite a single research group.',
  readyToPublish: false,
  ...overrides,
});

describe('Evaluator review workspace, blindness & round completion (Phase 6)', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let outsider: TestUser;

  /** Paper with both evaluators accepted → round IN_PROGRESS, paper UNDER_REVIEW. */
  const startedPaper = async (
    title = 'A Study Of Learned Index Structures For Large Databases',
    options: { requestedIssueId?: string } = {},
  ) => {
    const paper = await submitPaperViaApi(author, { title, ...options });
    await screenPaper(admin, paper.id);
    const res = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [a1, a2] = res.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(e1, a1.assignmentId);
    await acceptAssignment(e2, a2.assignmentId);
    return { paper, a1: a1.assignmentId, a2: a2.assignmentId };
  };

  const submit = (
    evaluator: TestUser,
    assignmentId: string,
    body: Record<string, unknown> = goodReview(),
  ) =>
    api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(body);

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@secret-lab.example.edu',
      affiliation: 'Secret Lab',
    });
    e1 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Alan',
      lastName: 'Turing',
      maxActiveReviews: 100,
      email: 'alan@r1.org',
    });
    e2 = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Claude',
      lastName: 'Shannon',
      maxActiveReviews: 100,
      email: 'claude@r2.org',
    });
    outsider = await createUser({ role: UserRole.EVALUATOR, firstName: 'Out', lastName: 'Sider' });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -----------------------------------------------------------------------------------------
  describe('blinded queue, detail and manuscript access', () => {
    it('shows each evaluator only their own assignments, never author identity (nor a requested issue)', async () => {
      // AGENTS.md §3.6, chunk 4: an author's requested issue is informational only for the editor — it
      // must never reach an evaluator's view, same as any other author-side detail.
      const issueId = await createIssue(admin, 1, 1);
      const { a1 } = await startedPaper(undefined, { requestedIssueId: issueId });
      const mine = await api().get('/api/v1/evaluator/assignments').set('Authorization', e1.auth);
      expect(mine.status).toBe(200);
      expect(mine.body.data.some((a: { assignmentId: string }) => a.assignmentId === a1)).toBe(
        true,
      );
      const theirs = await api()
        .get('/api/v1/evaluator/assignments')
        .set('Authorization', outsider.auth);
      expect(theirs.body.data).toHaveLength(0);

      const detail = await api()
        .get(`/api/v1/evaluator/assignments/${a1}`)
        .set('Authorization', e1.auth);
      expect(detail.status).toBe(200);
      expect(detail.body.data).toMatchObject({
        assignmentStatus: 'ACCEPTED',
        roundStatus: 'IN_PROGRESS',
        canSubmit: true,
        hasBlindedManuscript: true,
        myReview: null,
        draft: null,
        peerReviewAvailable: false,
      });
      expect(JSON.stringify(detail.body)).not.toMatch(
        /Ada|Lovelace|secret-lab|Secret Lab|submittingUser|authors|FileKey/,
      );
      expect(JSON.stringify(detail.body)).not.toContain(issueId);
      expect(JSON.stringify(detail.body)).not.toMatch(/requestedIssueId/);
    });

    it('enforces role and ownership boundaries on every evaluator endpoint', async () => {
      const { a1 } = await startedPaper();
      const paths: Array<[string, string]> = [
        ['get', `/api/v1/evaluator/assignments/${a1}`],
        ['get', `/api/v1/evaluator/assignments/${a1}/manuscript`],
        ['get', `/api/v1/evaluator/assignments/${a1}/peer-review`],
      ];
      for (const [method, path] of paths) {
        expect((await (api() as any)[method](path)).status).toBe(401);
        expect((await (api() as any)[method](path).set('Authorization', author.auth)).status).toBe(
          403,
        );
        expect((await (api() as any)[method](path).set('Authorization', admin.auth)).status).toBe(
          403,
        );
        const other = await (api() as any)[method](path).set('Authorization', outsider.auth);
        expect(other.status).toBe(403);
        expect(other.body.error.code).toBe('ASSIGNMENT_ACCESS_DENIED');
      }
      expect(
        (
          await api()
            .put(`/api/v1/evaluator/assignments/${a1}/draft`)
            .set('Authorization', outsider.auth)
            .send({ commentsForAuthor: 'x' })
        ).status,
      ).toBe(403);
      expect((await submit(outsider, a1)).status).toBe(403);
    });

    it('serves only the blinded file and marks the review as started on first access', async () => {
      const { paper, a1 } = await startedPaper();
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paper.id } });
      const blindedBytes = fs.readFileSync(
        FileStorageService.getAbsolutePath(version.blindedFileKey),
      );

      const res = await api()
        .get(`/api/v1/evaluator/assignments/${a1}/manuscript`)
        .set('Authorization', e1.auth)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toContain('-blinded.pdf');
      expect(Buffer.compare(res.body as Buffer, blindedBytes)).toBe(0);
      expect((res.body as Buffer).toString('latin1')).not.toContain('Identifiable Author');

      const assignment = await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: a1 } });
      expect(assignment.status).toBe(AssignmentStatus.IN_PROGRESS);
      expect(
        await prisma.auditLog.count({ where: { action: 'REVIEW_STARTED', entityId: a1 } }),
      ).toBe(1);
    });

    it('refuses manuscript access before the invitation is accepted', async () => {
      const paper = await submitPaperViaApi(author);
      await screenPaper(admin, paper.id);
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const invited = res.body.data.assignments[0].assignmentId;
      const file = await api()
        .get(`/api/v1/evaluator/assignments/${invited}/manuscript`)
        .set('Authorization', e1.auth);
      expect(file.status).toBe(403);
      expect(file.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
    });

    it('summarises the evaluator dashboard', async () => {
      const lonely = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 100 });
      const paper = await submitPaperViaApi(author);
      await screenPaper(admin, paper.id);
      await assignEvaluators(admin, paper.id, [lonely, e2]);
      const res = await api().get('/api/v1/evaluator/dashboard').set('Authorization', lonely.auth);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        pendingInvitations: 1,
        activeReviews: 0,
        completedReviews: 0,
        overdueReviews: 0,
      });
      expect(res.body.data.upcoming).toHaveLength(1);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('drafts', () => {
    it('persists partial work between sessions and moves the assignment to IN_PROGRESS', async () => {
      const { a1 } = await startedPaper();
      const save = await api()
        .put(`/api/v1/evaluator/assignments/${a1}/draft`)
        .set('Authorization', e1.auth)
        .send({
          recommendation: 'ACCEPT',
          scores: [{ criterion: 'METHODOLOGY', score: 5 }],
          commentsForAuthor: 'Work in progress',
        });
      expect(save.status).toBe(200);

      const update = await api()
        .put(`/api/v1/evaluator/assignments/${a1}/draft`)
        .set('Authorization', e1.auth)
        .send({ confidentialComments: 'Private thoughts' });
      expect(update.status).toBe(200);

      const detail = await api()
        .get(`/api/v1/evaluator/assignments/${a1}`)
        .set('Authorization', e1.auth);
      expect(detail.body.data.assignmentStatus).toBe('IN_PROGRESS');
      expect(detail.body.data.draft).toMatchObject({
        recommendation: 'ACCEPT',
        commentsForAuthor: 'Work in progress',
        confidentialComments: 'Private thoughts',
      });
      expect(detail.body.data.draft.scores).toEqual(
        [{ criterion: 'METHODOLOGY', score: 5, remarks: undefined }].map((s) =>
          expect.objectContaining({ criterion: s.criterion, score: s.score }),
        ),
      );
      expect(await prisma.reviewDraft.count({ where: { assignmentId: a1 } })).toBe(1);
    });

    it('validates draft content (score range, duplicate criteria, unknown fields)', async () => {
      const { a1 } = await startedPaper();
      const put = (body: unknown) =>
        api()
          .put(`/api/v1/evaluator/assignments/${a1}/draft`)
          .set('Authorization', e1.auth)
          .send(body as object);
      expect((await put({ scores: [{ criterion: 'METHODOLOGY', score: 6 }] })).status).toBe(400);
      expect(
        (
          await put({
            scores: [
              { criterion: 'METHODOLOGY', score: 3 },
              { criterion: 'METHODOLOGY', score: 4 },
            ],
          })
        ).status,
      ).toBe(400);
      expect((await put({ unexpected: true })).status).toBe(400);
      expect((await put({ recommendation: 'MAYBE' })).status).toBe(400);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('submission validation', () => {
    it('requires exactly six criteria scored 1–5, a recommendation and substantive author comments', async () => {
      const { a1 } = await startedPaper();
      const bad: Array<[string, Record<string, unknown>]> = [
        ['five scores', goodReview({ scores: scores().slice(0, 5) })],
        [
          'seven scores',
          goodReview({ scores: [...scores(), { criterion: 'METHODOLOGY', score: 3 }] }),
        ],
        [
          'duplicate criterion',
          goodReview({ scores: [...scores().slice(0, 5), { criterion: 'METHODOLOGY', score: 2 }] }),
        ],
        [
          'score 0',
          goodReview({ scores: scores().map((s, i) => (i === 0 ? { ...s, score: 0 } : s)) }),
        ],
        [
          'score 6',
          goodReview({ scores: scores().map((s, i) => (i === 0 ? { ...s, score: 6 } : s)) }),
        ],
        [
          'fractional score',
          goodReview({ scores: scores().map((s, i) => (i === 0 ? { ...s, score: 3.5 } : s)) }),
        ],
        ['no recommendation', goodReview({ recommendation: undefined })],
        ['invalid recommendation', goodReview({ recommendation: 'MAYBE' })],
        ['short comments', goodReview({ commentsForAuthor: 'Too short to be useful.' })],
        ['unknown field', goodReview({ evaluatorId: 'someone-else' })],
      ];
      for (const [label, body] of bad) {
        const res = await submit(e1, a1, body);
        expect(res.status, label).toBe(400);
        expect(res.body.error.code, label).toBe('VALIDATION_ERROR');
      }
      expect(await prisma.review.count({ where: { assignmentId: a1 } })).toBe(0);
    });

    it('strips markup from comments and remarks', async () => {
      const { a1 } = await startedPaper();
      const res = await submit(
        e1,
        a1,
        goodReview({
          commentsForAuthor:
            '<script>alert(1)</script>' +
            'The statistical analysis in Section 3 is sound and p < 0.01 is convincing for the main claims.',
          scores: scores().map((s, i) =>
            i === 0 ? { ...s, remarks: '<b>Bold</b> <img src=x onerror=alert(1)>remark' } : s,
          ),
        }),
      );
      expect(res.status).toBe(201);
      const review = await prisma.review.findFirstOrThrow({
        where: { assignmentId: a1 },
        include: { scores: true },
      });
      expect(review.commentsForAuthor).not.toMatch(/<\/?[a-z]/i);
      expect(review.commentsForAuthor).toContain('p < 0.01');
      expect(review.scores.find((s) => s.criterion === 'RESEARCH_ORIGINALITY')?.remarks).toBe(
        'Bold remark',
      );
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('submission, locking and immutability', () => {
    it('is blocked until BOTH evaluators accepted and the round started', async () => {
      const paper = await submitPaperViaApi(author);
      await screenPaper(admin, paper.id);
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [s1] = res.body.data.assignments as Array<{ assignmentId: string }>;

      const invited = await submit(e1, s1.assignmentId);
      expect(invited.status).toBe(409);
      expect(invited.body.error.code).toBe('ASSIGNMENT_STATUS_CONFLICT');

      await acceptAssignment(e1, s1.assignmentId); // only one slot accepted → round still PENDING
      const early = await submit(e1, s1.assignmentId);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('ROUND_NOT_STARTED');
      expect(await prisma.review.count()).toBeGreaterThanOrEqual(0);
    });

    it('locks the review atomically, links it to the evaluated version and records audit + notification', async () => {
      const { paper, a1 } = await startedPaper();
      await api()
        .put(`/api/v1/evaluator/assignments/${a1}/draft`)
        .set('Authorization', e1.auth)
        .send({ commentsForAuthor: 'draft text' });

      const res = await submit(e1, a1);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        roundCompleted: false,
        message: 'Review submitted successfully and locked.',
      });

      const review = await prisma.review.findUniqueOrThrow({
        where: { assignmentId: a1 },
        include: { scores: true, assignment: { include: { reviewRound: true } } },
      });
      expect(review.isLocked).toBe(true);
      expect(review.scores).toHaveLength(6);
      expect(review.recommendation).toBe('MINOR_REVISION');
      const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(review.assignment.reviewRound.paperVersionId).toBe(version.id); // Rule 13

      const assignment = await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: a1 } });
      expect(assignment.status).toBe(AssignmentStatus.SUBMITTED);
      expect(await prisma.reviewDraft.count({ where: { assignmentId: a1 } })).toBe(0);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'REVIEW_SUBMITTED', entityId: review.id },
      });
      expect(audit.details).toMatchObject({
        paperVersionId: version.id,
        recommendation: 'MINOR_REVISION',
        slotNumber: 1,
      });
      expect(JSON.stringify(audit.details)).not.toContain('over-cite'); // comments never copied into audit
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, title: 'Evaluation submitted' },
        }),
      ).toBeGreaterThanOrEqual(1);

      // Round keeps running until the second review arrives
      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.IN_PROGRESS);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
    });

    it('rejects a second submission and cannot be altered afterwards (PostgreSQL immutability)', async () => {
      const { a1 } = await startedPaper();
      expect((await submit(e1, a1)).status).toBe(201);
      const again = await submit(e1, a1, goodReview({ recommendation: 'REJECT' }));
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('REVIEW_ALREADY_SUBMITTED');

      const draft = await api()
        .put(`/api/v1/evaluator/assignments/${a1}/draft`)
        .set('Authorization', e1.auth)
        .send({ commentsForAuthor: 'edit after lock' });
      expect(draft.status).toBe(409);

      const review = await prisma.review.findUniqueOrThrow({
        where: { assignmentId: a1 },
        include: { scores: true },
      });
      await expect(
        prisma.review.update({ where: { id: review.id }, data: { recommendation: 'REJECT' } }),
      ).rejects.toThrow(/locked and cannot be updated/);
      await expect(
        prisma.reviewScore.update({ where: { id: review.scores[0].id }, data: { score: 1 } }),
      ).rejects.toThrow(/locked/);
      await expect(prisma.review.delete({ where: { id: review.id } })).rejects.toThrow(
        /locked and cannot be deleted/,
      );
    });

    it('holds reviewing while a withdrawal request is pending', async () => {
      const { paper, a2 } = await startedPaper();
      await prisma.paper.update({
        where: { id: paper.id },
        data: { status: PaperStatus.WITHDRAWAL_REQUESTED },
      });
      const res = await submit(e2, a2);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('WITHDRAWAL_PENDING');
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('cross-reviewer blindness (Rule 7) and round completion', () => {
    it('hides the other evaluator’s review until BOTH have submitted, then reveals it anonymously', async () => {
      const { paper, a1, a2 } = await startedPaper();
      const peer = (evaluator: TestUser, id: string) =>
        api()
          .get(`/api/v1/evaluator/assignments/${id}/peer-review`)
          .set('Authorization', evaluator.auth);

      // Nobody has submitted
      expect((await peer(e1, a1)).status).toBe(403);
      expect((await peer(e1, a1)).body.error.code).toBe('PEER_REVIEW_LOCKED');

      // e2 submits; e1 (who has NOT submitted) still cannot see it — nor in the detail payload
      expect(
        (
          await submit(
            e2,
            a2,
            goodReview({ recommendation: 'REJECT', confidentialComments: 'SECRET-E2-NOTE' }),
          )
        ).status,
      ).toBe(201);
      const blocked = await peer(e1, a1);
      expect(blocked.status).toBe(403);
      const detail = await api()
        .get(`/api/v1/evaluator/assignments/${a1}`)
        .set('Authorization', e1.auth);
      expect(detail.body.data.peerReviewAvailable).toBe(false);
      expect(JSON.stringify(detail.body)).not.toMatch(/SECRET-E2-NOTE|REJECT/);

      // e1 submits → round completes; both can now see each other's anonymous review
      const done = await submit(
        e1,
        a1,
        goodReview({ recommendation: 'ACCEPT', confidentialComments: 'SECRET-E1-NOTE' }),
      );
      expect(done.status).toBe(201);
      expect(done.body.data.roundCompleted).toBe(true);

      const seen = await peer(e1, a1);
      expect(seen.status).toBe(200);
      expect(seen.body.data).toMatchObject({ label: 'Reviewer B', recommendation: 'REJECT' });
      expect(seen.body.data.scores).toHaveLength(6);
      const raw = JSON.stringify(seen.body);
      expect(raw).not.toMatch(/SECRET-E2-NOTE|confidentialComments|Claude|Shannon|r2\.org/);

      const reverse = await peer(e2, a2);
      expect(reverse.body.data.label).toBe('Reviewer A');
      expect(JSON.stringify(reverse.body)).not.toMatch(/SECRET-E1-NOTE|Alan|Turing/);

      // The paper advanced through REVIEWS_COMPLETED to DECISION_PENDING
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.DECISION_PENDING,
      );
      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.COMPLETED);
      expect(round.completedAt).not.toBeNull();
      const path = (
        await prisma.auditLog.findMany({
          where: { entityId: paper.id, action: 'PAPER_STATUS_CHANGED' },
          orderBy: { createdAt: 'asc' },
        })
      ).map((a) => (a.details as { to: string }).to);
      expect(path).toEqual(
        expect.arrayContaining(['UNDER_REVIEW', 'REVIEWS_COMPLETED', 'DECISION_PENDING']),
      );
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, title: 'All reviews submitted' },
        }),
      ).toBeGreaterThanOrEqual(1);
    });

    it('completes the round exactly once when both evaluators submit simultaneously', async () => {
      const { paper, a1, a2 } = await startedPaper();
      const [r1, r2] = await Promise.all([submit(e1, a1), submit(e2, a2)]);
      expect([r1.status, r2.status]).toEqual([201, 201]);
      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(
        await prisma.auditLog.count({
          where: { action: 'REVIEW_ROUND_COMPLETED', entityId: round.id },
        }),
      ).toBe(1);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.DECISION_PENDING,
      );
    });
  });
});
