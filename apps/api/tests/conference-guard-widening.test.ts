import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaperStatus, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { PaperStatusService } from '../src/modules/papers/paper-status.service.js';
import { AppError } from '../src/middlewares/error.middleware.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

/**
 * C3a guard widening, proven at all three defence-in-depth layers (AGENTS.md §3.5, docs/
 * CONFERENCE_REVIEW_DESIGN.md §3, amendment b): UNDER_REVIEW/REVIEWS_COMPLETED/DECISION_PENDING are now
 * reachable for a conference paper; ACCEPTED/REJECTED (and every journal-only workflow) remain refused.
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

    it('still refuses ACCEPTED and REJECTED with CONFERENCE_PAPER_NOT_SUPPORTED_YET', async () => {
      await setStatus(PaperStatus.DECISION_PENDING);
      for (const target of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        const err = await prisma
          .$transaction((tx) =>
            PaperStatusService.transition(tx, paperId, target, { role: 'ADMIN' }),
          )
          .catch((e: unknown) => e);
        expect(err, `target ${target}`).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');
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

    it('still raises on a raw UPDATE into ACCEPTED or REJECTED', async () => {
      await setStatus(PaperStatus.DECISION_PENDING);
      for (const target of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        await expect(
          prisma.$executeRawUnsafe(
            `UPDATE "Paper" SET status = '${target}' WHERE id = $1`,
            paperId,
          ),
        ).rejects.toThrow(/cannot move past DECISION_PENDING/);
        expect(
          (await prisma.paper.findUniqueOrThrow({ where: { id: paperId } })).status,
          `target ${target}`,
        ).toBe(PaperStatus.DECISION_PENDING);
      }
    });
  });

  describe(
    '(a) layer 1 (assertJournalWorkflow) still refuses every journal-only route, ' +
      'unconditionally — even for a conference paper already (hypothetically) ACCEPTED/REJECTED',
    () => {
      for (const forcedStatus of [PaperStatus.ACCEPTED, PaperStatus.REJECTED]) {
        it(`direct-publish, decisions, production and issue assignment all refuse a ${forcedStatus} conference paper`, async () => {
          // Forced directly in the DB with the layer-3 trigger disabled: no legitimate path (not even raw
          // SQL, per the test above) reaches this status yet. Proves layer 1 does not rely on status at
          // all — it refuses every conference paper, whatever state it is in.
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

          const volume = await prisma.volume.create({
            data: {
              number: 9000 + Object.values(PaperStatus).indexOf(forcedStatus),
              year: 2099,
              title: 'Guard-widening test volume',
            },
          });
          const issue = await prisma.issue.create({ data: { volumeId: volume.id, number: 1 } });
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
});
