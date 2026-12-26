import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createDraft,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import {
  acceptedPaper,
  decide,
  reviewBody,
  reviewedPaper,
  type FlowActors,
} from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { ARCHIVE, createIssue, getIssue, uploadCameraReady } from './helpers/archive.js';
import { giveAcceptedAndPaidFee, givePeerReviewEvidence } from './helpers/evidence.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import {
  publicationEvidenceProblem,
  type PublicationEvidence,
} from '../src/modules/publications/publication-evidence.js';
import { directPublishState } from '../src/modules/editorial/direct-publish.rules.js';
import {
  canTransition,
  PAPER_STATUS_TRANSITIONS,
} from '../src/modules/papers/paper-status.machine.js';

/** Editorial direct publication (Rule 14 (b)) through the real routes and a real database. */

const REASON = 'Invited editorial for the anniversary issue; no external review is needed.';
const SECRET_REASON_WORD = 'anniversary';
const ALLOWED_FREE: PaperStatus[] = [
  'SUBMITTED',
  'ADMIN_SCREENING',
  'AWAITING_REVIEWER_ASSIGNMENT',
];
const ALLOWED_CONFIRM: PaperStatus[] = [
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  'REVISION_SUBMITTED',
];
const REFUSED: PaperStatus[] = [
  'DESK_REJECTED',
  'REVISION_REQUIRED',
  'ACCEPTED',
  'PAID_AWAITING_PUBLICATION',
  'REJECTED',
  'IN_PRODUCTION',
  'PUBLISHED',
  'WITHDRAWAL_REQUESTED',
  'WITHDRAWN',
];

let ctx: FlowActors;
let counter = 0;
const title = (what: string) => `Direct Publication Study Of ${what} Number ${++counter}`;

beforeAll(async () => {
  await resetDatabase();
  ctx = {
    admin: await createUser({ role: UserRole.ADMIN, firstName: 'Edith', lastName: 'Zephyrine' }),
    author: await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Quillfeather' }),
    e1: await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Alan',
      lastName: 'Brookwater',
      maxActiveReviews: 500,
    }),
    e2: await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Grace',
      lastName: 'Fernhollow',
      maxActiveReviews: 500,
    }),
  };
  await stepUpAdmin(ctx.admin);
});
beforeEach(() => outbox.clear());
afterAll(async () => {
  await prisma.$disconnect();
});

const row = (paperId: string) => prisma.paper.findUniqueOrThrow({ where: { id: paperId } });
const submitted = () => submitPaperViaApi(ctx.author, { title: title('Submitted Work') });

const publishDirect = async (
  paperId: string,
  body: Record<string, unknown> = {},
  who: TestUser | null = ctx.admin,
) => {
  const paper = await prisma.paper.findUnique({ where: { id: paperId } });
  let req = api()
    .post(`/api/v1/admin/papers/${paperId}/direct-publish`)
    .set('X-Requested-With', 'XMLHttpRequest');
  if (who) req = req.set('Authorization', who.auth);
  return req.send({
    reason: REASON,
    expectedUpdatedAt: paper?.updatedAt.toISOString() ?? new Date().toISOString(),
    ...body,
  });
};
const code = (res: { body: { error?: { code: string } } }) => res.body.error?.code;

/** Everything a refused request must leave alone. */
const snapshot = async (paperId: string) => ({
  paper: await row(paperId),
  decisions: await prisma.editorialDecision.findMany({
    where: { paperId },
    orderBy: { id: 'asc' },
  }),
  rounds: await prisma.reviewRound.findMany({ where: { paperId }, orderBy: { id: 'asc' } }),
  assignments: await prisma.reviewAssignment.findMany({
    where: { reviewRound: { paperId } },
    orderBy: { id: 'asc' },
  }),
  publications: await prisma.publication.count({ where: { paperId } }),
  audits: await prisma.auditLog.count(),
  notifications: await prisma.notification.count(),
});

/** Both evaluators accepted; nobody has submitted a review yet. */
const underReview = async () => {
  const paper = await submitted();
  await screenPaper(ctx.admin, paper.id);
  const res = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
  const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(ctx.e1, s1.assignmentId);
  await acceptAssignment(ctx.e2, s2.assignmentId);
  return { paper, a1: s1.assignmentId, a2: s2.assignmentId };
};
const submitReview = (who: TestUser, assignmentId: string, tag: string) =>
  api()
    .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
    .set('Authorization', who.auth)
    .send(reviewBody('MINOR_REVISION', tag));
