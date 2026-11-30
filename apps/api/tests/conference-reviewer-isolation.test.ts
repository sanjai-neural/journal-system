import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, RoundStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  type TestUser,
} from './helpers/factory.js';
import { reviewBody } from './helpers/flow.js';
import {
  closeSubmissions,
  inviteCommitteeMember,
  respondToCommitteeInvitation,
  startReview,
  submitConferencePaper,
  createPublishedConference,
} from './helpers/conference-factory.js';

/**
 * Cross-reviewer blindness (Rule 7) for a conference paper — re-running reviews.test.ts's existing proof
 * under the new target, exactly as docs/CONFERENCE_REVIEW_DESIGN.md §6/§10 call for: no new isolation
 * mechanism, just confirming the existing paper-keyed one still holds once a conference paper actually
 * reaches these states.
 */
describe('Conference reviewer cross-blindness (Rule 7) and round completion', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let paperId: string;
  let a1: string;
  let a2: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    e1 = await createUser({ role: UserRole.EVALUATOR });
    e2 = await createUser({ role: UserRole.EVALUATOR });

    const { conference, track } = await createPublishedConference(admin);
    const paper = await submitConferencePaper(author, conference.slug, track.id);
    paperId = paper.id;
    await screenPaper(admin, paperId);
    for (const e of [e1, e2]) {
      await inviteCommitteeMember(admin, conference.id, e.email);
      await respondToCommitteeInvitation(e.email, 'ACCEPT');
    }
    await closeSubmissions(admin, conference.id, conference.version);
    await startReview(admin, conference.id, conference.version + 1);
    const assign = await assignEvaluators(admin, paperId, [e1, e2]);
    expect(assign.status, JSON.stringify(assign.body)).toBe(201);
    const [slot1, slot2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    a1 = slot1.assignmentId;
    a2 = slot2.assignmentId;
    await acceptAssignment(e1, a1);
    await acceptAssignment(e2, a2);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const submit = (evaluator: TestUser, assignmentId: string, body: ReturnType<typeof reviewBody>) =>
    api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(body);
  const peer = (evaluator: TestUser, assignmentId: string) =>
    api()
      .get(`/api/v1/evaluator/assignments/${assignmentId}/peer-review`)
      .set('Authorization', evaluator.auth);

  it('hides the other evaluator’s review until BOTH have submitted, then reveals it anonymously', async () => {
    // Nobody has submitted
    expect((await peer(e1, a1)).status).toBe(403);
    expect((await peer(e1, a1)).body.error.code).toBe('PEER_REVIEW_LOCKED');

    // e2 submits; e1 (who has NOT submitted) still cannot see it — nor in the detail payload
    const e2Submit = await submit(e2, a2, reviewBody('REJECT', 'C-SECRET-E2'));
    expect(e2Submit.status).toBe(201);
    const blocked = await peer(e1, a1);
    expect(blocked.status).toBe(403);
    const detail = await api()
      .get(`/api/v1/evaluator/assignments/${a1}`)
      .set('Authorization', e1.auth);
    expect(detail.body.data.peerReviewAvailable).toBe(false);
    expect(JSON.stringify(detail.body)).not.toMatch(/C-SECRET-E2|REJECT/);

    // e1 submits -> round completes; both can now see each other's anonymous review
    const e1Submit = await submit(e1, a1, reviewBody('ACCEPT', 'C-SECRET-E1'));
    expect(e1Submit.status).toBe(201);
    expect(e1Submit.body.data.roundCompleted).toBe(true);

    const seen = await peer(e1, a1);
    expect(seen.status).toBe(200);
    expect(seen.body.data).toMatchObject({ label: 'Reviewer B', recommendation: 'REJECT' });
    expect(seen.body.data.scores).toHaveLength(6);
    // The peer view shows the OTHER evaluator's scores/comments-for-author (that is the point of "peer"),
    // but never their identity or their confidential, editor-only note.
    expect(seen.body.data).not.toHaveProperty('confidentialComments');
    const raw = JSON.stringify(seen.body);
    expect(raw).not.toMatch(/CONFIDENTIAL-EDITOR-NOTE|Claude|Shannon/);

    const reverse = await peer(e2, a2);
    expect(reverse.body.data.label).toBe('Reviewer A');
    expect(reverse.body.data).not.toHaveProperty('confidentialComments');

    // The conference paper advanced through REVIEWS_COMPLETED to DECISION_PENDING, same as a journal paper.
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
      PaperStatus.DECISION_PENDING,
    );
    const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId } });
    expect(round.status).toBe(RoundStatus.COMPLETED);
    expect(round.completedAt).not.toBeNull();
  });

  it('the existing admin reviews view (editor-only) works unmodified for a conference paper, confidential comments included', async () => {
    const res = await api()
      .get(`/api/v1/admin/papers/${paperId}/reviews`)
      .set('Authorization', admin.auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.reviews).toHaveLength(2);
    const confidential = res.body.data.reviews.map(
      (r: { confidentialComments: string }) => r.confidentialComments,
    );
    expect(confidential).toEqual(
      expect.arrayContaining([
        expect.stringContaining('CONFIDENTIAL-EDITOR-NOTE'),
        expect.stringContaining('CONFIDENTIAL-EDITOR-NOTE'),
      ]),
    );
  });
});
