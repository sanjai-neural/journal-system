import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  addCoAuthor,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  type TestUser,
} from './helpers/factory.js';
import { reviewBody } from './helpers/flow.js';
import {
  closeSubmissions,
  createPublishedConference,
  inviteCommitteeMember,
  respondToCommitteeInvitation,
  startReview,
  submitConferencePaper,
} from './helpers/conference-factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import {
  conferenceReleaseBlockers,
  type ReleaseGatePaper,
} from '../src/modules/conferences/conference-release-gate.js';
import { PaperStatusService } from '../src/modules/papers/paper-status.service.js';
import { emailService } from '../src/services/email/email.service.js';

/**
 * Batch decision release (C3c, AGENTS.md §3.5, docs/CONFERENCE_REVIEW_DESIGN.md §5). A decision recorded
 * on a conference paper has no effect until the chair releases every recorded decision for that conference
 * together — covered by conference-decisions.test.ts and conference-decision-leak-tests.test.ts. This file
 * covers the release action itself: the blocking checklist, the all-or-nothing transaction, idempotency,
 * the e-mail outbox and retry, and the database guards that make a half-released state impossible.
 */

const decisionUrl = (paperId: string) => `/api/v1/admin/conference-papers/${paperId}/decision`;
const record = (paperId: string, actor: TestUser, outcome: 'ACCEPT' | 'REJECT') =>
  api()
    .post(decisionUrl(paperId))
    .set('Authorization', actor.auth)
    .send({ outcome, decisionLetter: `Decision letter for ${paperId}: ${'x'.repeat(20)}` });

const previewUrl = (conferenceId: string) =>
  `/api/v1/admin/conferences/${conferenceId}/release-preview`;
const releaseUrl = (conferenceId: string) =>
  `/api/v1/admin/conferences/${conferenceId}/release-decisions`;
const preview = (conferenceId: string, actor: TestUser) =>
  api().get(previewUrl(conferenceId)).set('Authorization', actor.auth);
const release = (conferenceId: string, actor: TestUser, expectedVersion: number) =>
  api().post(releaseUrl(conferenceId)).set('Authorization', actor.auth).send({ expectedVersion });

const actions = async (entityId: string, action: string) =>
  prisma.auditLog.count({ where: { entityId, action } });

/** One conference, published, with two FRESH evaluators already on its accepted Program Committee.
 * Fresh evaluators per conference, rather than reusing one pair across the whole file, avoids the real
 * invitation outbox ever holding two invitation e-mails to the same address (the token regex would then
 * match the wrong, already-consumed one). */
async function conferenceWithPC(admin: TestUser) {
  const { conference, track } = await createPublishedConference(admin);
  const e1 = await createUser({ role: UserRole.EVALUATOR });
  const e2 = await createUser({ role: UserRole.EVALUATOR });
  for (const e of [e1, e2]) {
    await inviteCommitteeMember(admin, conference.id, e.email);
    await respondToCommitteeInvitation(e.email, 'ACCEPT');
  }
  return { conference, track, e1, e2 };
}

/** Submits and screens one paper, left at AWAITING_REVIEWER_ASSIGNMENT (no decision yet). */
async function submittedAndScreened(
  author: TestUser,
  admin: TestUser,
  conference: { slug: string },
  track: { id: string },
  tag: string,
) {
  const paper = await submitConferencePaper(author, conference.slug, track.id, {
    title: `Release Test Paper ${tag}`,
  });
  await screenPaper(admin, paper.id);
  return paper;
}

/** Assigns both evaluators, both accept, both submit a review — the paper reaches DECISION_PENDING. */
async function toDecisionPending(
  admin: TestUser,
  paper: { id: string },
  e1: TestUser,
  e2: TestUser,
  tag: string,
) {
  const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
  if (assign.status !== 201) {
    throw new Error(`assignEvaluators failed: ${assign.status} ${JSON.stringify(assign.body)}`);
  }
  const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(e1, s1.assignmentId);
  await acceptAssignment(e2, s2.assignmentId);
  for (const [evaluator, assignmentId, t] of [
    [e1, s1.assignmentId, `${tag}A`],
    [e2, s2.assignmentId, `${tag}B`],
  ] as const) {
    const r = await api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(reviewBody('ACCEPT', t));
    if (r.status !== 201) throw new Error(`review failed: ${r.status} ${JSON.stringify(r.body)}`);
  }
}