const manuscript = (who: TestUser, assignmentId: string) =>
  api()
    .get(`/api/v1/evaluator/assignments/${assignmentId}/manuscript`)
    .set('Authorization', who.auth);
const versionDownload = async (who: TestUser, paperId: string) => {
  const version = await prisma.paperVersion.findFirstOrThrow({ where: { paperId } });
  return api()
    .get(`/api/v1/papers/${paperId}/versions/${version.id}/download?variant=blinded`)
    .set('Authorization', who.auth);
};

/** Puts a paper into a status for the status matrix, with the evidence the database demands for production. */
const paperIn = async (status: PaperStatus) => {
  const paper = await submitted();
  if (status === 'IN_PRODUCTION' || status === 'PUBLISHED') {
    await givePeerReviewEvidence(paper.id, ctx.admin, [ctx.e1, ctx.e2]);
    for (const step of ['ACCEPTED', 'IN_PRODUCTION', 'PUBLISHED'] as PaperStatus[]) {
      await prisma.paper.update({ where: { id: paper.id }, data: { status: step } });
      if (step === status) break;
    }
  } else if (status !== 'SUBMITTED') {
    if (status === 'PAID_AWAITING_PUBLICATION') await giveAcceptedAndPaidFee(paper.id);
    await prisma.paper.update({ where: { id: paper.id }, data: { status } });
  }
  return paper;
};

