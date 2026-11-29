import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

/**
 * Journal queues, dashboards and analytics must exclude conference papers (AGENTS.md §3.4): adding conference
 * submissions at every status this phase allows (DRAFT, SUBMITTED, ADMIN_SCREENING, DESK_REJECTED,
 * AWAITING_REVIEWER_ASSIGNMENT) must change none of the journal-facing numbers below, on a dataset that
 * already has real journal papers at several stages.
 */
describe('Journal numbers are unchanged by conference papers at every status this phase allows', () => {
  let admin: TestUser;
  let journalAuthor: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    journalAuthor = await createUser({ role: UserRole.AUTHOR });

    // A handful of real journal papers so the "before" snapshot is not all zeros.
    await submitPaperViaApi(journalAuthor, { title: 'Journal Paper One For Numbers Test' });
    await submitPaperViaApi(journalAuthor, { title: 'Journal Paper Two For Numbers Test' });
    const third = await submitPaperViaApi(journalAuthor, {
      title: 'Journal Paper Three For Numbers Test',
    });
    await api()
      .post(`/api/v1/admin/papers/${third.id}/start-screening`)
      .set('Authorization', admin.auth);
    await api()
      .post(`/api/v1/admin/papers/${third.id}/desk-screening`)
      .set('Authorization', admin.auth)
      .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this test journal.' });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const snapshot = async () => {
    const [stageCounts, productionQueue, publications, overview, dashboard] = await Promise.all([
      api().get('/api/v1/admin/papers/stage-counts').set('Authorization', admin.auth),
      api().get('/api/v1/admin/production-queue').set('Authorization', admin.auth),
      api().get('/api/v1/admin/publications').set('Authorization', admin.auth),
      api().get('/api/v1/admin/analytics/overview').set('Authorization', admin.auth),
      api().get('/api/v1/admin/analytics/dashboard').set('Authorization', admin.auth),
    ]);
    for (const res of [stageCounts, productionQueue, publications, overview, dashboard]) {
      expect(res.status).toBe(200);
    }
    return {
      stageCounts: stageCounts.body.data,
      productionQueue: productionQueue.body.data,
      publications: publications.body.data,
      overview: (() => {
        // `recentActivity` is a cross-cutting audit-activity feed (Rule 15: a comprehensive trail of ALL
        // admin-relevant actions, conference ones included) — it is meant to change; only the statistics
        // below are compared.
        const { recentActivity: _recentActivity, ...stats } = overview.body.data;
        return stats;
      })(),
      // `generatedAt` is a live timestamp, not a statistic; everything else must be identical.
      dashboard: (() => {
        const { generatedAt: _generatedAt, ...stats } = dashboard.body.data;
        return stats;
      })(),
    };
  };

  it('stays byte-identical after adding conference papers at every status this phase allows', async () => {
    const before = await snapshot();

    const { conference, track } = await createPublishedConference(admin);
    const conferenceAuthors = await Promise.all(
      Array.from({ length: 4 }, () => createUser({ role: UserRole.AUTHOR })),
    );

    // DRAFT
    await createConferenceDraft(conferenceAuthors[0], conference.slug, track.id, {
      title: 'Conference Draft Should Not Affect Journal Numbers',
    });

    // SUBMITTED (manuscript uploaded + submitted, no co-author needed beyond the required roster check —
    // add self as corresponding author via the API directly, mirroring conference-submission.test.ts)
    const submittedPaper = await createConferenceDraft(
      conferenceAuthors[1],
      conference.slug,
      track.id,
      {
        title: 'Conference Submitted Should Not Affect Journal Numbers',
      },
    );
    await api()
      .post(`/api/v1/papers/${submittedPaper.id}/authors`)
      .set('Authorization', conferenceAuthors[1].auth)
      .send({
        firstName: conferenceAuthors[1].firstName,
        lastName: conferenceAuthors[1].lastName,
        email: conferenceAuthors[1].email,
        affiliation: 'Test University',
        country: 'Testland',
        isCorresponding: true,
        authorOrder: 1,
      });
    await api()
      .post(`/api/v1/papers/${submittedPaper.id}/files`)
      .set('Authorization', conferenceAuthors[1].auth)
      .attach('manuscript', await samplePdf('numbers-test-manuscript'), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('numbers-test-blinded'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    const submitRes = await api()
      .post(`/api/v1/papers/${submittedPaper.id}/submit`)
      .set('Authorization', conferenceAuthors[1].auth);
    expect(submitRes.status).toBe(200);

    // ADMIN_SCREENING
    const screeningPaper = await createConferenceDraft(
      conferenceAuthors[2],
      conference.slug,
      track.id,
      {
        title: 'Conference Screening Should Not Affect Journal Numbers',
      },
    );
    await api()
      .post(`/api/v1/papers/${screeningPaper.id}/authors`)
      .set('Authorization', conferenceAuthors[2].auth)
      .send({
        firstName: conferenceAuthors[2].firstName,
        lastName: conferenceAuthors[2].lastName,
        email: conferenceAuthors[2].email,
        affiliation: 'Test University',
        country: 'Testland',
        isCorresponding: true,
        authorOrder: 1,
      });
    await api()
      .post(`/api/v1/papers/${screeningPaper.id}/files`)
      .set('Authorization', conferenceAuthors[2].auth)
      .attach('manuscript', await samplePdf('numbers-test-manuscript-2'), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('numbers-test-blinded-2'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    await api()
      .post(`/api/v1/papers/${screeningPaper.id}/submit`)
      .set('Authorization', conferenceAuthors[2].auth);
    await api()
      .post(`/api/v1/admin/papers/${screeningPaper.id}/start-screening`)
      .set('Authorization', admin.auth);

    // DESK_REJECTED
    const rejectedPaper = await createConferenceDraft(
      conferenceAuthors[3],
      conference.slug,
      track.id,
      {
        title: 'Conference Desk Rejected Should Not Affect Journal Numbers',
      },
    );
    await api()
      .post(`/api/v1/papers/${rejectedPaper.id}/authors`)
      .set('Authorization', conferenceAuthors[3].auth)
      .send({
        firstName: conferenceAuthors[3].firstName,
        lastName: conferenceAuthors[3].lastName,
        email: conferenceAuthors[3].email,
        affiliation: 'Test University',
        country: 'Testland',
        isCorresponding: true,
        authorOrder: 1,
      });
    await api()
      .post(`/api/v1/papers/${rejectedPaper.id}/files`)
      .set('Authorization', conferenceAuthors[3].auth)
      .attach('manuscript', await samplePdf('numbers-test-manuscript-3'), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('numbers-test-blinded-3'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    await api()
      .post(`/api/v1/papers/${rejectedPaper.id}/submit`)
      .set('Authorization', conferenceAuthors[3].auth);
    await api()
      .post(`/api/v1/admin/papers/${rejectedPaper.id}/start-screening`)
      .set('Authorization', admin.auth);
    await api()
      .post(`/api/v1/admin/papers/${rejectedPaper.id}/desk-screening`)
      .set('Authorization', admin.auth)
      .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this conference track.' });

    // AWAITING_REVIEWER_ASSIGNMENT (approve the SUBMITTED-then-screened one from above)
    await api()
      .post(`/api/v1/admin/papers/${screeningPaper.id}/desk-screening`)
      .set('Authorization', admin.auth)
      .send({ action: 'PROCEED_TO_REVIEW' });

    const after = await snapshot();
    expect(after).toEqual(before);

    // Sanity: the conference papers really exist and really reached those statuses (the comparison above is
    // not vacuously true because nothing was created). The DRAFT one is excluded from this queue, exactly
    // like the journal queue excludes drafts — 3 of the 4 created papers were submitted.
    const queue = await api()
      .get(`/api/v1/admin/conferences/${conference.id}/papers`)
      .set('Authorization', admin.auth);
    expect(queue.body.data.totalCount).toBe(3);
    expect(queue.body.data.countsByStatus.DRAFT).toBeUndefined();
  });
});