describe('conferenceReleaseBlockers (pure, amendment a — every status)', () => {
  const base: ReleaseGatePaper = {
    id: 'p1',
    paperCode: 'C1-0001',
    status: PaperStatus.DRAFT,
    hasCurrentDecision: false,
  };

  it('every non-exempt status without a decision blocks, naming the paper', () => {
    for (const status of [
      PaperStatus.DRAFT,
      PaperStatus.SUBMITTED,
      PaperStatus.ADMIN_SCREENING,
      PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
      PaperStatus.UNDER_REVIEW,
      PaperStatus.REVIEWS_COMPLETED,
      PaperStatus.DECISION_PENDING,
    ]) {
      const blockers = conferenceReleaseBlockers([{ ...base, status }]);
      expect(blockers, status).toHaveLength(1);
      expect(blockers[0]).toMatchObject({ paperId: 'p1', paperCode: 'C1-0001' });
      expect(blockers[0].reason).toMatch(/no decision/i);
    }
  });

  it('a status with a current decision never blocks', () => {
    for (const status of [PaperStatus.AWAITING_REVIEWER_ASSIGNMENT, PaperStatus.DECISION_PENDING]) {
      expect(conferenceReleaseBlockers([{ ...base, status, hasCurrentDecision: true }])).toEqual(
        [],
      );
    }
  });

  it('WITHDRAWAL_REQUESTED blocks with its own reason, even with a decision on record', () => {
    const blockers = conferenceReleaseBlockers([
      { ...base, status: PaperStatus.WITHDRAWAL_REQUESTED, hasCurrentDecision: true },
    ]);
    expect(blockers).toHaveLength(1);
    expect(blockers[0].reason).toMatch(/resolve the withdrawal request first/i);
  });

  it('DESK_REJECTED, WITHDRAWN, ACCEPTED and REJECTED are exempt, decision or not', () => {
    for (const status of [
      PaperStatus.DESK_REJECTED,
      PaperStatus.WITHDRAWN,
      PaperStatus.ACCEPTED,
      PaperStatus.REJECTED,
    ]) {
      expect(conferenceReleaseBlockers([{ ...base, status, hasCurrentDecision: false }])).toEqual(
        [],
      );
    }
  });
});