// --------------------------------------------------------------------------------------------------------------
describe('which papers can be published directly', () => {
  it('decides every status one way or the other', () => {
    expect([...ALLOWED_FREE, ...ALLOWED_CONFIRM, ...REFUSED, 'DRAFT'].sort()).toEqual(
      Object.values(PaperStatus).sort(),
    );
    for (const status of Object.values(PaperStatus)) {
      const state = directPublishState(status, 0);
      expect(state.available, status).toBe(
        ALLOWED_FREE.includes(status) || ALLOWED_CONFIRM.includes(status),
      );
      expect(state.needsCancelConfirmation, status).toBe(ALLOWED_CONFIRM.includes(status));
    }
    expect(directPublishState('AWAITING_REVIEWER_ASSIGNMENT', 1).needsCancelConfirmation).toBe(
      true,
    );
    expect(directPublishState('ACCEPTED', 2)).toEqual({
      available: false,
      openAssignments: 0,
      needsCancelConfirmation: false,
    });
  });

  it('adds only the move into ACCEPTED, and only with the direct flag', () => {
    for (const from of Object.values(PaperStatus)) {
      for (const to of Object.values(PaperStatus)) {
        const direct = canTransition(from, to, { directPublish: true });
        expect(direct, `${from}->${to}`).toBe(
          to === 'ACCEPTED' && [...ALLOWED_FREE, ...ALLOWED_CONFIRM].includes(from),
        );
        // without the flag the ordinary table is exactly what it was
        expect(canTransition(from, to)).toBe(PAPER_STATUS_TRANSITIONS[from].includes(to));
      }
    }
    expect(canTransition('SUBMITTED', 'ACCEPTED')).toBe(false);
  });

  it.each([...ALLOWED_FREE, ...ALLOWED_CONFIRM])('publishes from %s', async (status) => {
    const paper = await paperIn(status);
    const res = await publishDirect(
      paper.id,
      ALLOWED_CONFIRM.includes(status) ? { confirmCancelOpenReviews: true } : {},
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({
      paperStatus: 'IN_PRODUCTION',
      reviewPath: 'EDITORIAL_DIRECT',
      cancelledAssignments: 0,
    });
    expect(await row(paper.id)).toMatchObject({
      status: 'IN_PRODUCTION',
      reviewPath: 'EDITORIAL_DIRECT',
    });
    const decision = await prisma.editorialDecision.findUniqueOrThrow({
      where: { id: res.body.data.decisionId },
    });
    expect(decision).toMatchObject({
      decisionType: 'ACCEPT',
      basis: 'EDITORIAL_DIRECT',
      directReason: REASON,
      reviewRoundId: null,
      isCurrent: true,
      editorId: ctx.admin.id,
      decisionLetter: 'Accepted by editorial decision.',
    });
    expect(await prisma.publication.findUnique({ where: { paperId: paper.id } })).toMatchObject({
      id: res.body.data.publicationId,
      publishedAt: null,
    });
  });

  it.each(REFUSED)('refuses %s and changes nothing', async (status) => {
    const paper = await paperIn(status);
    const before = await snapshot(paper.id);
    const res = await publishDirect(paper.id, { confirmCancelOpenReviews: true });
    expect([res.status, code(res)]).toEqual([409, 'DIRECT_PUBLISH_NOT_ALLOWED']);
    expect(await snapshot(paper.id)).toEqual(before);
  });

  it('treats a draft as not found, like every editor route', async () => {
    const draft = await createDraft(ctx.author, { title: title('An Unsubmitted Draft') });
    const res = await publishDirect(draft.id, { confirmCancelOpenReviews: true });
    expect([res.status, code(res)]).toEqual([404, 'PAPER_NOT_FOUND']);
    expect((await row(draft.id)).status).toBe('DRAFT');
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('the request', () => {
  it('is refused when the paper changed since the editor opened it', async () => {
    const paper = await submitted();
    const before = await snapshot(paper.id);
    const res = await publishDirect(paper.id, { expectedUpdatedAt: '2000-01-01T00:00:00.000Z' });
    expect([res.status, code(res)]).toEqual([409, 'STALE_VERSION']);
    expect(await snapshot(paper.id)).toEqual(before);
  });

  it.each([
    ['no reason', { reason: undefined }],
    ['a 24-character reason', { reason: 'x'.repeat(24) }],
    ['a reason padded with spaces', { reason: `  short reason ${' '.repeat(60)}` }],
    ['a reason made of markup', { reason: '<b></b><i></i><u></u><br/><hr/><span></span>' }],
    ['24 characters that look like 48 to JavaScript', { reason: '😀'.repeat(24) }],
    ['a 2001-character reason', { reason: 'x'.repeat(2001) }],
    ['no version', { expectedUpdatedAt: undefined }],
    ['an unknown article type', { articleType: 'BLOG' }],
    ['an unknown field', { skipChecks: true }],
    ['a confirmation that is not a boolean', { confirmCancelOpenReviews: 'yes' }],
  ])('rejects %s', async (_name, body) => {
    const paper = await submitted();
    const res = await publishDirect(paper.id, body);
    expect([res.status, code(res)]).toEqual([400, 'VALIDATION_ERROR']);
    expect((await row(paper.id)).status).toBe('SUBMITTED');
  });

  it('records the article type when given', async () => {
    const paper = await submitted();
    expect((await publishDirect(paper.id, { articleType: 'COMMENTARY' })).status).toBe(201);
    expect((await row(paper.id)).articleType).toBe('COMMENTARY');
  });

  it('is for administrators only', async () => {
    const paper = await submitted();
    const before = await snapshot(paper.id);
    const stranger = await createUser({ role: UserRole.AUTHOR });
    for (const [who, status] of [
      [null, 401],
      [ctx.author, 403],
      [stranger, 403],
      [ctx.e1, 403],
    ] as const) {
      expect((await publishDirect(paper.id, {}, who)).status).toBe(status);
    }
    expect(await snapshot(paper.id)).toMatchObject({
      paper: before.paper,
      publications: 0,
      decisions: [],
    });
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('an editor never publishes their own work directly', () => {
  const refused = async (paperId: string, who: TestUser) => {
    const before = await snapshot(paperId);
    const res = await publishDirect(paperId, {}, who);
    expect([res.status, code(res)]).toEqual([403, 'EDITOR_CONFLICT_OF_INTEREST']);
    expect(await snapshot(paperId)).toEqual(before);
  };
  const admin = async () => {
    const editor = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(editor);
    return editor;
  };

  it('not as the submitter', async () => {
    const editor = await admin();
    const paper = await submitted();
    await prisma.paper.update({ where: { id: paper.id }, data: { submittingUserId: editor.id } });
    await refused(paper.id, editor);
    // another editor can
    expect((await publishDirect(paper.id)).status).toBe(201);
  });

  it('not as a co-author matched by e-mail, whatever its capitals', async () => {
    const editor = await admin();
    const paper = await submitPaperViaApi(ctx.author, {
      title: title('A Coauthored Editorial'),
      coAuthors: [{ firstName: 'Co', lastName: 'Writer', email: editor.email.toUpperCase() }],
    });
    await refused(paper.id, editor);
  });

  it('not as a co-author linked by account', async () => {
    const editor = await admin();
    const paper = await submitPaperViaApi(ctx.author, {
      title: title('A Linked Coauthor'),
      coAuthors: [{ firstName: 'Co', lastName: 'Linked', email: 'linked@elsewhere.example.test' }],
    });
    await prisma.paperAuthor.updateMany({
      where: { paperId: paper.id, email: 'linked@elsewhere.example.test' },
      data: { userId: editor.id },
    });
    await refused(paper.id, editor);
  });

  it('not with a declared conflict of interest', async () => {
    const editor = await admin();
    const paper = await submitted();
    await prisma.conflictOfInterest.create({
      data: { evaluatorId: editor.id, paperId: paper.id, reason: 'Close collaborator' },
    });
    await refused(paper.id, editor);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('setting open reviews aside', () => {
  it('needs the confirmation, then keeps submitted reviews and ends all evaluator access', async () => {
    const { paper, a1, a2 } = await underReview();
    expect((await submitReview(ctx.e1, a1, 'KEPT')).status).toBe(201);
    expect((await manuscript(ctx.e1, a1)).status).toBe(200); // a submitted reviewer could still read it
    expect((await manuscript(ctx.e2, a2)).status).toBe(200);

    const before = await snapshot(paper.id);
    for (const body of [{}, { confirmCancelOpenReviews: false }]) {
      const res = await publishDirect(paper.id, body);
      expect([res.status, code(res)]).toEqual([409, 'OPEN_REVIEWS_NOT_CONFIRMED']);
    }
    // downloads above were audited and nothing else changed
    expect(await snapshot(paper.id)).toEqual(before);

    const reviewsOf = () =>
      prisma.review.findMany({
        where: { assignment: { reviewRound: { paperId: paper.id } } },
        include: { scores: { orderBy: { criterion: 'asc' } } },
      });
    const reviewsBefore = await reviewsOf();
    outbox.clear();
    await prisma.notification.deleteMany({ where: { userId: { in: [ctx.e1.id, ctx.e2.id] } } });

    const res = await publishDirect(paper.id, { confirmCancelOpenReviews: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.cancelledAssignments).toBe(1);

    expect(await reviewsOf()).toEqual(reviewsBefore);
    const states = await prisma.reviewAssignment.findMany({
      where: { id: { in: [a1, a2] } },
      orderBy: { slotNumber: 'asc' },
    });
    expect(states.map((s) => s.status)).toEqual(['SUBMITTED', 'CANCELLED']);
    expect(
      (await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } })).status,
    ).toBe('CANCELLED');

    // access ends at once, for the cancelled reviewer AND the one who had submitted
    for (const [who, assignment] of [
      [ctx.e1, a1],
      [ctx.e2, a2],
    ] as const) {
      expect((await manuscript(who, assignment)).status).toBe(403);
      expect((await versionDownload(who, paper.id)).status).toBe(403);
    }
    const cancelledView = await api()
      .get(`/api/v1/evaluator/assignments/${a2}`)
      .set('Authorization', ctx.e2.auth);
    expect(cancelledView.status).toBe(403);
    const ownReview = await api()
      .get(`/api/v1/evaluator/assignments/${a1}`)
      .set('Authorization', ctx.e1.auth);
    expect(ownReview.body.data).toMatchObject({
      hasBlindedManuscript: false,
      canSubmit: false,
      peerReviewAvailable: false,
    });
    expect(JSON.stringify(ownReview.body)).not.toMatch(/reviewPath|EDITORIAL|anniversary/);
    // the other reviewer's work stays sealed, and the cancelled one cannot submit
    const peer = await api()
      .get(`/api/v1/evaluator/assignments/${a1}/peer-review`)
      .set('Authorization', ctx.e1.auth);
    expect(peer.status).toBe(403);
    expect((await submitReview(ctx.e2, a2, 'LATE')).status).toBeGreaterThanOrEqual(403);
    expect(await prisma.review.count({ where: { assignmentId: a2 } })).toBe(0);

    // the cancelled evaluator is told in neutral words; the one who submitted is not written to
    const told = await prisma.notification.findMany({
      where: { userId: { in: [ctx.e1.id, ctx.e2.id] } },
    });
    expect(told.map((n) => [n.userId, n.title])).toEqual([
      [ctx.e2.id, 'Review assignment withdrawn'],
    ]);
    const everything = JSON.stringify([told, outbox.to(ctx.e2.email), outbox.to(ctx.e1.email)]);
    expect(outbox.to(ctx.e2.email)).toHaveLength(1);
    for (const secret of [
      SECRET_REASON_WORD,
      'Quillfeather',
      ctx.author.email,
      'Zephyrine',
      'editorial decision',
      'directly',
      'without review',
    ]) {
      expect(everything, secret).not.toContain(secret);
    }
  });

  it('cancels invitations that were never answered, which also needs the confirmation', async () => {
    const paper = await submitted();
    await screenPaper(ctx.admin, paper.id);
    await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
    expect(code(await publishDirect(paper.id))).toBe('OPEN_REVIEWS_NOT_CONFIRMED');
    const res = await publishDirect(paper.id, { confirmCancelOpenReviews: true });
    expect(res.body.data.cancelledAssignments).toBe(2);
    const tokens = await prisma.invitationToken.findMany({
      where: { assignment: { reviewRound: { paperId: paper.id } } },
    });
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every((t) => t.usedAt !== null)).toBe(true);
  });

  it('works after a revision was submitted, leaving the first round and its decision alone', async () => {
    const { paper } = await reviewedPaper(ctx, { title: title('A Revised Manuscript') });
    await decide(ctx.admin, paper.id, 'MINOR_REVISION');
    const revision = await api()
      .post(`/api/v1/papers/${paper.id}/revisions`)
      .set('Authorization', ctx.author.auth)
      .attach('manuscript', await samplePdf('v2'), 'v2.pdf')
      .attach('blindedManuscript', await samplePdf('v2 blinded'), 'v2b.pdf')
      .attach('rebuttalLetter', await samplePdf('response'), 'response.pdf')
      .field('blindedConfirmed', 'true')
      .field('changeSummary', 'Addressed every comment of both reviewers in detail.');
    expect(revision.status, JSON.stringify(revision.body)).toBe(201);
    const first = await prisma.reviewRound.findFirstOrThrow({
      where: { paperId: paper.id },
      include: { decisions: true },
    });
    const res = await publishDirect(paper.id, { confirmCancelOpenReviews: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(
      await prisma.reviewRound.findUniqueOrThrow({
        where: { id: first.id },
        include: { decisions: true },
      }),
    ).toEqual(first);
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('records and what the author sees', () => {
  it('writes the audit entry and tells the author, without the reason or the editor', async () => {
    const paper = await submitted();
    const before = await row(paper.id);
    outbox.clear();
    const res = await publishDirect(paper.id, { articleType: 'EDITORIAL' });
    expect(res.status).toBe(201);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'PAPER_DIRECT_PUBLISH', entityId: paper.id },
    });
    expect(audit).toMatchObject({ userId: ctx.admin.id, userRole: 'ADMIN', entityType: 'Paper' });
    expect(audit.details).toMatchObject({
      paperCode: before.paperCode,
      previousStatus: 'SUBMITTED',
      reason: REASON,
      cancelledAssignments: 0,
      decisionId: res.body.data.decisionId,
      publicationId: res.body.data.publicationId,
      articleType: 'EDITORIAL',
    });
    const statusMoves = await prisma.auditLog.findMany({
      where: { action: 'PAPER_STATUS_CHANGED', entityId: paper.id },
    });
    expect(
      statusMoves.map((a) => (a.details as { to: string }).to).filter((to) => to !== 'SUBMITTED'),
    ).toEqual(expect.arrayContaining(['ACCEPTED', 'IN_PRODUCTION']));

    const notices = await prisma.notification.findMany({
      where: { userId: ctx.author.id, actionUrl: `/author/papers/${paper.id}` },
    });
    expect(notices.map((n) => n.message)).toContain(
      `${before.paperCode}: Accepted by editorial decision.`,
    );
    const mail = outbox.to(ctx.author.email).find((m) => m.subject.includes(before.paperCode))!;
    expect(mail.text).toContain('accepted your manuscript by editorial decision');
    expect(mail.text).not.toMatch(/following peer review|reviewer feedback/i);

    const as = (url: string) => api().get(url).set('Authorization', ctx.author.auth);
    const detail = await as(`/api/v1/papers/${paper.id}`);
    expect(detail.body.data).toMatchObject({
      reviewPath: 'EDITORIAL_DIRECT',
      status: 'IN_PRODUCTION',
    });
    const timeline = await as(`/api/v1/papers/${paper.id}/timeline`);
    expect(timeline.body.data.map((e: { label: string }) => e.label)).toContain(
      'Accepted by editorial decision',
    );
    const feedback = await as(`/api/v1/papers/${paper.id}/feedback`);
    expect(feedback.body.data.rounds).toEqual([]);
    expect((await as(`/api/v1/papers/${paper.id}/decision-letter`)).status).toBe(404);
    const seen = JSON.stringify([detail.body, timeline.body, feedback.body, notices, mail]);
    for (const secret of [SECRET_REASON_WORD, 'directReason', 'Zephyrine', ctx.admin.id]) {
      expect(seen, secret).not.toContain(secret);
    }
  });

  it('shows editors the reason, the basis and the filtered list', async () => {
    const paper = await submitted();
    await publishDirect(paper.id);
    const as = (url: string) => api().get(url).set('Authorization', ctx.admin.auth);
    const detail = await as(`/api/v1/admin/papers/${paper.id}`);
    expect(detail.body.data).toMatchObject({ reviewPath: 'EDITORIAL_DIRECT' });
    expect(detail.body.data.decisions).toEqual([
      expect.objectContaining({
        basis: 'EDITORIAL_DIRECT',
        directReason: REASON,
        roundNumber: null,
      }),
    ]);
    const direct = await as('/api/v1/admin/papers?reviewPath=EDITORIAL_DIRECT&pageSize=100');
    const peer = await as('/api/v1/admin/papers?reviewPath=PEER_REVIEWED&pageSize=100');
    expect(
      direct.body.data.every((p: { reviewPath: string }) => p.reviewPath === 'EDITORIAL_DIRECT'),
    ).toBe(true);
    expect(direct.body.data.map((p: { id: string }) => p.id)).toContain(paper.id);
    expect(peer.body.data.map((p: { id: string }) => p.id)).not.toContain(paper.id);
    expect((await as('/api/v1/admin/papers?reviewPath=ALL')).status).toBe(400);
    const queue = await as('/api/v1/admin/production-queue');
    expect(queue.body.data.find((q: { paperId: string }) => q.paperId === paper.id)).toMatchObject({
      reviewPath: 'EDITORIAL_DIRECT',
    });
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('Rule 14 at publication', () => {
  const facts = (patch: Partial<PublicationEvidence> = {}): PublicationEvidence => ({
    reviewPath: 'PEER_REVIEWED',
    decisions: [
      {
        id: 'd1',
        decisionType: 'ACCEPT',
        basis: 'PEER_REVIEW',
        directReason: null,
        renderedAt: new Date('2026-01-01'),
      },
    ],
    reviewRounds: [{ assignments: [{ id: 'a' }, { id: 'b' }] }],
    ...patch,
  });

  it('states the rule as one function', () => {
    expect(publicationEvidenceProblem(facts())).toBeNull();
    // two reviews spread over two rounds are not "a round with two submitted reviews"
    expect(
      publicationEvidenceProblem(
        facts({ reviewRounds: [{ assignments: [{ id: 'a' }] }, { assignments: [{ id: 'b' }] }] }),
      ),
    ).toMatch(/two submitted reviewer reviews/);
    expect(publicationEvidenceProblem(facts({ decisions: [] }))).toMatch(/no current ACCEPT/);
    const [accept] = facts().decisions;
    expect(
      publicationEvidenceProblem(
        facts({
          decisions: [
            accept,
            { ...accept, id: 'd2', decisionType: 'REJECT', renderedAt: new Date('2026-02-01') },
          ],
        }),
      ),
    ).toMatch(/no current ACCEPT/);
    expect(
      publicationEvidenceProblem(
        facts({ decisions: [{ ...accept, basis: 'EDITORIAL_DIRECT', directReason: REASON }] }),
      ),
    ).toMatch(/not a peer-review decision/);
    expect(publicationEvidenceProblem(facts({ reviewPath: 'EDITORIAL_DIRECT' }))).toMatch(
      /no editorial-direct decision/,
    );
    expect(
      publicationEvidenceProblem(
        facts({
          reviewPath: 'EDITORIAL_DIRECT',
          reviewRounds: [],
          decisions: [{ ...accept, basis: 'EDITORIAL_DIRECT', directReason: REASON }],
        }),
      ),
    ).toBeNull();
  });

  it('publishes a direct paper with no review record at all, Online First and in an issue', async () => {
    const online = await submitted();
    const done = await publishDirect(online.id);
    expect(await prisma.reviewRound.count({ where: { paperId: online.id } })).toBe(0);
    const published = await api()
      .post(`/api/v1/admin/publications/${done.body.data.publicationId}/publish`)
      .set('Authorization', ctx.admin.auth)
      .attach('cameraReadyPdf', await samplePdf('direct'), 'direct.pdf');
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect((await row(online.id)).status).toBe('PUBLISHED');

    const inIssue = await submitted();
    const second = await publishDirect(inIssue.id);
    const issueId = await createIssue(ctx.admin, 301, 1);
    const placed = await api()
      .post(`${ARCHIVE}/issues/${issueId}/articles`)
      .set('Authorization', ctx.admin.auth)
      .send({ expectedVersion: (await getIssue(ctx.admin, issueId)).version, paperId: inIssue.id });
    expect(placed.status, JSON.stringify(placed.body)).toBe(200);
    await uploadCameraReady(ctx.admin, second.body.data.publicationId, await samplePdf('in issue'));
    await prisma.publication.update({
      where: { id: second.body.data.publicationId },
      data: { startPage: 1, endPage: 2 },
    });
    const issue = await getIssue(ctx.admin, issueId);
    expect(issue.blockers).toEqual([]);
    const released = await api()
      .post(`${ARCHIVE}/issues/${issueId}/release`)
      .set('Authorization', ctx.admin.auth)
      .send({ expectedVersion: issue.version });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect((await row(inIssue.id)).status).toBe('PUBLISHED');
  });

  it('still publishes a peer-reviewed paper accepted in an editor-only round (owner decision)', async () => {
    const { paper } = await reviewedPaper(ctx, { title: title('An Editor Only Acceptance') });
    await decide(ctx.admin, paper.id, 'MINOR_REVISION');
    await prisma.paper.update({ where: { id: paper.id }, data: { status: 'REVISION_SUBMITTED' } });
    await api()
      .post(`/api/v1/admin/papers/${paper.id}/editor-only-round`)
      .set('Authorization', ctx.admin.auth);
    expect((await decide(ctx.admin, paper.id, 'ACCEPT')).status).toBe(201);
    const moved = await api()
      .post('/api/v1/admin/publications')
      .set('Authorization', ctx.admin.auth)
      .send({ paperId: paper.id });
    expect(moved.status, JSON.stringify(moved.body)).toBe(201);
  });

  it('refuses a peer-reviewed paper whose round has only one submitted review', async () => {
    const { paper, a1 } = await underReview();
    await submitReview(ctx.e1, a1, 'ONLY');
    // forced past the workflow: an accepted paper with an ACCEPT on a round holding one review
    const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
    await prisma.reviewRound.update({ where: { id: round.id }, data: { status: 'COMPLETED' } });
    await prisma.editorialDecision.create({
      data: {
        paperId: paper.id,
        reviewRoundId: round.id,
        editorId: ctx.admin.id,
        decisionType: 'ACCEPT',
        decisionLetter: 'Forced for the test.',
      },
    });
    await prisma.paper.update({ where: { id: paper.id }, data: { status: 'ACCEPTED' } });

    const moved = await api()
      .post('/api/v1/admin/publications')
      .set('Authorization', ctx.admin.auth)
      .send({ paperId: paper.id });
    expect([moved.status, code(moved)]).toEqual([409, 'PUBLICATION_GATE_VIOLATION']);
    expect(moved.body.error.message).toContain('two submitted reviewer reviews');
    const issueId = await createIssue(ctx.admin, 302, 1);
    const added = await api()
      .post(`${ARCHIVE}/issues/${issueId}/articles`)
      .set('Authorization', ctx.admin.auth)
      .send({ expectedVersion: 2, paperId: paper.id });
    expect([added.status, code(added)]).toEqual([409, 'PUBLICATION_GATE_VIOLATION']);
    expect(await prisma.publication.count({ where: { paperId: paper.id } })).toBe(0);
    expect((await row(paper.id)).status).toBe('ACCEPTED');
  });

  it('refuses to publish or release once the acceptance is no longer current', async () => {
    const paper = await acceptedPaper(ctx, { title: title('A Withdrawn Acceptance') });
    const issueId = await createIssue(ctx.admin, 303, 1);
    const moved = await api()
      .post('/api/v1/admin/publications')
      .set('Authorization', ctx.admin.auth)
      .send({ paperId: paper.id, issueId, startPage: 1, endPage: 2 });
    const publicationId = moved.body.data.publicationId as string;
    await uploadCameraReady(ctx.admin, publicationId, await samplePdf('stranded'));
    // retiring the decision is the one change the database allows
    await prisma.editorialDecision.updateMany({
      where: { paperId: paper.id },
      data: { isCurrent: false },
    });
    const issue = await getIssue(ctx.admin, issueId);
    expect(issue.blockers.map((b: { code: string }) => b.code)).toEqual([
      'MISSING_PUBLICATION_EVIDENCE',
    ]);
    const online = await api()
      .post(`/api/v1/admin/publications/${publicationId}/publish-online-first`)
      .set('Authorization', ctx.admin.auth);
    expect([online.status, code(online)]).toEqual([409, 'PUBLICATION_GATE_VIOLATION']);
    expect((await row(paper.id)).status).toBe('IN_PRODUCTION');
  });
});

// --------------------------------------------------------------------------------------------------------------
describe('at the same moment', () => {
  it('two editors publish one paper: exactly once', async () => {
    const other = await createUser({ role: UserRole.ADMIN });
    await stepUpAdmin(other);
    const paper = await submitted();
    const results = await Promise.all([
      publishDirect(paper.id),
      publishDirect(paper.id, {}, other),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(['DIRECT_PUBLISH_NOT_ALLOWED', 'STALE_VERSION']).toContain(
      code(results.find((r) => r.status === 409)!),
    );
    expect(await prisma.editorialDecision.count({ where: { paperId: paper.id } })).toBe(1);
    expect(await prisma.publication.count({ where: { paperId: paper.id } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: paper.id, action: 'PAPER_DIRECT_PUBLISH' },
      }),
    ).toBe(1);
  });

  /** Whatever the order, the end state is one of the two complete outcomes. */
  const assertNoHalfState = async (
    paperId: string,
    assignmentId: string,
    review: { status: number },
    direct: { status: number },
  ) => {
    const paper = await row(paperId);
    const assignment = await prisma.reviewAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
      include: { review: { include: { scores: true } } },
    });
    if (review.status === 201) {
      expect(assignment.status).toBe('SUBMITTED');
      expect(assignment.review).toMatchObject({ isLocked: true });
      expect(assignment.review!.scores).toHaveLength(6);
    } else {
      expect(review.status).toBeGreaterThanOrEqual(403);
      expect(assignment.status).toBe('CANCELLED');
      expect(assignment.review).toBeNull();
    }
    if (direct.status === 201) {
      expect(paper).toMatchObject({ status: 'IN_PRODUCTION', reviewPath: 'EDITORIAL_DIRECT' });
      expect(
        await prisma.reviewAssignment.count({
          where: {
            reviewRound: { paperId },
            status: { in: ['INVITED', 'ACCEPTED', 'IN_PROGRESS'] },
          },
        }),
      ).toBe(0);
    } else {
      expect(paper.reviewPath).toBe('PEER_REVIEWED');
      expect(
        await prisma.editorialDecision.count({ where: { paperId, basis: 'EDITORIAL_DIRECT' } }),
      ).toBe(0);
      expect(await prisma.publication.count({ where: { paperId } })).toBe(0);
      expect(await prisma.reviewRound.count({ where: { paperId, status: 'CANCELLED' } })).toBe(0);
    }
  };

  it('a first review arriving as the editor publishes: recorded before, or refused', async () => {
    const seen = new Set<number>();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { paper, a1 } = await underReview();
      const [review, direct] = await Promise.all([
        submitReview(ctx.e1, a1, `RACE${attempt}`),
        publishDirect(paper.id, { confirmCancelOpenReviews: true }),
      ]);
      // a first review does not change the paper row, so the direct publication always goes through
      expect(direct.status, JSON.stringify(direct.body)).toBe(201);
      await assertNoHalfState(paper.id, a1, review, direct);
      seen.add(review.status);
    }
    expect(seen.size).toBeGreaterThan(0);
  });

  it('the LAST review arriving as the editor publishes: one wins completely', async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { paper, a1, a2 } = await underReview();
      await submitReview(ctx.e1, a1, 'FIRST');
      const [review, direct] = await Promise.all([
        submitReview(ctx.e2, a2, `LAST${attempt}`),
        publishDirect(paper.id, { confirmCancelOpenReviews: true }),
      ]);
      expect([review.status === 201, direct.status === 201]).toContain(true);
      expect(review.status === 201 && direct.status === 201).toBe(false);
      if (direct.status !== 201) expect(code(direct)).toBe('STALE_VERSION');
      await assertNoHalfState(paper.id, a2, review, direct);
    }
  });
});
