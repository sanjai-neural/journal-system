import {
  api,
  acceptAssignment,
  assignEvaluators,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './factory.js';

export const SCORE_CRITERIA = [
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS',
] as const;

export const reviewBody = (recommendation = 'ACCEPT', tag = 'R') => ({
  recommendation,
  scores: SCORE_CRITERIA.map((criterion, i) => ({
    criterion,
    score: 3 + (i % 3),
    remarks: `${tag}-remark-${i}`,
  })),
  commentsForAuthor: `${tag}: The methodology is sound and the presentation is clear, though additional baselines would strengthen the evaluation.`,
  confidentialComments: `${tag}-CONFIDENTIAL-EDITOR-NOTE`,
  readyToPublish: true,
});

export const DECISION_LETTER =
  'Dear Author, following careful consideration of the independent reviews we have reached the decision below.';

export interface FlowActors {
  admin: TestUser;
  author: TestUser;
  e1: TestUser;
  e2: TestUser;
}

/** submitted → screened → assigned → both accepted → both reviews in (paper is DECISION_PENDING). */
export async function reviewedPaper(
  ctx: FlowActors,
  options: {
    title?: string;
    coAuthors?: Array<{ firstName: string; lastName: string; email: string; affiliation?: string }>;
    /** Multi-journal support (AGENTS.md §3.6, chunk 4). Omitted: defaults to the default journal. */
    journalId?: string;
    requestedIssueId?: string;
    subjectCategoryId?: string;
  } = {},
) {
  const paper = await submitPaperViaApi(ctx.author, {
    title: options.title ?? 'A Practical Study Of Resilient Stream Processing Pipelines',
    coAuthors: options.coAuthors,
    journalId: options.journalId,
    requestedIssueId: options.requestedIssueId,
    subjectCategoryId: options.subjectCategoryId,
  });
  await screenPaper(ctx.admin, paper.id);
  const res = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
  const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(ctx.e1, s1.assignmentId);
  await acceptAssignment(ctx.e2, s2.assignmentId);
  for (const [evaluator, assignmentId, tag] of [
    [ctx.e1, s1.assignmentId, 'E1'],
    [ctx.e2, s2.assignmentId, 'E2'],
  ] as const) {
    const r = await api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(reviewBody('ACCEPT', tag));
    if (r.status !== 201) throw new Error(`review failed: ${r.status} ${JSON.stringify(r.body)}`);
  }
  return { paper, a1: s1.assignmentId, a2: s2.assignmentId };
}

export async function decide(
  admin: TestUser,
  paperId: string,
  decisionType: string,
  extra: Record<string, unknown> = {},
) {
  return api()
    .post(`/api/v1/admin/papers/${paperId}/decisions`)
    .set('Authorization', admin.auth)
    .send({ decisionType, decisionLetter: DECISION_LETTER, ...extra });
}

/** Full journey up to an ACCEPTED paper. */
export async function acceptedPaper(
  ctx: FlowActors,
  options: Parameters<typeof reviewedPaper>[1] = {},
) {
  const flow = await reviewedPaper(ctx, options);
  const res = await decide(ctx.admin, flow.paper.id, 'ACCEPT');
  if (res.status !== 201)
    throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  return flow.paper;
}
