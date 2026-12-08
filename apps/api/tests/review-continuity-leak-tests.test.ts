import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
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
import { extractPdf, inflatedStreams } from './helpers/pdf.js';

/**
 * Evaluator continuity leak surface (docs/EVALUATOR_CONTINUITY_DESIGN.md §6.2, §10.2 mutations f, g, m, p, q):
 * round-scoping of cross-reviewer blindness across continuity rounds, the evaluator decision letter's
 * own-comments-only projection and round-boundary refusal, and readyToPublish never reaching an author.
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
    .attach('manuscript', await samplePdf(`leak-original-${unique}`), 'revised.pdf')
    .attach('blindedManuscript', await samplePdf(`leak-blinded-${unique}`), 'revised-blinded.pdf')
    .attach('rebuttalLetter', await samplePdf(`leak-response-${unique}`), 'response.pdf')
    .field('changeSummary', 'Addressed every reviewer comment in the resubmission.')
    .field('blindedConfirmed', 'true');
};

const peerReview = (evaluator: TestUser, assignmentId: string) =>
  api()
    .get(`/api/v1/evaluator/assignments/${assignmentId}/peer-review`)
    .set('Authorization', evaluator.auth);

const decisionLetter = (evaluator: TestUser, assignmentId: string, round: number) =>
  api()
    .get(`/api/v1/evaluator/assignments/${assignmentId}/decision-letter?round=${round}`)
    .set('Authorization', evaluator.auth)
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (c: Buffer) => chunks.push(c));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });

describe('evaluator continuity — leak surface', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let paperId: string;
  let r1a1: string;
  let r1a2: string;
  let r2a1: string;
  let r2a2: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });
    e2 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 20 });

    const paper = await submitPaperViaApi(author, { title: 'Continuity Leak Surface Study' });
    paperId = paper.id;
    await screenPaper(admin, paper.id);
    const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
    const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    r1a1 = s1.assignmentId;
    r1a2 = s2.assignmentId;
    await acceptAssignment(e1, r1a1);
    await acceptAssignment(e2, r1a2);
    await submitReview(e1, r1a1, reviewBody('ACCEPT', 'LEAK-R1-E1'));
    await submitReview(e2, r1a2, reviewBody('MINOR_REVISION', 'LEAK-R1-E2'));
    expect((await decide(admin, paper.id, 'MINOR_REVISION')).status).toBe(201);
    expect((await revisionRequest(author, paper.id)).status).toBe(201);

    const cont = await continueWithPanel(admin, paper.id);
    const r2 = cont.body.data.assignments as Array<{ assignmentId: string; evaluatorId: string }>;
    r2a1 = r2.find((a) => a.evaluatorId === e1.id)!.assignmentId;
    r2a2 = r2.find((a) => a.evaluatorId === e2.id)!.assignmentId;
    await acceptAssignment(e1, r2a1);
    await acceptAssignment(e2, r2a2);
    await submitReview(e1, r2a1, reviewBody('ACCEPT', 'LEAK-R2-E1'));
    await submitReview(e2, r2a2, reviewBody('ACCEPT', 'LEAK-R2-E2'));
    expect((await decide(admin, paper.id, 'ACCEPT')).status).toBe(201);
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("mutation (f): round 2's peer review never returns round 1's data, even with the same two evaluators", async () => {
    const res = await peerReview(e1, r2a1);
    expect(res.status).toBe(200);
    expect(res.body.data.commentsForAuthor).toContain('LEAK-R2-E2');
    expect(res.body.data.commentsForAuthor).not.toContain('LEAK-R1-E2');

    // round 1's peer review, fetched through the round-1 assignment, still only ever shows round 1
    const r1 = await peerReview(e1, r1a1);
    expect(r1.status).toBe(200);
    expect(r1.body.data.commentsForAuthor).toContain('LEAK-R1-E2');
    expect(r1.body.data.commentsForAuthor).not.toContain('LEAK-R2-E2');
  });

  it("mutations (g, m): the evaluator decision letter for round 1 contains only the caller's own comments, and round-boundary access is refused both ways", async () => {
    const own = await decisionLetter(e1, r2a1, 1);
    expect(own.status).toBe(200);
    const body = own.body as Buffer;
    const { text } = await extractPdf(body);
    const everything = body.toString('latin1') + inflatedStreams(body) + text;
    expect(everything).toContain('LEAK-R1-E1'); // the caller's own round-1 comments
    expect(everything).not.toContain('LEAK-R1-E2'); // never the peer's

    // mutation (g): the in-progress/current round has no letter yet for its own number, nor a future one
    expect((await decisionLetter(e1, r2a1, 2)).status).toBe(403);
    expect((await decisionLetter(e1, r2a1, 3)).status).toBe(403);

    // mutation (q): the assignment must belong to the caller
    expect((await decisionLetter(e2, r2a1, 1)).status).toBe(403);
  });

  it('mutation (p): readyToPublish never reaches an author-facing surface', async () => {
    const feedback = await api()
      .get(`/api/v1/papers/${paperId}/feedback`)
      .set('Authorization', author.auth);
    expect(feedback.status).toBe(200);
    expect(JSON.stringify(feedback.body)).not.toContain('readyToPublish');

    const letter = await api()
      .get(`/api/v1/papers/${paperId}/decision-letter?round=1`)
      .set('Authorization', author.auth);
    expect(letter.status).toBe(200);

    // the admin studio, by contrast, does see it
    const studio = await api()
      .get(`/api/v1/admin/papers/${paperId}/reviews?round=1`)
      .set('Authorization', admin.auth);
    expect(studio.status).toBe(200);
    expect(
      studio.body.data.reviews.map((r: { readyToPublish: boolean | null }) => r.readyToPublish),
    ).toEqual([true, true]);
  });
});
