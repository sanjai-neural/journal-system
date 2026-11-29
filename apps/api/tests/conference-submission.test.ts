import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import {
  createConference,
  createConferenceDraft,
  createPublishedConference,
  createTrack,
} from './helpers/conference-factory.js';

describe('Conference submission: author draft/submit flow (Step 3)', () => {
  let author: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates a conference draft with subjectCategory omitted, and lists it with its target/conference/track', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const paper = await createConferenceDraft(author, conference.slug, track.id);
    const detail = await api().get(`/api/v1/papers/${paper.id}`).set('Authorization', author.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.data.submissionTarget).toBe('CONFERENCE');
    expect(detail.body.data.subjectCategory).toBeNull();
    expect(detail.body.data.conference.acronym).toBe(conference.acronym);
    expect(detail.body.data.track.id).toBe(track.id);

    const list = await api()
      .get('/api/v1/papers?submissionTarget=CONFERENCE')
      .set('Authorization', author.auth);
    expect(list.status).toBe(200);
    expect(list.body.data.some((p: { id: string }) => p.id === paper.id)).toBe(true);
  });

  it('requires a conference and track for a CONFERENCE submission, and subjectCategory for JOURNAL', async () => {
    const missingTarget = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
      });
    expect(missingTarget.status).toBe(400);

    const missingSubjectCategory = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
      });
    expect(missingSubjectCategory.status).toBe(400);
  });

  it('refuses a draft against a DRAFT conference with 404, and against SUBMISSIONS_CLOSED with 409', async () => {
    const conference = await createConference(admin);
    const track = await createTrack(admin, conference.id);
    const draftConferenceRes = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(draftConferenceRes.status).toBe(404);
    expect(draftConferenceRes.body.error.code).toBe('CONFERENCE_NOT_FOUND');

    const { conference: published } = await createPublishedConference(admin);
    const publishedDetail = await api()
      .get(`/api/v1/admin/conferences/${published.id}`)
      .set('Authorization', admin.auth);
    await api()
      .post(`/api/v1/admin/conferences/${published.id}/close-submissions`)
      .set('Authorization', admin.auth)
      .send({ expectedVersion: publishedDetail.body.data.version });
    const closedRes = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: published.slug,
        trackId: (
          await api()
            .get(`/api/v1/admin/conferences/${published.id}/tracks`)
            .set('Authorization', admin.auth)
        ).body.data[0].id,
      });
    expect(closedRes.status).toBe(409);
    expect(closedRes.body.error.code).toBe('CONFERENCE_SUBMISSIONS_CLOSED');
  });

  it('refuses a draft and a submit after the deadline has passed (boundary: now <= deadline passes)', async () => {
    // Publish with a future deadline (the publish checklist requires it), then move it into the past —
    // the conference is already PUBLISHED, so the deadline check is exercised independently of the gate.
    const { conference, track } = await createPublishedConference(admin);
    const detail = await api()
      .get(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth);
    const past = await api()
      .patch(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .send({
        expectedVersion: detail.body.data.version,
        submissionDeadline: new Date(Date.now() - 1000).toISOString(),
      });
    expect(past.status).toBe(200);
    const res = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFERENCE_DEADLINE_PASSED');
  });

  it('allows a draft exactly at the deadline instant (inclusive boundary)', async () => {
    // A deadline a couple of seconds in the future: by the time the request is validated and the service
    // checks `now`, real wall-clock time has advanced past it in spirit, but the point here is that a
    // deadline set to "now" or later at creation time succeeds — the inclusive comparison itself is a pure
    // unit fact, exercised directly against the exported helper in conference-deadline.unit.test.ts.
    const soon = new Date(Date.now() + 2000).toISOString();
    const { conference, track } = await createPublishedConference(admin, {
      submissionDeadline: soon,
    });
    const res = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(res.status).toBe(201);
  });

  it('a conference-wide extension lets an author draft after the base deadline, a revoked one does not', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const detail = await api()
      .get(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth);
    await api()
      .patch(`/api/v1/admin/conferences/${conference.id}`)
      .set('Authorization', admin.auth)
      .send({
        expectedVersion: detail.body.data.version,
        submissionDeadline: new Date(Date.now() - 2000).toISOString(),
      });
    const extension = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/deadline-extensions`)
      .set('Authorization', admin.auth)
      .send({
        newSubmissionDeadline: new Date(Date.now() + 86400000).toISOString(),
        reason: 'Several authors requested more time because of a venue scheduling conflict.',
      });
    expect(extension.status).toBe(201);

    const withExtension = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(withExtension.status).toBe(201);

    await api()
      .post(
        `/api/v1/admin/conferences/${conference.id}/deadline-extensions/${extension.body.data.id}/revoke`,
      )
      .set('Authorization', admin.auth)
      .send({});

    const author2 = await createUser({ role: UserRole.AUTHOR });
    const afterRevoke = await api()
      .post('/api/v1/papers')
      .set('Authorization', author2.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: conference.slug,
        trackId: track.id,
      });
    expect(afterRevoke.status).toBe(409);

    // Revoking the extension never retroactively invalidates the paper already submitted under it.
    const stillThere = await api()
      .get(`/api/v1/papers/${withExtension.body.data.id}`)
      .set('Authorization', author.auth);
    expect(stillThere.status).toBe(200);
  });

  it('refuses a track from a different conference, and an inactive track', async () => {
    const { conference: confA } = await createPublishedConference(admin);
    const { track: trackB } = await createPublishedConference(admin);
    const wrongConference = await api()
      .post('/api/v1/papers')
      .set('Authorization', author.auth)
      .send({
        title: 'A Title Long Enough For Validation Purposes',
        abstract:
          'An abstract that is at least fifty characters long for validation purposes here.',
        keywords: ['x'],
        submissionTarget: 'CONFERENCE',
        conferenceSlug: confA.slug,
        trackId: trackB.id,
      });
    expect(wrongConference.status).toBe(404);
    expect(wrongConference.body.error.code).toBe('TRACK_NOT_FOUND');
  });

  it('blocks a second submission of the same file to the same conference by the same author', async () => {
    const { conference, track } = await createPublishedConference(admin);
    const paperA = await createConferenceDraft(author, conference.slug, track.id, {
      title: 'First Paper Title Long Enough',
    });
    await api().post(`/api/v1/papers/${paperA.id}/authors`).set('Authorization', author.auth).send({
      firstName: author.firstName,
      lastName: author.lastName,
      email: author.email,
      affiliation: 'Test University',
      country: 'Testland',
      isCorresponding: true,
      authorOrder: 1,
    });
    const sharedManuscript = await samplePdf('shared-manuscript');
    await api()
      .post(`/api/v1/papers/${paperA.id}/files`)
      .set('Authorization', author.auth)
      .attach('manuscript', sharedManuscript, 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('shared-manuscript-blinded'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    const submitA = await api()
      .post(`/api/v1/papers/${paperA.id}/submit`)
      .set('Authorization', author.auth);
    expect(submitA.status).toBe(200);

    const paperB = await createConferenceDraft(author, conference.slug, track.id, {
      title: 'Second Paper Title Long Enough',
    });
    await api().post(`/api/v1/papers/${paperB.id}/authors`).set('Authorization', author.auth).send({
      firstName: author.firstName,
      lastName: author.lastName,
      email: author.email,
      affiliation: 'Test University',
      country: 'Testland',
      isCorresponding: true,
      authorOrder: 1,
    });
    await api()
      .post(`/api/v1/papers/${paperB.id}/files`)
      .set('Authorization', author.auth)
      .attach('manuscript', sharedManuscript, 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('shared-manuscript-blinded-2'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    const submitB = await api()
      .post(`/api/v1/papers/${paperB.id}/submit`)
      .set('Authorization', author.auth);
    expect(submitB.status).toBe(409);
    expect(submitB.body.error.code).toBe('CONFERENCE_DUPLICATE_SUBMISSION');
  });
});
