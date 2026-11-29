import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { stepUpAdmin } from './helpers/two-factor.js';
import {
  createConference,
  createPublishedConference,
  createTrack,
} from './helpers/conference-factory.js';

describe('Conference admin: CRUD, lifecycle, tracks, files, extensions (Step 2)', () => {
  let admin: TestUser;
  let author: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    await stepUpAdmin(admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is restricted to ADMIN accounts', async () => {
    const res = await api().get('/api/v1/admin/conferences');
    expect(res.status).toBe(401);
    expect(
      (await api().get('/api/v1/admin/conferences').set('Authorization', author.auth)).status,
    ).toBe(403);
  });

  it('creates a DRAFT conference and rejects a bad acronym or non-IANA timezone', async () => {
    const conference = await createConference(admin);
    expect(conference.status).toBe('DRAFT');

    const badAcronym = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'bad-acro-test',
        name: 'Bad',
        acronym: 'IC1', // digits are never allowed, even after the lowercase-to-uppercase normalisation
        editionYear: 2027,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(badAcronym.status).toBe(400);

    const badTimezone = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'bad-tz-test',
        name: 'Bad',
        acronym: 'BTZ',
        editionYear: 2027,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'Mars/OlympusMons',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(badTimezone.status).toBe(400);
  });

  it('rejects out-of-order deadlines with a clear validation error, not a raw database error', async () => {
    const now = Date.now();
    const res = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'bad-order-test',
        name: 'Bad Order',
        acronym: 'BORD',
        editionYear: 2027,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(now + 20 * 86400000).toISOString(),
        reviewDeadline: new Date(now + 10 * 86400000).toISOString(), // before submissionDeadline: invalid
      });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('enforces acronym+editionYear uniqueness, and slug uniqueness separately', async () => {
    const first = await createConference(admin, {
      acronym: 'DUPE',
      editionYear: 2030,
      slug: 'dupe-slug-1',
    });
    expect(first.status).toBe('DRAFT');

    const sameAcronymYear = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'dupe-slug-2',
        name: 'Another',
        acronym: 'DUPE',
        editionYear: 2030,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(sameAcronymYear.status).toBe(409);
    expect(sameAcronymYear.body.error.code).toBe('CONFERENCE_ACRONYM_TAKEN');

    // Same acronym, different edition year: allowed.
    const sameAcronymDifferentYear = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'dupe-slug-3',
        name: 'Another Year',
        acronym: 'DUPE',
        editionYear: 2031,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(sameAcronymDifferentYear.status).toBe(201);

    const sameSlug = await api()
      .post('/api/v1/admin/conferences')
      .set('Authorization', admin.auth)
      .send({
        slug: 'dupe-slug-1',
        name: 'Slug Clash',
        acronym: 'SLUG',
        editionYear: 2032,
        description: 'd'.repeat(20),
        contactEmail: 'a@b.com',
        timezone: 'UTC',
        submissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(sameSlug.status).toBe(409);
    expect(sameSlug.body.error.code).toBe('CONFERENCE_SLUG_TAKEN');
  });

  it('refuses to publish without an active track, then publishes once one exists', async () => {
    const conference = await createConference(admin);
    const blocked = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/publish`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: conference.version });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('CONFERENCE_PUBLISH_BLOCKED');

    await createTrack(admin, conference.id);
    const published = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/publish`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: conference.version });
    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe('PUBLISHED');
  });

  it('round-trips close-submissions -> reopen-submissions, refusing reopen with a past deadline', async () => {
    const { conference } = await createPublishedConference(admin);
    const closed = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/close-submissions`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: conference.version });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('SUBMISSIONS_CLOSED');

    const reopenPast = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/reopen-submissions`)
      .set('Authorization', admin.auth)
      .send({
        expectedVersion: closed.body.data.version,
        newSubmissionDeadline: new Date(Date.now() - 86400000).toISOString(),
      });
    expect(reopenPast.status).toBe(400);

    const reopened = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/reopen-submissions`)
      .set('Authorization', admin.auth)
      .send({
        expectedVersion: closed.body.data.version,
        newSubmissionDeadline: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data.status).toBe('PUBLISHED');
  });

  it('refuses a stale update with 409 STALE_VERSION', async () => {
    const conference = await createConference(admin);
    const stale = await api()
      .patch(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: conference.version + 1, name: 'New Name' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_VERSION');
  });

  it('locks acronym, editionYear and slug once a paper exists, and slug once published', async () => {
    const { conference, track } = await createPublishedConference(admin);
    // slug is already locked by being PUBLISHED (not DRAFT)
    const slugChange = await api()
      .patch(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: conference.version, slug: 'a-new-slug' });
    expect(slugChange.status).toBe(409);
    expect(slugChange.body.error.code).toBe('CONFERENCE_IDENTITY_LOCKED');

    // acronym/editionYear lock once a paper exists
    const draftAuthor = await createUser({ role: UserRole.AUTHOR });
    const paperRes = await api()
      .post('/api/v1/papers')
      .set('Authorization', draftAuthor.auth)
      .send({
        title: 'Lock Test Paper Title Long Enough',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(paperRes.status).toBe(201);

    const current = await api()
      .get(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth);
    const acronymChange = await api()
      .patch(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: current.body.data.version, acronym: 'ZZZZ' });
    expect(acronymChange.status).toBe(409);
    expect(acronymChange.body.error.code).toBe('CONFERENCE_IDENTITY_LOCKED');
  });

  it('deletes a DRAFT conference with zero papers, cascading tracks/files/extensions; refuses otherwise', async () => {
    const conference = await createConference(admin);
    await createTrack(admin, conference.id);
    const deleted = await api()
      .delete(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .query({ expectedVersion: conference.version });
    expect(deleted.status).toBe(200);
    const gone = await api()
      .get(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth);
    expect(gone.status).toBe(404);

    const { conference: published } = await createPublishedConference(admin);
    const refused = await api()
      .delete(`/api/v1/admin/conferences/${published.id}`)
      .set('Authorization', admin.auth)
      .query({ expectedVersion: published.version });
    expect(refused.status).toBe(409);
  });

  describe('tracks', () => {
    it('refuses a duplicate track name within the same conference', async () => {
      const conference = await createConference(admin);
      await createTrack(admin, conference.id, 'Systems');
      const dupe = await api()
        .post(`/api/v1/admin/conferences/${conference.id}/tracks`)
        .set('Authorization', admin.auth)
        .send({ name: 'Systems' });
      expect(dupe.status).toBe(409);
      expect(dupe.body.error.code).toBe('TRACK_NAME_TAKEN');
    });

    it('blocks deactivating a track used by a draft/submitted paper, and deleting a used track', async () => {
      const { conference, track } = await createPublishedConference(admin);
      const detail = await api()
        .get(`/api/v1/admin/conferences/${conference.id}`)
        .set('Authorization', admin.auth);
      const slug = detail.body.data.slug;
      const paperAuthor = await createUser({ role: UserRole.AUTHOR });
      await api()
        .post('/api/v1/papers')
        .set('Authorization', paperAuthor.auth)
        .send({
          title: 'A Paper That Uses This Track For Testing',
          abstract:
            'An abstract that is at least fifty characters long for validation purposes here.',
          keywords: ['x'],
          submissionTarget: 'CONFERENCE',
          conferenceSlug: slug,
          trackId: track.id,
        });

      const deactivate = await api()
        .patch(`/api/v1/admin/conferences/${conference.id}/tracks/${track.id}`)
        .set('Authorization', admin.auth)
        .send({ isActive: false });
      expect(deactivate.status).toBe(409);
      expect(deactivate.body.error.code).toBe('TRACK_IN_USE');

      const del = await api()
        .delete(`/api/v1/admin/conferences/${conference.id}/tracks/${track.id}`)
        .set('Authorization', admin.auth);
      expect(del.status).toBe(409);
      expect(del.body.error.code).toBe('TRACK_IN_USE');
    });

    it('reorders tracks and refuses a list that does not match exactly', async () => {
      const conference = await createConference(admin);
      const t1 = await createTrack(admin, conference.id, 'Alpha');
      const t2 = await createTrack(admin, conference.id, 'Beta');
      const reordered = await api()
        .put(`/api/v1/admin/conferences/${conference.id}/tracks/reorder`)
        .set('Authorization', admin.auth)
        .send({ trackIds: [t2.id, t1.id] });
      expect(reordered.status).toBe(200);
      expect(reordered.body.data[0].id).toBe(t2.id);

      const mismatch = await api()
        .put(`/api/v1/admin/conferences/${conference.id}/tracks/reorder`)
        .set('Authorization', admin.auth)
        .send({ trackIds: [t1.id] });
      expect(mismatch.status).toBe(409);
      expect(mismatch.body.error.code).toBe('ORDER_MISMATCH');
    });
  });

  describe('deadline extensions', () => {
    it('enforces the bounds: later than base, no later than reviewDeadline', async () => {
      const conference = await createConference(admin);
      const detail = (
        await api()
          .get(`/api/v1/admin/conferences/${conference.id}`)
          .set('Authorization', admin.auth)
      ).body.data;
      const tooEarly = await api()
        .post(`/api/v1/admin/conferences/${conference.id}/deadline-extensions`)
        .set('Authorization', admin.auth)
        .send({
          newSubmissionDeadline: new Date(Date.now() - 1000).toISOString(),
          reason: 'A sufficiently long and specific reason for the extension request.',
        });
      expect(tooEarly.status).toBe(400);
      expect(tooEarly.body.error.code).toBe('EXTENSION_DEADLINE_INVALID');

      const tooLate = await api()
        .post(`/api/v1/admin/conferences/${conference.id}/deadline-extensions`)
        .set('Authorization', admin.auth)
        .send({
          newSubmissionDeadline: new Date(
            new Date(detail.reviewDeadline).getTime() + 86400000,
          ).toISOString(),
          reason: 'A sufficiently long and specific reason for the extension request.',
        });
      expect(tooLate.status).toBe(400);

      const ok = await api()
        .post(`/api/v1/admin/conferences/${conference.id}/deadline-extensions`)
        .set('Authorization', admin.auth)
        .send({
          newSubmissionDeadline: new Date(
            new Date(detail.submissionDeadline).getTime() + 86400000,
          ).toISOString(),
          reason: 'A sufficiently long and specific reason for the extension request.',
        });
      expect(ok.status).toBe(201);

      const revoke = await api()
        .post(
          `/api/v1/admin/conferences/${conference.id}/deadline-extensions/${ok.body.data.id}/revoke`,
        )
        .set('Authorization', admin.auth)
        .send({});
      expect(revoke.status).toBe(200);

      const revokeAgain = await api()
        .post(
          `/api/v1/admin/conferences/${conference.id}/deadline-extensions/${ok.body.data.id}/revoke`,
        )
        .set('Authorization', admin.auth)
        .send({});
      expect(revokeAgain.status).toBe(409);
      expect(revokeAgain.body.error.code).toBe('EXTENSION_ALREADY_REVOKED');
    });

    it('rejects a reason shorter than 25 characters', async () => {
      const conference = await createConference(admin);
      const res = await api()
        .post(`/api/v1/admin/conferences/${conference.id}/deadline-extensions`)
        .set('Authorization', admin.auth)
        .send({
          newSubmissionDeadline: new Date(Date.now() + 86400000 * 40).toISOString(),
          reason: 'too short',
        });
      expect(res.status).toBe(400);
    });
  });
});
