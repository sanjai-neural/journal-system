import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
} from './helpers/factory.js';
import {
  acceptedPaper,
  decide,
  reviewBody,
  reviewedPaper,
  type FlowActors,
} from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/** Direct publications are counted apart and move no review, decision-time or acceptance figure. */

let ctx: FlowActors;

const get = async (url: string) => {
  const res = await api().get(url).set('Authorization', ctx.admin.auth);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data;
};

const figures = async () => {
  const dashboard = await get('/api/v1/admin/analytics/dashboard');
  const overview = await get('/api/v1/admin/analytics/overview');
  return {
    dashboard,
    overview,
    /** Everything that describes review and acceptance after review. */
    review: {
      // screening is not a review statistic: a paper that really was screened stays in it
      turnaround: dashboard.turnaround.filter((s: { key: string }) => s.key !== 'SCREENING'),
      reviewers: dashboard.reviewers,
      decisions: dashboard.decisions,
      accepted: dashboard.outcomes.accepted,
      decided: dashboard.outcomes.decided,
      inProgress: dashboard.outcomes.inProgress,
      acceptanceRate: dashboard.outcomes.acceptanceRate,
      rejectionRate: dashboard.outcomes.rejectionRate,
      overviewAcceptance: overview.acceptanceRate,
      overviewDays: overview.avgDaysToFirstDecision,
      overviewDecisions: overview.throughput.decisionsLast30Days,
    },
  };
};

const publish = async (publicationId: string) => {
  const res = await api()
    .post(`/api/v1/admin/publications/${publicationId}/publish`)
    .set('Authorization', ctx.admin.auth)
    .attach('cameraReadyPdf', await samplePdf('final'), 'final.pdf');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const directPublish = async (paperId: string) => {
  const paper = await prisma.paper.findUniqueOrThrow({ where: { id: paperId } });
  const res = await api()
    .post(`/api/v1/admin/papers/${paperId}/direct-publish`)
    .set('Authorization', ctx.admin.auth)
    .send({
      reason: 'An editorial of the board that needs no external review.',
      expectedUpdatedAt: paper.updatedAt.toISOString(),
      confirmCancelOpenReviews: true,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.publicationId as string;
};

beforeAll(async () => {
  await resetDatabase();
  ctx = {
    admin: await createUser({ role: UserRole.ADMIN }),
    author: await createUser({ role: UserRole.AUTHOR }),
    e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
    e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 }),
  };
  await stepUpAdmin(ctx.admin);
  // one peer-reviewed article published, one rejection: the real figures
  const accepted = await acceptedPaper(ctx, {
    title: 'The Peer Reviewed Article That Is Published',
  });
  const moved = await api()
    .post('/api/v1/admin/publications')
    .set('Authorization', ctx.admin.auth)
    .send({ paperId: accepted.id });
  await publish(moved.body.data.publicationId);
  const rejected = await reviewedPaper(ctx, {
    title: 'The Peer Reviewed Article That Is Rejected',
  });
  await decide(ctx.admin, rejected.paper.id, 'REJECT');
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('analytics and direct publication', () => {
  it('starts from real figures', async () => {
    const { review, dashboard, overview } = await figures();
    expect(review).toMatchObject({ accepted: 1, decided: 2, acceptanceRate: 50 });
    expect(review.reviewers.turnaround.n).toBe(4);
    expect(dashboard.publications).toEqual({ peerReviewed: 1, editorialDirect: 0 });
    expect(overview.throughput).toMatchObject({
      publishedLast30Days: 1,
      publishedDirectLast30Days: 0,
    });
  });

  it('a directly published new paper moves no review figure and is counted apart', async () => {
    const before = await figures();
    const paper = await submitPaperViaApi(ctx.author, { title: 'A Fresh Editorial Of The Board' });
    await publish(await directPublish(paper.id));
    const after = await figures();

    expect(after.review).toEqual(before.review);
    expect(after.dashboard.outcomes).toMatchObject({
      submitted: before.dashboard.outcomes.submitted + 1,
      editorialDirect: 1,
    });
    expect(after.dashboard.publications).toEqual({ peerReviewed: 1, editorialDirect: 1 });
    expect(after.overview.throughput).toMatchObject({
      publishedLast30Days: 2,
      publishedDirectLast30Days: 1,
    });
  });

  it('also takes the reviews already written for it out of every review statistic', async () => {
    const before = await figures();
    const paper = await submitPaperViaApi(ctx.author, {
      title: 'Set Aside Halfway Through Review',
    });
    await screenPaper(ctx.admin, paper.id);
    const res = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
    const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;
    await acceptAssignment(ctx.e1, s1.assignmentId);
    await acceptAssignment(ctx.e2, s2.assignmentId);
    await api()
      .post(`/api/v1/evaluator/assignments/${s1.assignmentId}/review`)
      .set('Authorization', ctx.e1.auth)
      .send(reviewBody('ACCEPT', 'SETASIDE'));
    // while it is still under peer review its review counts
    expect((await figures()).review.reviewers.turnaround.n).toBe(
      before.review.reviewers.turnaround.n + 1,
    );

    await directPublish(paper.id);
    const after = await figures();
    expect(after.review).toEqual(before.review);
    expect(after.dashboard.outcomes.editorialDirect).toBe(2);
  });
});
