import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole, PaperStatus } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  addCoAuthor,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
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
  startReview,
  submitConferencePaper,
} from './helpers/conference-factory.js';

/** Pairwise-ordered dates, all shifted the same number of days into the past, so the DB's
 * chk_conference_deadline_order CHECK (which compares these fields to each other, never to "now") stays
 * satisfied while every one of them reads as already passed. */
function backdatedDeadlines() {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);
  return {
    submissionDeadline: daysAgo(100),
    reviewDeadline: daysAgo(70),
    notificationDate: daysAgo(55),
    cameraReadyDeadline: daysAgo(40),
    startDate: daysAgo(10),
    endDate: daysAgo(7),
  };
}

/**
 * Conference reviewer assignment (AGENTS.md §3.5, C3a): the Program-Committee-filtered picker, the
 * IN_REVIEW + review-deadline preconditions, the chair-conflict check, and the guard widened through
 * DECISION_PENDING (amendment b) — all layered on the same slot machinery a journal paper uses unchanged.
 */
describe('Conference reviewer assignment', () => {
  let chair: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function freshConferenceAndScreenedPaper() {
    const { conference, track } = await createPublishedConference(chair);
    const paper = await submitConferencePaper(author, conference.slug, track.id);
    await screenPaper(chair, paper.id);
    return { conference, track, paper };
  }

  it('lists only ACCEPTED Program Committee members as candidates (not invited-only, declined, or cancelled)', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, paper } = await freshConferenceAndScreenedPaper();

    const accepted = await createUser({ role: UserRole.EVALUATOR });
    const invitedOnly = await createUser({ role: UserRole.EVALUATOR });
    const declined = await createUser({ role: UserRole.EVALUATOR });
    const outsider = await createUser({ role: UserRole.EVALUATOR });

    await inviteCommitteeMember(chair, conference.id, accepted.email);
    await respondToCommitteeInvitation(accepted.email, 'ACCEPT');
    await inviteCommitteeMember(chair, conference.id, invitedOnly.email);
    await inviteCommitteeMember(chair, conference.id, declined.email);
    await respondToCommitteeInvitation(declined.email, 'DECLINE');

    const res = await api()
      .get(`/api/v1/admin/papers/${paper.id}/evaluator-candidates`)
      .set('Authorization', chair.auth);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((c: { userId: string }) => c.userId);
    expect(ids).toContain(accepted.id);
    expect(ids).not.toContain(invitedOnly.id);
    expect(ids).not.toContain(declined.id);
    expect(ids).not.toContain(outsider.id);
  });

  it('409s assigning an evaluator who has not accepted the Program Committee invitation', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, paper } = await freshConferenceAndScreenedPaper();
    const member = await createUser({ role: UserRole.EVALUATOR });
    await inviteCommitteeMember(chair, conference.id, member.email);
    await respondToCommitteeInvitation(member.email, 'ACCEPT');
    const outsider = await createUser({ role: UserRole.EVALUATOR });

    await closeSubmissions(chair, conference.id, conference.version);
    const started = await startReview(chair, conference.id, conference.version + 1);
    expect(started.status).toBe('IN_REVIEW');

    const res = await assignEvaluators(chair, paper.id, [member, outsider]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_PROGRAM_COMMITTEE_MEMBER');
  });

  it('409s assigning evaluators before the chair has started review', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, paper } = await freshConferenceAndScreenedPaper();
    const e1 = await createUser({ role: UserRole.EVALUATOR });
    const e2 = await createUser({ role: UserRole.EVALUATOR });
    await inviteCommitteeMember(chair, conference.id, e1.email);
    await respondToCommitteeInvitation(e1.email, 'ACCEPT');
    await inviteCommitteeMember(chair, conference.id, e2.email);
    await respondToCommitteeInvitation(e2.email, 'ACCEPT');

    const res = await assignEvaluators(chair, paper.id, [e1, e2]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_REVIEW_NOT_STARTED');
  });

  it('400s starting review with no deadline set, and with a deadline already in the past', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference } = await createPublishedConference(chair);
    await closeSubmissions(chair, conference.id, conference.version);

    await prisma.conference.update({
      where: { id: conference.id },
      data: { reviewDeadline: null },
    });
    const missing = await startReview(chair, conference.id, conference.version + 1).catch(
      (e: Error) => e,
    );
    expect(missing).toBeInstanceOf(Error);
    expect(String(missing)).toContain('400');

    await prisma.conference.update({ where: { id: conference.id }, data: backdatedDeadlines() });
    const past = await startReview(chair, conference.id, conference.version + 1).catch(
      (e: Error) => e,
    );
    expect(past).toBeInstanceOf(Error);
    expect(String(past)).toContain('400');
  });

  it('409s assigning once the review deadline has passed, even though the conference is still IN_REVIEW', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, paper } = await freshConferenceAndScreenedPaper();
    const e1 = await createUser({ role: UserRole.EVALUATOR });
    const e2 = await createUser({ role: UserRole.EVALUATOR });
    for (const e of [e1, e2]) {
      await inviteCommitteeMember(chair, conference.id, e.email);
      await respondToCommitteeInvitation(e.email, 'ACCEPT');
    }
    await closeSubmissions(chair, conference.id, conference.version);
    await startReview(chair, conference.id, conference.version + 1);

    // IN_REVIEW is a terminal status in the state machine (no transition out), so the row can be
    // backdated directly: the status itself isn't re-validated against "now", only reviewDeadline is.
    await prisma.conference.update({ where: { id: conference.id }, data: backdatedDeadlines() });

    const res = await assignEvaluators(chair, paper.id, [e1, e2]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_REVIEW_DEADLINE_PASSED');
  });

  it('403s a chair who is a co-author of the paper (by e-mail match) from assigning reviewers', async () => {
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const conflictedChair = await createUser({ role: UserRole.ADMIN });
    const { conference, track } = await createPublishedConference(chair);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
    await addCoAuthor(author, draft.id, {
      firstName: 'Co',
      lastName: 'Author',
      email: conflictedChair.email,
      authorOrder: 2,
      isCorresponding: false,
    });
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf('conflict-original'),
      blinded: await samplePdf('conflict-blinded'),
    });
    expect(upload.status).toBe(201);
    const submit = await api()
      .post(`/api/v1/papers/${draft.id}/submit`)
      .set('Authorization', author.auth);
    expect(submit.status).toBe(200);
    const paper = draft;
    await screenPaper(chair, paper.id);

    const e1 = await createUser({ role: UserRole.EVALUATOR });
    const e2 = await createUser({ role: UserRole.EVALUATOR });
    for (const e of [e1, e2]) {
      await inviteCommitteeMember(chair, conference.id, e.email);
      await respondToCommitteeInvitation(e.email, 'ACCEPT');
    }
    await closeSubmissions(chair, conference.id, conference.version);
    await startReview(chair, conference.id, conference.version + 1);

    const res = await assignEvaluators(conflictedChair, paper.id, [e1, e2]);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EDITOR_CONFLICT_OF_INTEREST');
  });

  it(
    'assigns successfully once review has started, wording the invitation by track (never the null journal subjectCategory), ' +
      'and completing both reviews moves the paper to DECISION_PENDING (amendment b)',
    async () => {
      chair = await createUser({ role: UserRole.ADMIN });
      author = await createUser({ role: UserRole.AUTHOR });
      const { conference, track, paper } = await freshConferenceAndScreenedPaper();
      const e1 = await createUser({ role: UserRole.EVALUATOR });
      const e2 = await createUser({ role: UserRole.EVALUATOR });
      for (const e of [e1, e2]) {
        await inviteCommitteeMember(chair, conference.id, e.email);
        await respondToCommitteeInvitation(e.email, 'ACCEPT');
      }
      await closeSubmissions(chair, conference.id, conference.version);
      await startReview(chair, conference.id, conference.version + 1);

      const res = await assignEvaluators(chair, paper.id, [e1, e2]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const [s1, s2] = res.body.data.assignments as Array<{ assignmentId: string }>;

      const notifications = await prisma.notification.findMany({
        where: { userId: { in: [e1.id, e2.id] }, type: 'REVIEW_INVITATION' },
      });
      expect(notifications.length).toBe(2);
      for (const n of notifications) {
        expect(n.message).toContain(track.name);
        expect(n.message).not.toContain('null');
      }

      await acceptAssignment(e1, s1.assignmentId);
      await acceptAssignment(e2, s2.assignmentId);
      for (const [evaluator, assignmentId, tag] of [
        [e1, s1.assignmentId, 'E1'],
        [e2, s2.assignmentId, 'E2'],
      ] as const) {
        const r = await api()
          .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
          .set('Authorization', evaluator.auth)
          .send(reviewBody('ACCEPT', tag));
        expect(r.status, JSON.stringify(r.body)).toBe(201);
      }

      const final = await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } });
      expect(final.status).toBe(PaperStatus.DECISION_PENDING);
    },
  );
});
