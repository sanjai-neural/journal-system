import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, PaperStatus, RoundStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  INVITATION_TOKEN_PATTERN,
  acceptAssignment,
  api,
  assignEvaluators,
  continueWithPanel,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  tokenFromEmail,
  type TestUser,
} from './helpers/factory.js';
import { reviewBody, DECISION_LETTER } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { TokenRepository } from '../src/modules/auth/token.repository.js';

describe('Reviewer assignment, invitations & conflict of interest (Phase 5)', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let e3: TestUser;
  let e4: TestUser;
  let sameDomain: TestUser;
  let coAuthorEvaluator: TestUser;
  let unavailable: TestUser;

  const newPaper = async (title = 'Fault Tolerant Consensus In Asynchronous Networks') => {
    const paper = await submitPaperViaApi(author, {
      title,
      coAuthors: [
        {
          firstName: 'Linus',
          lastName: 'Coauthor',
          email: 'linus@coauthor-lab.example.org',
          affiliation: 'Coauthor Lab',
        },
      ],
    });
    await screenPaper(admin, paper.id);
    return paper;
  };

  const assignmentsOf = (paperId: string) =>
    prisma.reviewAssignment.findMany({
      where: { reviewRound: { paperId } },
      orderBy: [{ slotNumber: 'asc' }, { invitedAt: 'asc' }],
    });

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@analytical-engine.example.edu',
      affiliation: 'Analytical Engine Institute',
    });
    e1 = await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 50,
      firstName: 'Alan',
      lastName: 'Turing',
      email: 'alan@reviewers-one.org',
      discipline: 'Computer Science',
      specializations: ['Cryptography', 'Algorithms'],
    });
    e2 = await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 50,
      firstName: 'Claude',
      lastName: 'Shannon',
      email: 'claude@reviewers-two.org',
      discipline: 'Information Theory',
    });
    e3 = await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 50,
      firstName: 'Edsger',
      lastName: 'Dijkstra',
      email: 'edsger@reviewers-three.org',
      discipline: 'Computer Science',
    });
    e4 = await createUser({
      role: UserRole.EVALUATOR,
      maxActiveReviews: 50,
      firstName: 'Barbara',
      lastName: 'Liskov',
      email: 'barbara@reviewers-four.org',
      discipline: 'Computer Science',
    });
    sameDomain = await createUser({
      role: UserRole.EVALUATOR,
      email: 'colleague@analytical-engine.example.edu',
      affiliation: 'Test University',
    });
    coAuthorEvaluator = await createUser({
      role: UserRole.EVALUATOR,
      email: 'linus@coauthor-lab.example.org',
    });
    unavailable = await createUser({ role: UserRole.EVALUATOR, available: false });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -----------------------------------------------------------------------------------------
  describe('evaluator directory & per-paper candidates', () => {
    it('lists evaluators with workload and supports discipline / keyword / availability filters', async () => {
      const all = await api().get('/api/v1/admin/evaluators').set('Authorization', admin.auth);
      expect(all.status).toBe(200);
      const turing = all.body.data.find((e: { userId: string }) => e.userId === e1.id);
      expect(turing).toMatchObject({
        name: 'Alan Turing',
        discipline: 'Computer Science',
        activeReviewCount: 0,
        maxActiveReviews: 50,
        isAvailable: true,
      });

      const info = await api()
        .get('/api/v1/admin/evaluators?discipline=information')
        .set('Authorization', admin.auth);
      expect(info.body.data.map((e: { userId: string }) => e.userId)).toEqual([e2.id]);

      const keyword = await api()
        .get('/api/v1/admin/evaluators?keyword=cryptography')
        .set('Authorization', admin.auth);
      expect(keyword.body.data.map((e: { userId: string }) => e.userId)).toEqual([e1.id]);

      const available = await api()
        .get('/api/v1/admin/evaluators?availableOnly=true')
        .set('Authorization', admin.auth);
      expect(available.body.data.some((e: { userId: string }) => e.userId === unavailable.id)).toBe(
        false,
      );
    });

    it('is restricted to administrators', async () => {
      expect(
        (await api().get('/api/v1/admin/evaluators').set('Authorization', author.auth)).status,
      ).toBe(403);
      expect(
        (await api().get('/api/v1/admin/evaluators').set('Authorization', e1.auth)).status,
      ).toBe(403);
    });

    it('flags blocking conflicts (co-author, shared institution, same affiliation) and advisory warnings for a paper', async () => {
      const paper = await newPaper();
      const res = await api()
        .get(`/api/v1/admin/papers/${paper.id}/evaluator-candidates`)
        .set('Authorization', admin.auth);
      expect(res.status).toBe(200);
      const by = (id: string) => res.body.data.find((c: { userId: string }) => c.userId === id);

      expect(by(e1.id)).toMatchObject({ isEligible: true, conflicts: [] });
      expect(by(coAuthorEvaluator.id).conflicts).toContain('IS_AUTHOR');
      expect(by(coAuthorEvaluator.id).isEligible).toBe(false);
      expect(by(sameDomain.id).conflicts).toContain('SHARED_INSTITUTION_DOMAIN');
      // same affiliation is a blocking conflict now, but the only one an editor may override with a reason
      expect(by(sameDomain.id).conflicts).toContain('SAME_AFFILIATION');
      expect(by(sameDomain.id).canOverride).toBe(false); // it also shares the e-mail domain, which is absolute
      expect(by(e1.id).canOverride).toBe(false);
      expect(by(unavailable.id).warnings).toContain('UNAVAILABLE');
      // eligible evaluators are listed first
      expect(res.body.data[0].isEligible).toBe(true);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('initial slot allocation', () => {
    it('only assigns while the paper awaits reviewer assignment', async () => {
      const raw = await submitPaperViaApi(author); // still SUBMITTED
      const res = await assignEvaluators(admin, raw.id, [e1, e2]);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PAPER_STATUS_CONFLICT');
    });

    it('validates exactly two distinct evaluator ids', async () => {
      const paper = await newPaper();
      const one = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments`)
        .set('Authorization', admin.auth)
        .send({ evaluatorIds: [e1.id] });
      expect(one.status).toBe(400);
      const three = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments`)
        .set('Authorization', admin.auth)
        .send({ evaluatorIds: [e1.id, e2.id, e3.id] });
      expect(three.status).toBe(400);
      const same = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments`)
        .set('Authorization', admin.auth)
        .send({ evaluatorIds: [e1.id, e1.id] });
      expect(same.status).toBe(400);
      const notUuid = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments`)
        .set('Authorization', admin.auth)
        .send({ evaluatorIds: ['x', 'y'] });
      expect(notUuid.status).toBe(400);
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(0);
    });

    it('blocks conflicted, unavailable, non-evaluator and at-capacity candidates atomically', async () => {
      const paper = await newPaper();
      const coAuthor = await assignEvaluators(admin, paper.id, [e1, coAuthorEvaluator]);
      expect(coAuthor.status).toBe(409);
      expect(coAuthor.body.error.code).toBe('EVALUATOR_CONFLICT_OF_INTEREST');
      expect(coAuthor.body.error.message).toMatch(/author or co-author/);

      const domain = await assignEvaluators(admin, paper.id, [sameDomain, e1]);
      expect(domain.status).toBe(409);
      expect(domain.body.error.code).toBe('EVALUATOR_CONFLICT_OF_INTEREST');

      const away = await assignEvaluators(admin, paper.id, [e1, unavailable]);
      expect(away.status).toBe(409);
      expect(away.body.error.code).toBe('EVALUATOR_UNAVAILABLE');

      const notEvaluator = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments`)
        .set('Authorization', admin.auth)
        .send({ evaluatorIds: [e1.id, author.id] });
      expect(notEvaluator.status).toBe(404);
      expect(notEvaluator.body.error.code).toBe('EVALUATOR_NOT_FOUND');

      // Nothing was persisted by any failed attempt (single transaction)
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(0);
      expect(
        await prisma.reviewAssignment.count({ where: { reviewRound: { paperId: paper.id } } }),
      ).toBe(0);

      // Capacity: fill e4's quota with other papers' assignments, then try again
      const capacityUser = await createUser({
        role: UserRole.EVALUATOR,
        maxActiveReviews: 1,
        email: 'cap@reviewers-cap.org',
      });
      const other = await newPaper('An Entirely Different Manuscript To Occupy Capacity');
      const fill = await assignEvaluators(admin, other.id, [capacityUser, e3]);
      expect(fill.status).toBe(201);
      const full = await assignEvaluators(admin, paper.id, [capacityUser, e4]);
      expect(full.status).toBe(409);
      expect(full.body.error.code).toBe('EVALUATOR_AT_CAPACITY');
      const overridden = await assignEvaluators(admin, paper.id, [capacityUser, e4], {
        overrideCapacity: true,
      });
      expect(overridden.status).toBe(201);
      const audit = await prisma.auditLog.findFirst({
        where: {
          action: 'REVIEW_ROUND_CREATED',
          entityType: 'ReviewRound',
          details: { path: ['overrideCapacity'], equals: true },
        },
      });
      expect(audit).not.toBeNull();
    });

    it('creates a PENDING round bound to the latest version with two INVITED slots, hashed tokens and blinded notifications', async () => {
      const paper = await newPaper();
      outbox.clear();
      const res = await assignEvaluators(admin, paper.id, [e1, e2], { reviewDeadlineDays: 14 });
      expect(res.status).toBe(201);
      expect(res.body.data.reviewRoundNumber).toBe(1);
      expect(
        res.body.data.assignments.map(
          (a: { slotNumber: number; evaluatorId: string; status: string }) => [
            a.slotNumber,
            a.evaluatorId,
            a.status,
          ],
        ),
      ).toEqual([
        [1, e1.id, 'INVITED'],
        [2, e2.id, 'INVITED'],
      ]);

      const round = await prisma.reviewRound.findFirstOrThrow({
        where: { paperId: paper.id },
        include: { paperVersion: true },
      });
      expect(round.status).toBe(RoundStatus.PENDING);
      expect(round.paperVersion.versionNumber).toBe(1);
      const days = (round.targetDeadline.getTime() - Date.now()) / 864e5;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThan(14.1);

      // Tokens: single-use, purpose REVIEW_INVITATION, stored only as SHA-256 hashes
      const tokens = await prisma.invitationToken.findMany({
        where: { assignment: { reviewRound: { paperId: paper.id } } },
      });
      expect(tokens).toHaveLength(2);
      expect(
        tokens.every(
          (t) =>
            t.purpose === 'REVIEW_INVITATION' &&
            t.usedAt === null &&
            /^[a-f0-9]{64}$/.test(t.tokenHash),
        ),
      ).toBe(true);

      // E-mails: link contains the raw token which is NOT what is stored; never any author identity
      const mails = [...outbox.to(e1.email), ...outbox.to(e2.email)];
      expect(mails).toHaveLength(2);
      for (const mail of mails) {
        const raw = tokenFromEmail(mail, INVITATION_TOKEN_PATTERN);
        expect(tokens.some((t) => t.tokenHash === TokenRepository.hashToken(raw))).toBe(true);
        expect(tokens.some((t) => t.tokenHash === raw)).toBe(false);
        const text = `${mail.subject}\n${mail.text}\n${mail.html}`;
        for (const secret of [
          'Ada',
          'Lovelace',
          'ada@analytical',
          'Analytical Engine Institute',
          'Linus',
          'coauthor-lab',
        ]) {
          expect(text).not.toContain(secret);
        }
        expect(text).toContain('Fault Tolerant Consensus In Asynchronous Networks');
      }

      // In-app notification is blinded too
      const notice = await prisma.notification.findFirstOrThrow({
        where: { userId: e1.id, type: 'REVIEW_INVITATION' },
      });
      expect(notice.message).not.toMatch(/Ada|Lovelace/);
      expect(notice.actionUrl).toMatch(/^\/evaluator\/assignments\//);

      const audit = await prisma.auditLog.count({
        where: { action: 'REVIEW_ASSIGNMENT_CREATED', entityType: 'ReviewAssignment' },
      });
      expect(audit).toBeGreaterThanOrEqual(2);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
      );
    });

    it('refuses a second allocation while slots are active (use replacement instead)', async () => {
      const paper = await newPaper();
      expect((await assignEvaluators(admin, paper.id, [e1, e2])).status).toBe(201);
      const again = await assignEvaluators(admin, paper.id, [e3, e4]);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('SLOT_OCCUPIED');
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('invitation response — token flow (public, blinded)', () => {
    let paper: { id: string; paperCode: string };
    let tokens: Record<string, string>;
    let assignmentIds: string[];

    beforeAll(async () => {
      paper = await newPaper('Public Token Flow Manuscript On Byzantine Agreement');
      outbox.clear();
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      assignmentIds = res.body.data.assignments.map(
        (a: { assignmentId: string }) => a.assignmentId,
      );
      tokens = {
        e1: tokenFromEmail(outbox.to(e1.email)[0], INVITATION_TOKEN_PATTERN),
        e2: tokenFromEmail(outbox.to(e2.email)[0], INVITATION_TOKEN_PATTERN),
      };
    });

    it('shows only blinded manuscript information to a valid token holder', async () => {
      const res = await api().get(`/api/v1/evaluator/invitations/${tokens.e1}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        assignmentId: assignmentIds[0],
        paperTitle: 'Public Token Flow Manuscript On Byzantine Agreement',
        assignmentStatus: 'INVITED',
        canRespond: true,
      });
      expect(Object.keys(res.body.data).sort()).toEqual(
        [
          'abstract',
          'assignmentId',
          'assignmentStatus',
          'canRespond',
          'invitationExpiresAt',
          'keywords',
          'paperTitle',
          'reviewDeadline',
          'subjectCategory',
        ].sort(),
      );
      expect(JSON.stringify(res.body)).not.toMatch(/Ada|Lovelace|authors|affiliation/);
    });

    it('rejects malformed, unknown and cross-purpose tokens', async () => {
      expect((await api().get('/api/v1/evaluator/invitations/short')).status).toBe(400);
      const unknown = await api().get(`/api/v1/evaluator/invitations/${'a'.repeat(64)}`);
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe('INVITATION_INVALID');

      // an evaluator account-registration token must never work as a review invitation
      const { rawToken, tokenHash } = TokenRepository.generateSecureToken();
      await prisma.invitationToken.create({
        data: {
          email: 'x@y.org',
          tokenHash,
          purpose: 'EVALUATOR_REGISTRATION',
          expiresAt: new Date(Date.now() + 1e6),
        },
      });
      expect((await api().get(`/api/v1/evaluator/invitations/${rawToken}`)).status).toBe(404);
    });

    it('requires a reason to decline', async () => {
      const res = await api()
        .post(`/api/v1/evaluator/invitations/${tokens.e2}/respond`)
        .send({ action: 'DECLINE' });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].field).toBe('declineReason');
    });

    it('accepting both slots starts the round and moves the paper to UNDER_REVIEW', async () => {
      const first = await api()
        .post(`/api/v1/evaluator/invitations/${tokens.e1}/respond`)
        .send({ action: 'ACCEPT' });
      expect(first.status).toBe(200);
      expect(first.body.data).toMatchObject({ assignmentStatus: 'ACCEPTED', roundStarted: false });
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.AWAITING_REVIEWER_ASSIGNMENT,
      );

      const second = await api()
        .post(`/api/v1/evaluator/invitations/${tokens.e2}/respond`)
        .send({ action: 'ACCEPT' });
      expect(second.body.data).toMatchObject({ assignmentStatus: 'ACCEPTED', roundStarted: true });

      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.IN_PROGRESS);
      expect(round.startedAt).not.toBeNull();
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
      expect(
        await prisma.auditLog.count({
          where: { action: 'REVIEW_ROUND_STARTED', entityId: round.id },
        }),
      ).toBe(1);
    });

    it('tokens are single-use: a used token can no longer respond', async () => {
      const replay = await api()
        .post(`/api/v1/evaluator/invitations/${tokens.e1}/respond`)
        .send({ action: 'DECLINE', declineReason: 'Changed my mind later on' });
      expect(replay.status).toBe(404);
      const preview = await api().get(`/api/v1/evaluator/invitations/${tokens.e1}`);
      expect(preview.body.data.canRespond).toBe(false);
      expect(preview.body.data.assignmentStatus).toBe('ACCEPTED');
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('decline, replacement and slot history', () => {
    it('preserves the declined record, allows exactly one replacement and protects occupied slots', async () => {
      const paper = await newPaper('Slot Replacement Scenario For Distributed Ledgers');
      outbox.clear();
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [slot1, slot2] = res.body.data.assignments;
      const t2 = tokenFromEmail(outbox.to(e2.email)[0], INVITATION_TOKEN_PATTERN);

      await acceptAssignment(e1, slot1.assignmentId);
      const decline = await api()
        .post(`/api/v1/evaluator/invitations/${t2}/respond`)
        .send({ action: 'DECLINE', declineReason: 'Scheduling conflict with a conference.' });
      expect(decline.status).toBe(200);
      expect(decline.body.data.assignmentStatus).toBe('DECLINED');
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, title: 'Evaluator declined review' },
        }),
      ).toBeGreaterThanOrEqual(1);

      // The paper stays in AWAITING_REVIEWER_ASSIGNMENT; detail exposes the vacated slot
      const detail = await api()
        .get(`/api/v1/admin/papers/${paper.id}`)
        .set('Authorization', admin.auth);
      expect(detail.body.data.availableActions).toEqual(['REPLACE_EVALUATOR', 'END_REVIEW']);

      // Slot 1 is occupied → cannot be replaced
      const occupied = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/1/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e3.id });
      expect(occupied.status).toBe(409);
      expect(occupied.body.error.code).toBe('SLOT_OCCUPIED');

      // The decliner cannot be re-invited in the same round (unique per round)
      const repeat = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/2/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e2.id });
      expect(repeat.status).toBe(409);
      expect(repeat.body.error.code).toBe('DUPLICATE_EVALUATOR');

      const replaced = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/2/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e3.id, reviewDeadlineDays: 10 });
      expect(replaced.status).toBe(201);
      expect(replaced.body.data).toMatchObject({
        slotNumber: 2,
        evaluatorId: e3.id,
        status: 'INVITED',
      });

      const all = await assignmentsOf(paper.id);
      expect(all.map((a) => [a.slotNumber, a.status])).toEqual([
        [1, AssignmentStatus.ACCEPTED],
        [2, AssignmentStatus.DECLINED],
        [2, AssignmentStatus.INVITED],
      ]);
      expect(all[1].declineReason).toBe('Scheduling conflict with a conference.');

      // Replacement accepts → round starts
      await acceptAssignment(e3, replaced.body.data.assignmentId);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
    });

    it('rejects replacement when no round exists or the status forbids it', async () => {
      const paper = await newPaper();
      const res = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/1/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e1.id });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('REVIEW_ROUND_NOT_FOUND');
      const badSlot = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/3/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e1.id });
      expect(badSlot.status).toBe(400);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('authenticated response, ownership and expiry', () => {
    it('only the assigned evaluator may respond; invalid actions and late responses are refused', async () => {
      const paper = await newPaper('Ownership And Expiry Scenario On Graph Algorithms');
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [slot1, slot2] = res.body.data.assignments;

      const wrong = await api()
        .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/respond`)
        .set('Authorization', e2.auth)
        .send({ action: 'ACCEPT' });
      expect(wrong.status).toBe(403);
      expect(wrong.body.error.code).toBe('ASSIGNMENT_ACCESS_DENIED');
      expect(
        (
          await api()
            .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/respond`)
            .set('Authorization', author.auth)
            .send({ action: 'ACCEPT' })
        ).status,
      ).toBe(403);
      expect(
        (
          await api()
            .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/respond`)
            .send({ action: 'ACCEPT' })
        ).status,
      ).toBe(401);
      expect(
        (
          await api()
            .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/respond`)
            .set('Authorization', e1.auth)
            .send({ action: 'MAYBE' })
        ).status,
      ).toBe(400);

      // Expire slot 2's invitation window → authenticated acceptance is refused
      await prisma.invitationToken.updateMany({
        where: { assignmentId: slot2.assignmentId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const late = await acceptAssignment(e2, slot2.assignmentId);
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('INVITATION_INVALID');

      // Admin re-sends → fresh token revives the invitation for the token flow
      const resend = await api()
        .post(`/api/v1/admin/assignments/${slot2.assignmentId}/resend-invitation`)
        .set('Authorization', admin.auth);
      expect(resend.status).toBe(200);
      expect((await acceptAssignment(e2, slot2.assignmentId)).status).toBe(200);
    });

    it('answers concurrent acceptances of both slots exactly once (round started once)', async () => {
      const paper = await newPaper('Concurrent Acceptance Scenario For Lock Free Queues');
      const res = await assignEvaluators(admin, paper.id, [e3, e4]);
      const [slot1, slot2] = res.body.data.assignments;
      const [a, b] = await Promise.all([
        acceptAssignment(e3, slot1.assignmentId),
        acceptAssignment(e4, slot2.assignmentId),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);

      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(round.status).toBe(RoundStatus.IN_PROGRESS);
      expect(
        await prisma.auditLog.count({
          where: { action: 'REVIEW_ROUND_STARTED', entityId: round.id },
        }),
      ).toBe(1);
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('conflict-of-interest declaration', () => {
    it('declines the assignment, records the conflict, notifies editors and blocks re-assignment', async () => {
      const paper = await newPaper('Conflict Declaration Scenario On Zero Knowledge Proofs');
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [slot1] = res.body.data.assignments;
      await acceptAssignment(e1, slot1.assignmentId);

      const short = await api()
        .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/conflict`)
        .set('Authorization', e1.auth)
        .send({ reason: 'too short' });
      expect(short.status).toBe(400);
      const stranger = await api()
        .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/conflict`)
        .set('Authorization', e2.auth)
        .send({ reason: 'I am not the assigned evaluator at all' });
      expect(stranger.status).toBe(403);

      const declared = await api()
        .post(`/api/v1/evaluator/assignments/${slot1.assignmentId}/conflict`)
        .set('Authorization', e1.auth)
        .send({ reason: 'Previous co-authorship with a listed author.' });
      expect(declared.status).toBe(200);
      expect(declared.body.data.assignmentStatus).toBe('DECLINED');

      const coi = await prisma.conflictOfInterest.findFirstOrThrow({
        where: { evaluatorId: e1.id, paperId: paper.id },
      });
      expect(coi.reason).toBe('Previous co-authorship with a listed author.');
      const assignment = await prisma.reviewAssignment.findUniqueOrThrow({
        where: { id: slot1.assignmentId },
      });
      expect(assignment.status).toBe(AssignmentStatus.DECLINED);
      expect(assignment.declineReason).toMatch(/^Conflict of interest:/);
      expect(
        await prisma.auditLog.count({
          where: { action: 'REVIEW_CONFLICT_DECLARED', entityId: slot1.assignmentId },
        }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: admin.id, title: 'Conflict of interest declared' },
        }),
      ).toBeGreaterThanOrEqual(1);

      // Declared conflict now shows up in candidates and blocks any future assignment on this paper
      const candidates = await api()
        .get(`/api/v1/admin/papers/${paper.id}/evaluator-candidates`)
        .set('Authorization', admin.auth);
      const flagged = candidates.body.data.find((c: { userId: string }) => c.userId === e1.id);
      expect(flagged.conflicts).toEqual(expect.arrayContaining(['DECLARED_CONFLICT']));
      const blocked = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/1/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e1.id });
      expect(blocked.status).toBe(409);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('cancellation and reminders', () => {
    it('cancels an assignment, invalidates its token, notifies the evaluator and frees the slot', async () => {
      const paper = await newPaper('Cancellation Scenario For Streaming Analytics Engines');
      outbox.clear();
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [slot1, slot2] = res.body.data.assignments;
      const token = tokenFromEmail(outbox.to(e1.email)[0], INVITATION_TOKEN_PATTERN);

      const noReason = await api()
        .post(`/api/v1/admin/assignments/${slot1.assignmentId}/cancel`)
        .set('Authorization', admin.auth)
        .send({});
      expect(noReason.status).toBe(400);

      outbox.clear();
      const cancel = await api()
        .post(`/api/v1/admin/assignments/${slot1.assignmentId}/cancel`)
        .set('Authorization', admin.auth)
        .send({ reason: 'Reviewer is no longer suitable.' });
      expect(cancel.status).toBe(200);
      expect(cancel.body.data.assignmentStatus).toBe('CANCELLED');
      expect(outbox.to(e1.email).some((m) => m.subject.includes('withdrawn'))).toBe(true);

      // token is dead
      expect(
        (
          await api()
            .post(`/api/v1/evaluator/invitations/${token}/respond`)
            .send({ action: 'ACCEPT' })
        ).status,
      ).toBe(404);
      // cannot cancel twice
      const twice = await api()
        .post(`/api/v1/admin/assignments/${slot1.assignmentId}/cancel`)
        .set('Authorization', admin.auth)
        .send({ reason: 'Trying again for no good reason' });
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('ASSIGNMENT_STATUS_CONFLICT');

      // slot 1 is now replaceable; slot 2 is not
      const replace = await api()
        .post(`/api/v1/admin/papers/${paper.id}/assignments/slots/1/replace`)
        .set('Authorization', admin.auth)
        .send({ evaluatorId: e3.id });
      expect(replace.status).toBe(201);
      void slot2;
    });

    it('sends reminders for open assignments only', async () => {
      const paper = await newPaper('Reminder Scenario For Differential Privacy Mechanisms');
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [slot1] = res.body.data.assignments;
      outbox.clear();
      const remind = await api()
        .post(`/api/v1/admin/assignments/${slot1.assignmentId}/remind`)
        .set('Authorization', admin.auth);
      expect(remind.status).toBe(200);
      expect(remind.body.data.kind).toBe('INVITATION');
      expect(outbox.to(e1.email)[0].subject).toMatch(/Reminder/);
      expect(
        await prisma.notification.count({ where: { userId: e1.id, type: 'ASSIGNMENT_REMINDER' } }),
      ).toBe(1);

      await prisma.reviewAssignment.update({
        where: { id: slot1.assignmentId },
        data: { status: AssignmentStatus.DECLINED },
      });
      const denied = await api()
        .post(`/api/v1/admin/assignments/${slot1.assignmentId}/remind`)
        .set('Authorization', admin.auth);
      expect(denied.status).toBe(409);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('database-level guarantees behind the service layer', () => {
    it('prevents two active assignments in the same slot and rounds starting without both slots', async () => {
      const paper = await newPaper('Database Guarantee Scenario On Bloom Filter Variants');
      const res = await assignEvaluators(admin, paper.id, [e1, e2]);
      const round = await prisma.reviewRound.findFirstOrThrow({ where: { paperId: paper.id } });
      expect(res.status).toBe(201);

      await expect(
        prisma.reviewAssignment.create({
          data: {
            reviewRoundId: round.id,
            evaluatorId: e3.id,
            slotNumber: 1,
            status: 'INVITED',
            deadlineAt: new Date(Date.now() + 1e8),
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.reviewRound.update({ where: { id: round.id }, data: { status: 'IN_PROGRESS' } }),
      ).rejects.toThrow(/cannot transition to IN_PROGRESS/);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('evaluator continuity: free assignment refused once a panel exists (mutation b)', () => {
    it('refuses a free assignEvaluators on a revision once round 1 has bootstrapped a panel, and continueWithPanel succeeds instead', async () => {
      const paper = await newPaper('Continuity Refusal Scenario On Replicated State Machines');
      const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
      const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
      await acceptAssignment(e1, s1.assignmentId);
      await acceptAssignment(e2, s2.assignmentId);
      await api()
        .post(`/api/v1/evaluator/assignments/${s1.assignmentId}/review`)
        .set('Authorization', e1.auth)
        .send(reviewBody('ACCEPT', 'FREE1'));
      await api()
        .post(`/api/v1/evaluator/assignments/${s2.assignmentId}/review`)
        .set('Authorization', e2.auth)
        .send(reviewBody('MINOR_REVISION', 'FREE2'));
      await api()
        .post(`/api/v1/admin/papers/${paper.id}/decisions`)
        .set('Authorization', admin.auth)
        .send({ decisionType: 'MINOR_REVISION', decisionLetter: DECISION_LETTER });

      const unique = Math.random().toString(36).slice(2);
      await api()
        .post(`/api/v1/papers/${paper.id}/revisions`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf(`free-original-${unique}`), 'revised.pdf')
        .attach(
          'blindedManuscript',
          await samplePdf(`free-blinded-${unique}`),
          'revised-blinded.pdf',
        )
        .attach('rebuttalLetter', await samplePdf(`free-response-${unique}`), 'response.pdf')
        .field('changeSummary', 'Addressed every reviewer comment in the resubmission.')
        .field('blindedConfirmed', 'true');

      const free = await assignEvaluators(admin, paper.id, [e3, e4]);
      expect(free.status).toBe(409);
      expect(free.body.error.code).toBe('CONTINUITY_PANEL_EXISTS');
      expect(await prisma.reviewRound.count({ where: { paperId: paper.id } })).toBe(1);

      const cont = await continueWithPanel(admin, paper.id);
      expect(cont.status).toBe(201);
      const r2 = cont.body.data.assignments as Array<{ evaluatorId: string }>;
      expect(r2.map((a) => a.evaluatorId).sort()).toEqual([e1.id, e2.id].sort());
    });
  });
});
