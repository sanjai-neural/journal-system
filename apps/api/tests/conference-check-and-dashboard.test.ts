import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

describe('Amendment F: full pairwise deadline CHECK (a gap must not hide an inconsistency)', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects submissionDeadline > notificationDate even with reviewDeadline left unset (the gap case)', async () => {
    // Adjacent pairs alone (submission<->review, review<->notification) would both be vacuously true with
    // reviewDeadline null, so only a genuinely full pairwise CHECK catches submission > notification directly.
    const now = Date.now();
    const res = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: `gap-check-${now}`,
        name: 'Gap Check Conference',
        acronym: 'GAPCK',
        editionYear: 2099,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(now + 20 * 86400000).toISOString(),
        // reviewDeadline intentionally omitted
        notificationDate: new Date(now + 10 * 86400000).toISOString(), // earlier than submissionDeadline
      });
    expect(res.status).toBe(400);
  });

  it('accepts a fully-ordered set of deadlines with a gap (reviewDeadline unset)', async () => {
    const now = Date.now();
    const res = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: `gap-ok-${now}`,
        name: 'Gap OK Conference',
        acronym: 'GAPOK',
        editionYear: 2099,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(now + 10 * 86400000).toISOString(),
        notificationDate: new Date(now + 20 * 86400000).toISOString(),
      });
    expect(res.status).toBe(201);
  });
});

describe('Amendment I: author dashboard keeps journal counts unchanged, conference count separate', () => {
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

  it('reports a separate conferenceSubmissionsCount, independent of the journal draft/total counts', async () => {
    const before = await api()
      .get('/api/v1/papers/metrics/dashboard')
      .set('Authorization', author.auth);
    expect(before.status).toBe(200);
    expect(before.body.data.conferenceSubmissionsCount).toBe(0);
    const journalTotalBefore = before.body.data.totalSubmissions;
    const journalDraftsBefore = before.body.data.draftsCount;

    // One journal draft: journal counts move, conference count stays 0.
    await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Journal Draft For Dashboard Counting Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        subjectCategory: 'Computer Science',
        keywords: ['x'],
      });

    const afterJournal = await api()
      .get('/api/v1/papers/metrics/dashboard')
      .set('Authorization', author.auth);
    expect(afterJournal.body.data.totalSubmissions).toBe(journalTotalBefore + 1);
    expect(afterJournal.body.data.draftsCount).toBe(journalDraftsBefore + 1);
    expect(afterJournal.body.data.conferenceSubmissionsCount).toBe(0);

    // One conference draft: conference count moves, journal counts stay exactly where they were.
    const { conference, track } = await createPublishedConference(admin);
    await createConferenceDraft(author, conference.slug, track.id);

    const afterConference = await api()
      .get('/api/v1/papers/metrics/dashboard')
      .set('Authorization', author.auth);
    expect(afterConference.body.data.conferenceSubmissionsCount).toBe(1);
    expect(afterConference.body.data.totalSubmissions).toBe(journalTotalBefore + 1);
    expect(afterConference.body.data.draftsCount).toBe(journalDraftsBefore + 1);
  });
});
