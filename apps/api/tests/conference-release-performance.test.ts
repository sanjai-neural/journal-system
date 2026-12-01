import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaperStatus, RoundStatus, SubmissionTarget, UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { createUser, type TestUser } from './helpers/factory.js';
import {
  closeSubmissions,
  createPublishedConference,
  startReview,
} from './helpers/conference-factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import { ConferenceReleaseService } from '../src/modules/conferences/conference-release.service.js';
import * as outboxModule from '../src/modules/conferences/conference-release-email.service.js';

/**
 * C3c close-out item 4: measures the release transaction and the e-mail processing it triggers
 * SEPARATELY, at a realistic batch size (200 decided papers), so the "move it out of the request" decision
 * is made from a real number, not a guess. Seeds directly via Prisma (bypassing the full submission/review
 * HTTP pipeline, which is what items 1-3 already exercise) because this test measures `release()` itself,
 * not how a paper gets to DECISION_PENDING.
 */
describe('Batch release performance at 200 decided conference papers', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** Seeds one conference with `count` papers, each DECISION_PENDING with a current, unreleased
   * ConferenceDecision and one corresponding author — exactly what `release()` reads, nothing more. */
  async function seedDecidedConference(count: number) {
    const { conference, track } = await createPublishedConference(admin);
    for (let i = 0; i < count; i += 1) {
      const author = await createUser({ role: UserRole.AUTHOR });
      const paper = await prisma.paper.create({
        data: {
          paperCode: `PERF-${conference.acronym}-${String(i).padStart(4, '0')}`,
          submittingUserId: author.id,
          title: `Performance Seed Paper ${i}`,
          abstract: 'Seeded directly for a release-performance measurement.',
          keywords: ['performance'],
          status: PaperStatus.DECISION_PENDING,
          submissionTarget: SubmissionTarget.CONFERENCE,
          conferenceId: conference.id,
          trackId: track.id,
          conferenceSequence: i + 1,
          versions: {
            create: {
              versionNumber: 1,
              manuscriptFileKey: `perf/${i}/manuscript.pdf`,
              blindedFileKey: `perf/${i}/blinded.pdf`,
              fileSizeBytes: 1024,
              fileChecksum: 'x'.repeat(64),
            },
          },
          authors: {
            create: {
              authorOrder: 1,
              firstName: 'Perf',
              lastName: `Author${i}`,
              email: author.email,
              affiliation: 'Performance University',
              country: 'Testland',
              isCorresponding: true,
            },
          },
        },
        include: { versions: true },
      });
      const round = await prisma.reviewRound.create({
        data: {
          paperId: paper.id,
          paperVersionId: paper.versions[0].id,
          roundNumber: 1,
          status: RoundStatus.COMPLETED,
          targetDeadline: new Date(Date.now() + 86400000),
          completedAt: new Date(),
        },
      });
      await prisma.conferenceDecision.create({
        data: {
          paperId: paper.id,
          conferenceId: conference.id,
          reviewRoundId: round.id,
          decidedById: admin.id,
          outcome: i % 2 === 0 ? 'ACCEPT' : 'REJECT',
          decisionLetter: 'x'.repeat(25),
          isCurrent: true,
        },
      });
    }
    await closeSubmissions(admin, conference.id, conference.version);
    const started = await startReview(admin, conference.id, conference.version + 1);
    return { id: conference.id, version: started.version };
  }

  it('reports the release transaction time and the e-mail processing time separately', async () => {
    const conference = await seedDecidedConference(200);
    await stepUpAdmin(admin);

    // Isolate the transaction's own time: stub the e-mail dispatch release() calls after commit.
    const emailSpy = vi
      .spyOn(outboxModule, 'sendPendingConferenceDecisionEmails')
      .mockResolvedValue({ sent: 0, failed: 0 });
    const txStart = performance.now();
    const result = await ConferenceReleaseService.release(conference.id, conference.version, admin);
    const transactionMs = performance.now() - txStart;
    emailSpy.mockRestore();

    expect(result.released).toBe(200);

    // The transaction left 200 PENDING outbox rows (the stub never sent them) — now time sending for real.
    const emailStart = performance.now();
    const emailResult = await outboxModule.sendPendingConferenceDecisionEmails(conference.id);
    const emailMs = performance.now() - emailStart;

    expect(emailResult.sent).toBe(200);

    // eslint-disable-next-line no-console
    console.log(
      `[C3c perf] 200 papers — release transaction: ${transactionMs.toFixed(0)}ms, ` +
        `e-mail processing: ${emailMs.toFixed(0)}ms`,
    );

    // Documents the actual measured numbers as a regression guard, not a guess: if either path grows past
    // this, the "still under the ~10s request-path budget" conclusion below needs re-checking.
    expect(transactionMs).toBeLessThan(10_000);
    expect(emailMs).toBeLessThan(10_000);
  });
});
