import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { PaperStatusService } from '../src/modules/papers/paper-status.service.js';
import { AppError } from '../src/middlewares/error.middleware.js';
import {
  createConferenceDraft,
  createPublishedConference,
  reviewedConferencePaper,
} from './helpers/conference-factory.js';

/**
 * Guard widening, proven at all three defence-in-depth layers (AGENTS.md §3.5, docs/
 * CONFERENCE_REVIEW_DESIGN.md §3/§8): C3a reached UNDER_REVIEW/REVIEWS_COMPLETED/DECISION_PENDING; C3b
 * (amendment d) adds ACCEPTED/REJECTED, but ONLY the database trigger (layer 3) gates them — on a matching,
 * RELEASED `ConferenceDecision`. Layer 2 (`CONFERENCE_ALLOWED_STATUSES`) now simply allows both statuses
 * structurally (recordDecision never calls `transition` at all, so nothing in this phase actually reaches
 * layer 2 with either target); layer 1 (`assertJournalWorkflow`) stays an unconditional refusal of every
 * journal-only route for any conference paper, whatever its status.
 */
describe('Conference guard widening — three layers', () => {
  let admin: TestUser;
  let author: TestUser;
  let paperId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, track } = await createPublishedConference(admin);
    const draft = await createConferenceDraft(author, conference.slug, track.id);
    paperId = draft.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const setStatus = (status: PaperStatus) =>
    prisma.paper.update({ where: { id: paperId }, data: { status } });

  describe('(b) PaperStatusService.transition — the layer-2 allow-list', () => {
    it('allows UNDER_REVIEW, REVIEWS_COMPLETED and DECISION_PENDING', async () => {
      await setStatus(PaperStatus.AWAITING_REVIEWER_ASSIGNMENT);
      await prisma.$transaction((tx) =>
        PaperStatusService.transition(tx, paperId, PaperStatus.UNDER_REVIEW, { role: 'SYSTEM' }),
      );
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
        PaperStatus.UNDER_REVIEW,
      );

      await prisma.$transaction((tx) =>
        PaperStatusService.transition(tx, paperId, PaperStatus.REVIEWS_COMPLETED, {
          role: 'SYSTEM',
        }),
      );
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
        PaperStatus.REVIEWS_COMPLETED,
      );

      await prisma.$transaction((tx) =>
        PaperStatusService.transition(tx, paperId, PaperStatus.DECISION_PENDING, {
          role: 'SYSTEM',
        }),
      );
      expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
        PaperStatus.DECISION_PENDING,
      );
    });

    it('no longer refuses ACCEPTED/REJECTED itself (amendment d moves that check to the DB trigger) — but attempting it with no released decision still fails overall', async () => {
      await setStatus(PaperStatus.DECISION_PENDING);
      for (const target of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        const err = await prisma
          .$transaction((tx) =>
            PaperStatusService.transition(tx, paperId, target, { role: 'ADMIN' }),
          )
          .catch((e: unknown) => e);
        // Not an AppError from this layer — it is the DB trigger's raw exception, surfacing through Prisma.
        expect(err, `target ${target}`).not.toBeInstanceOf(AppError);
        expect(err, `target ${target}`).toBeTruthy();
        expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
          PaperStatus.DECISION_PENDING,
        );
      }
    });
  });

  describe('(c) the database trigger — raw SQL, bypassing the application entirely', () => {
    it('allows a raw UPDATE into UNDER_REVIEW, REVIEWS_COMPLETED and DECISION_PENDING', async () => {
      await setStatus(PaperStatus.AWAITING_REVIEWER_ASSIGNMENT);
      for (const target of [
        PaperStatus.UNDER_REVIEW,
        PaperStatus.REVIEWS_COMPLETED,
        PaperStatus.DECISION_PENDING,
      ]) {
        await prisma.$executeRawUnsafe(
          `UPDATE "Paper" SET status = '${target}' WHERE id = $1`,
          paperId,
        );
        expect((await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status).toBe(
          target,
        );
      }
    });

    it('still raises on a raw UPDATE into ACCEPTED or REJECTED with no decision at all', async () => {
      await setStatus(PaperStatus.DECISION_PENDING);
      for (const target of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        await expect(
          prisma.$executeRawUnsafe(
            `UPDATE "Paper" SET status = '${target}' WHERE id = $1`,
            paperId,
          ),
        ).rejects.toThrow(/matching, released ConferenceDecision/);
        expect(
          (await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status,
          `target ${target}`,
        ).toBe(PaperStatus.DECISION_PENDING);
      }
    });

    describe('amendment d — the released-decision condition itself (a separate, real conference paper with a round)', () => {
      let decisionPaperId: string;
      let decisionConferenceId: string;
      let roundId: string;
      // A separate paper for the "allowed" probe (C3c): once a decision is released, the new immutability
      // trigger (trg_guard_conference_decision_immutable) correctly refuses to un-current it again, so the
      // "allowed" case — which must leave its decision released — cannot share a paper with the two
      // "refused" probes above, which reuse one paper by archiving each prior attempt in turn.
      let allowedPaperId: string;
      let allowedConferenceId: string;
      let allowedRoundId: string;

      beforeAll(async () => {
        const e1 = await createUser({ role: UserRole.EVALUATOR });
        const e2 = await createUser({ role: UserRole.EVALUATOR });
        const fixture = await reviewedConferencePaper(admin, author, e1, e2);
        decisionPaperId = fixture.paper.id;
        decisionConferenceId = fixture.conference.id;
        roundId = (
          await prisma.reviewRound.findFirstOrThrow({ where: { paperId: decisionPaperId } })
        ).id;

        const e3 = await createUser({ role: UserRole.EVALUATOR });
        const e4 = await createUser({ role: UserRole.EVALUATOR });
        const allowedFixture = await reviewedConferencePaper(admin, author, e3, e4);
        allowedPaperId = allowedFixture.paper.id;
        allowedConferenceId = allowedFixture.conference.id;
        allowedRoundId = (
          await prisma.reviewRound.findFirstOrThrow({ where: { paperId: allowedPaperId } })
        ).id;
      });

      const rawAccept = () =>
        prisma.$executeRawUnsafe(
          `UPDATE "Paper" SET status = 'ACCEPTED' WHERE id = $1`,
          decisionPaperId,
        );
      // The trigger's EXISTS check requires isCurrent — archive any previous probe row first (the partial
      // unique index allows only one isCurrent=true row per paper at a time).
      const makeDecision = async (data: {
        outcome: 'ACCEPT' | 'REJECT';
        releasedAt: Date | null;
      }) => {
        await prisma.conferenceDecision.updateMany({
          where: { paperId: decisionPaperId, isCurrent: true },
          data: { isCurrent: false },
        });
        return prisma.conferenceDecision.create({
          data: {
            paperId: decisionPaperId,
            conferenceId: decisionConferenceId,
            reviewRoundId: roundId,
            decidedById: admin.id,
            outcome: data.outcome,
            decisionLetter: 'x'.repeat(25),
            isCurrent: true,
            releasedAt: data.releasedAt,
          },
        });
      };

      it('refused: no decision at all (already proven above); refused: an unreleased matching decision', async () => {
        await makeDecision({ outcome: 'ACCEPT', releasedAt: null });
        await expect(rawAccept()).rejects.toThrow(/matching, released ConferenceDecision/);
        expect(
          (await prisma.paper.findUniqueOrThrow({ where: { id: decisionPaperId } })).status,
        ).toBe(PaperStatus.DECISION_PENDING);
      });

      it('refused: a released but mismatched-outcome decision (REJECT on record, trying to enter ACCEPTED)', async () => {
        await makeDecision({ outcome: 'REJECT', releasedAt: new Date() });
        await expect(rawAccept()).rejects.toThrow(/matching, released ConferenceDecision/);
        expect(
          (await prisma.paper.findUniqueOrThrow({ where: { id: decisionPaperId } })).status,
        ).toBe(PaperStatus.DECISION_PENDING);
      });

      it('allowed: a released, matching decision exists', async () => {
        await prisma.conferenceDecision.create({
          data: {
            paperId: allowedPaperId,
            conferenceId: allowedConferenceId,
            reviewRoundId: allowedRoundId,
            decidedById: admin.id,
            outcome: 'ACCEPT',
            decisionLetter: 'x'.repeat(25),
            isCurrent: true,
            releasedAt: new Date(),
          },
        });
        await prisma.$executeRawUnsafe(
          `UPDATE "Paper" SET status = 'ACCEPTED' WHERE id = $1`,
          allowedPaperId,
        );
        expect(
          (await prisma.paper.findUniqueOrThrow({ where: { id: allowedPaperId } })).status,
        ).toBe(PaperStatus.ACCEPTED);
      });
    });
  });

  describe(
    '(a) layer 1 (assertJournalWorkflow) still refuses every journal-only route, ' +
      'unconditionally — even for a conference paper already (hypothetically) ACCEPTED/REJECTED',
    () => {
      for (const forcedStatus of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        it(`direct-publish, decisions, production and issue assignment all refuse a ${forcedStatus} conference paper`, async () => {
          // Forced directly in the DB with the layer-3 trigger disabled, since even with a released
          // decision the status reached here is the OTHER one (mismatched on purpose) for the REJECTED
          // case, and this test only needs SOME status beyond DECISION_PENDING to exist, not a legitimate
          // one. Proves layer 1 does not rely on status at all — it refuses every conference paper,
          // whatever state it is in.
          await setStatus(PaperStatus.DECISION_PENDING);
          await prisma.$executeRawUnsafe(
            'ALTER TABLE "Paper" DISABLE TRIGGER trg_guard_conference_paper_status',
          );
          try {
            await prisma.$executeRawUnsafe(
              `UPDATE "Paper" SET status = '${forcedStatus}' WHERE id = $1`,
              paperId,
            );
          } finally {
            await prisma.$executeRawUnsafe(
              'ALTER TABLE "Paper" ENABLE TRIGGER trg_guard_conference_paper_status',
            );
          }

          const directPublish = await api()
            .post(`/api/v1/admin/papers/${paperId}/direct-publish`)
            .set('Authorization', admin.auth)
            .send({ reason: 'x'.repeat(30), expectedUpdatedAt: new Date().toISOString() });
          expect(directPublish.status).toBe(409);
          expect(directPublish.body.error.code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');

          const decision = await api()
            .post(`/api/v1/admin/papers/${paperId}/decisions`)
            .set('Authorization', admin.auth)
            .send({ decisionType: 'ACCEPT', decisionLetter: 'x'.repeat(25) });
          expect(decision.status).toBe(409);
          expect(decision.body.error.code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');

          const production = await api()
            .post('/api/v1/admin/publications')
            .set('Authorization', admin.auth)
            .send({ paperId });
          expect(production.status).toBe(409);
          expect(production.body.error.code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');

          const defaultJournal = await prisma.journal.findUniqueOrThrow({
            where: { slug: 'journal' },
          });
          const volume = await prisma.volume.create({
            data: {
              journalId: defaultJournal.id,
              number: 9000 + Object.values(PaperStatus).indexOf(forcedStatus),
              year: 2099,
              title: 'Guard-widening test volume',
            },
          });
          const issue = await prisma.issue.create({
            data: { volumeId: volume.id, journalId: defaultJournal.id, number: 1 },
          });
          const addToIssue = await api()
            .post(`/api/v1/admin/archive/issues/${issue.id}/articles`)
            .set('Authorization', admin.auth)
            .send({ paperId, expectedVersion: issue.version });
          expect(addToIssue.status).toBe(409);
          expect(addToIssue.body.error.code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');
        });
      }
    },
  );

  describe('meta: the trigger itself is enabled and valid after every test above', () => {
    it('trg_guard_conference_paper_status is ENABLED (O) and still refuses an unreleased decision', async () => {
      const [row] = await prisma.$queryRaw<Array<{ tgenabled: string }>>`
        SELECT tgenabled FROM pg_trigger WHERE tgname = 'trg_guard_conference_paper_status'
      `;
      expect(row?.tgenabled).toBe('O'); // 'O' = origin, i.e. enabled (not 'D' = disabled)

      await setStatus(PaperStatus.DECISION_PENDING);
      await expect(
        prisma.$executeRawUnsafe(`UPDATE "Paper" SET status = 'ACCEPTED' WHERE id = $1`, paperId),
      ).rejects.toThrow(/matching, released ConferenceDecision/);
    });
  });
});