describe('Conference batch decision release — API', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('refused when the conference is not IN_REVIEW', async () => {
    const { conference, e1, e2 } = await conferenceWithPC(admin);
    const got = await preview(conference.id, admin);
    expect(got.body.data.canRelease).toBe(false);
    expect(got.body.data.conferenceStatus).toBe('PUBLISHED');

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, conference.version);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_STATE_CONFLICT');
  });

  it('refused without step-up', async () => {
    // `admin` builds and publishes the conference (publishing itself needs a step-up, so it cannot be the
    // actor under test); a second admin, who has NEVER stepped up at all, is the one who calls release.
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'nostep');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'nostep');
    await record(paper.id, admin, 'ACCEPT');

    const freshAdmin = await createUser({ role: UserRole.ADMIN });
    const res = await release(conference.id, freshAdmin, started.version);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('refused when a paper has no decision yet, naming it on both preview and release', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const undecided = await submittedAndScreened(author, admin, conference, track, 'blocked');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);

    const got = await preview(conference.id, admin);
    expect(got.body.data.canRelease).toBe(false);
    expect(got.body.data.blockers).toEqual([
      expect.objectContaining({ paperId: undecided.id, paperCode: undecided.paperCode }),
    ]);

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_RELEASE_BLOCKED');
    expect(JSON.stringify(res.body.error.details)).toContain(undecided.paperCode);
  });

  it('a withdrawal-requested paper blocks with its own reason, even once decided', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'withdrawing');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'withdrawing');
    await record(paper.id, admin, 'ACCEPT');

    const withdraw = await api()
      .post(`/api/v1/papers/${paper.id}/withdraw`)
      .set('Authorization', author.auth)
      .send({ reason: 'We found a critical flaw in our own methodology.' });
    expect(withdraw.status).toBe(200);

    const got = await preview(conference.id, admin);
    expect(got.body.data.blockers).toEqual([
      expect.objectContaining({
        paperId: paper.id,
        reason: expect.stringMatching(/resolve the withdrawal request first/i),
      }),
    ]);

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_RELEASE_BLOCKED');
  });

  it('desk-rejected and fully withdrawn papers are exempt and never block release', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const deskRejected = await submitConferencePaper(author, conference.slug, track.id, {
      title: 'Release Test Paper deskrej',
    });
    const deskRes = await api()
      .post(`/api/v1/admin/papers/${deskRejected.id}/desk-screening`)
      .set('Authorization', admin.auth)
      .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this conference.' });
    expect(deskRes.status).toBe(200);

    const withdrawn = await submittedAndScreened(author, admin, conference, track, 'fullwd');
    const wr = await api()
      .post(`/api/v1/papers/${withdrawn.id}/withdraw`)
      .set('Authorization', author.auth)
      .send({ reason: 'No longer able to attend or present this work.' });
    expect(wr.status).toBe(200);
    const approve = await api()
      .post(`/api/v1/admin/papers/${withdrawn.id}/withdrawal`)
      .set('Authorization', admin.auth)
      .send({ action: 'APPROVE' });
    expect(approve.status).toBe(200);

    const decided = await submittedAndScreened(author, admin, conference, track, 'decided');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, decided, e1, e2, 'decided');
    await record(decided.id, admin, 'ACCEPT');

    const got = await preview(conference.id, admin);
    expect(got.body.data.canRelease).toBe(true);
    expect(got.body.data.blockers).toEqual([]);

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toEqual({ released: 1, accepted: 1, rejected: 0 });
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: deskRejected.id } })).status).toBe(
      'DESK_REJECTED',
    );
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: withdrawn.id } })).status).toBe(
      'WITHDRAWN',
    );
  });

  it('releases: moves papers to ACCEPTED/REJECTED, stamps releasedAt, notifies, and e-mails the outcome', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const accepted = await submittedAndScreened(author, admin, conference, track, 'acc');
    const rejected = await submittedAndScreened(author, admin, conference, track, 'rej');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, accepted, e1, e2, 'acc');
    await toDecisionPending(admin, rejected, e1, e2, 'rej');
    const acceptDecision = await record(accepted.id, admin, 'ACCEPT');
    const rejectDecision = await record(rejected.id, admin, 'REJECT');
    expect(acceptDecision.status).toBe(201);
    expect(rejectDecision.status).toBe(201);

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toEqual({ released: 2, accepted: 1, rejected: 1 });

    expect((await prisma.paper.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      'ACCEPTED',
    );
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: rejected.id } })).status).toBe(
      'REJECTED',
    );
    const acceptedDecisionRow = await prisma.conferenceDecision.findFirstOrThrow({
      where: { paperId: accepted.id, isCurrent: true },
    });
    expect(acceptedDecisionRow.releasedAt).not.toBeNull();

    expect(
      await prisma.notification.count({
        where: { userId: author.id, type: 'EDITORIAL_DECISION' },
      }),
    ).toBeGreaterThanOrEqual(2);

    const emailRows = await prisma.conferenceDecisionEmail.findMany({
      where: { conferenceId: conference.id },
    });
    expect(emailRows).toHaveLength(2);
    expect(emailRows.every((r) => r.status === 'SENT')).toBe(true);

    const mail = outbox
      .to(author.email)
      .find(
        (m) =>
          m.subject.startsWith('Conference decision') && m.subject.includes(accepted.paperCode),
      );
    expect(mail?.subject).toContain('Conference decision');
    expect(mail?.text).not.toMatch(/CONFIDENTIAL-EDITOR-NOTE/);
    expect(mail?.text ?? '').not.toMatch(/accA-remark|rejA-remark/);
  });

  it('is idempotent: a second release call 409s with no duplicate side effects', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'idem');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'idem');
    await record(paper.id, admin, 'ACCEPT');

    await stepUpAdmin(admin);
    const first = await release(conference.id, admin, started.version);
    expect(first.status).toBe(200);
    const notifBefore = await prisma.notification.count({ where: { userId: author.id } });
    const emailsBefore = await prisma.conferenceDecisionEmail.count({
      where: { paperId: paper.id },
    });
    const releasedBefore = await actions(conference.id, 'CONFERENCE_DECISIONS_RELEASED');

    const second = await release(conference.id, admin, started.version + 1);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CONFERENCE_DECISIONS_ALREADY_RELEASED');

    expect(await prisma.notification.count({ where: { userId: author.id } })).toBe(notifBefore);
    expect(await prisma.conferenceDecisionEmail.count({ where: { paperId: paper.id } })).toBe(
      emailsBefore,
    );
    expect(await actions(conference.id, 'CONFERENCE_DECISIONS_RELEASED')).toBe(releasedBefore);
  });

  it('two concurrent release calls produce exactly one effect', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'race');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'race');
    await record(paper.id, admin, 'ACCEPT');
    await stepUpAdmin(admin);

    const [r1, r2] = await Promise.all([
      release(conference.id, admin, started.version),
      release(conference.id, admin, started.version),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([409].includes(statuses[1])).toBe(true);

    expect(await prisma.conferenceDecisionEmail.count({ where: { paperId: paper.id } })).toBe(1);
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
      'ACCEPTED',
    );
  });

  it('releases the LATEST recorded decision, not a stale one replaced before release', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'flip');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'flip');
    await record(paper.id, admin, 'ACCEPT');
    const replaced = await api().post(decisionUrl(paper.id)).set('Authorization', admin.auth).send({
      outcome: 'REJECT',
      decisionLetter: 'On further reflection this does not meet the bar.',
      overrideReason: 'A second read surfaced a methodological concern after the first decision.',
    });
    expect(replaced.status).toBe(201);

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ released: 1, accepted: 0, rejected: 1 });
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
      'REJECTED',
    );
  });

  it('a mail failure leaves the release intact; retry sends only the FAILED row, once', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'mailfail');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'mailfail');
    await record(paper.id, admin, 'ACCEPT');

    const send = vi.spyOn(emailService, 'sendMail').mockRejectedValue(new Error('SMTP refused'));
    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBe(200);
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
      'ACCEPTED',
    );
    const row = await prisma.conferenceDecisionEmail.findFirstOrThrow({
      where: { paperId: paper.id },
    });
    expect(row).toMatchObject({ status: 'FAILED', sentAt: null, attempts: 1 });
    expect(row.lastError).toContain('SMTP refused');
    send.mockRestore();

    const noFailedYet = await api()
      .get(`/api/v1/admin/conferences/${conference.id}/failed-release-emails`)
      .set('Authorization', admin.auth);
    expect(noFailedYet.body.data).toHaveLength(1);

    const retry1 = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/retry-failed-release-emails`)
      .set('Authorization', admin.auth)
      .send({});
    expect(retry1.status).toBe(200);
    expect(retry1.body.data).toMatchObject({ retried: 1, sent: 1, failed: 0 });
    const sentRow = await prisma.conferenceDecisionEmail.findFirstOrThrow({
      where: { paperId: paper.id },
    });
    expect(sentRow).toMatchObject({ status: 'SENT', attempts: 2 });

    // never re-sends a SENT row
    const retry2 = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/retry-failed-release-emails`)
      .set('Authorization', admin.auth)
      .send({});
    expect(retry2.body.data).toEqual({ retried: 0, sent: 0, failed: 0 });
    expect(
      (await prisma.conferenceDecisionEmail.findFirstOrThrow({ where: { paperId: paper.id } }))
        .attempts,
    ).toBe(2);
  });

  it('a failure mid-release rolls back everything: releasedAt stays null, no status/notification/outbox change', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const first = await submittedAndScreened(author, admin, conference, track, 'rollback1');
    const second = await submittedAndScreened(author, admin, conference, track, 'rollback2');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, first, e1, e2, 'rb1');
    await toDecisionPending(admin, second, e1, e2, 'rb2');
    await record(first.id, admin, 'ACCEPT');
    await record(second.id, admin, 'ACCEPT');

    const notifBefore = await prisma.notification.count({ where: { userId: author.id } });
    const original = PaperStatusService.transition.bind(PaperStatusService);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi
      .spyOn(PaperStatusService, 'transition')
      .mockImplementation(async (tx, paperId, to, ctx) => {
        // first.id sorts before second.id is not guaranteed; fail on whichever paper is processed second
        // by throwing on "second" specifically — the deterministic ORDER BY id in the release means
        // exactly one of the two papers is touched before this throws, proving the WHOLE transaction rolls
        // back, not just the failing row.
        if (paperId === second.id) throw new Error('disk on fire');
        return original(tx, paperId, to, ctx);
      });

    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBeGreaterThanOrEqual(500);
    spy.mockRestore();

    for (const paper of [first, second]) {
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        'DECISION_PENDING',
      );
      const decision = await prisma.conferenceDecision.findFirstOrThrow({
        where: { paperId: paper.id, isCurrent: true },
      });
      expect(decision.releasedAt).toBeNull();
    }
    expect(
      (await prisma.conference.findUniqueOrThrow({ where: { id: conference.id } })).status,
    ).toBe('IN_REVIEW');
    expect(await prisma.notification.count({ where: { userId: author.id } })).toBe(notifBefore);
    expect(
      await prisma.conferenceDecisionEmail.count({ where: { conferenceId: conference.id } }),
    ).toBe(0);
    expect(await actions(conference.id, 'CONFERENCE_DECISIONS_RELEASED')).toBe(0);
  });

  it('the immutability trigger refuses to UPDATE or DELETE a released decision, even via raw SQL', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'immutable');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'immutable');
    await record(paper.id, admin, 'ACCEPT');
    await stepUpAdmin(admin);
    const res = await release(conference.id, admin, started.version);
    expect(res.status).toBe(200);

    const decision = await prisma.conferenceDecision.findFirstOrThrow({
      where: { paperId: paper.id, isCurrent: true },
    });
    expect(decision.releasedAt).not.toBeNull();

    await expect(
      prisma.$executeRaw`UPDATE "ConferenceDecision" SET "decisionLetter" = 'tampered' WHERE id = ${decision.id}`,
    ).rejects.toThrow(/immutable/i);
    await expect(
      prisma.$executeRaw`DELETE FROM "ConferenceDecision" WHERE id = ${decision.id}`,
    ).rejects.toThrow(/cannot be deleted/i);
  });

  it('the DB trigger still refuses ACCEPTED/REJECTED without a matching released decision (ordering backstop)', async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'ordering');
    await closeSubmissions(admin, conference.id, conference.version);
    await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'ordering');
    await record(paper.id, admin, 'ACCEPT');
    // Decision recorded but NOT released — attempting the status move directly (as if the status
    // transition had run before releasedAt was stamped) must still fail.
    await expect(
      prisma.$executeRaw`UPDATE "Paper" SET status = 'ACCEPTED' WHERE id = ${paper.id}`,
    ).rejects.toThrow(/matching, released ConferenceDecision/);
  });

  it("after release, the author's feedback shows the outcome and comments, never a reviewer identity or confidential text", async () => {
    const { conference, track, e1, e2 } = await conferenceWithPC(admin);
    const paper = await submittedAndScreened(author, admin, conference, track, 'leak');
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    await toDecisionPending(admin, paper, e1, e2, 'leak');
    await record(paper.id, admin, 'ACCEPT');
    await stepUpAdmin(admin);
    const releaseRes = await release(conference.id, admin, started.version);
    expect(releaseRes.status).toBe(200);

    const feedback = await api()
      .get(`/api/v1/papers/${paper.id}/feedback`)
      .set('Authorization', author.auth);
    expect(feedback.status).toBe(200);
    expect(feedback.body.data.paperStatus).toBe('ACCEPTED');
    const round = feedback.body.data.rounds[0];
    expect(round.decision.decisionType).toBe('ACCEPT');
    expect(round.reviews).toHaveLength(2);
    const raw = JSON.stringify(feedback.body);
    expect(raw).not.toMatch(/CONFIDENTIAL-EDITOR-NOTE/);
    expect(raw).not.toContain(e1.email);
    expect(raw).not.toContain(e2.email);

    const mail = outbox
      .to(author.email)
      .find(
        (m) => m.subject.startsWith('Conference decision') && m.subject.includes(paper.paperCode),
      );
    expect(mail).toBeDefined();
    expect(mail!.text).not.toMatch(/CONFIDENTIAL-EDITOR-NOTE/);
    expect(mail!.text).not.toContain(e1.email);
    expect(mail!.text).not.toContain(e2.email);

    const notif = await prisma.notification.findFirstOrThrow({
      where: {
        userId: author.id,
        type: 'EDITORIAL_DECISION',
        message: { contains: paper.paperCode },
      },
    });
    expect(notif.message).not.toMatch(/CONFIDENTIAL-EDITOR-NOTE/);
    expect(notif.message).not.toContain(e1.email);
  });
});
