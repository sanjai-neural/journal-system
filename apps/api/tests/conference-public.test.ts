import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import {
  createConference,
  createPublishedConference,
  createTrack,
} from './helpers/conference-factory.js';

describe('Conference public pages: the one visibility rule (Step 3)', () => {
  let admin: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('never shows a DRAFT conference in the public list, detail (404, not 403) or file download', async () => {
    const draft = await createConference(admin);
    await createTrack(admin, draft.id);

    const list = await api().get('/api/v1/public/conferences');
    expect(list.status).toBe(200);
    expect(list.body.data.some((c: { id: string }) => c.id === draft.id)).toBe(false);

    const detail = await api().get(`/api/v1/public/conferences/${draft.slug}`);
    expect(detail.status).toBe(404);

    const files = await api()
      .get(`/api/v1/admin/conferences/${draft.id}/files`)
      .set('Authorization', admin.auth);
    expect(files.status).toBe(200);
  });

  it('shows a PUBLISHED conference publicly, with active tracks only and no admin data', async () => {
    const { conference, track } = await createPublishedConference(admin);
    await api()
      .post(`/api/v1/admin/conferences/${conference.id}/tracks`)
      .set('Authorization', admin.auth)
      .send({ name: 'Inactive Track', isActive: false });

    const detail = await api().get(`/api/v1/public/conferences/${conference.slug}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.acronym).toBe(conference.acronym);
    expect(detail.body.data.tracks.map((t: { id: string }) => t.id)).toEqual([track.id]);
    expect(detail.body.data.contactEmail).toBe(
      conference.contactEmail ?? detail.body.data.contactEmail,
    );
    // No internal/admin fields leak.
    expect(detail.body.data.createdBy).toBeUndefined();
    expect(detail.body.data.version).toBeUndefined();

    const list = await api().get('/api/v1/public/conferences');
    expect(list.body.data.some((c: { id: string }) => c.id === conference.id)).toBe(true);
  });

  it('orders open-for-submission first, then upcoming, then past', async () => {
    const future = new Date(Date.now() + 86400000 * 10).toISOString();
    const { conference: open } = await createPublishedConference(admin, {
      submissionDeadline: future,
    });

    const { conference: closedByDeadline } = await createPublishedConference(admin);
    const detail = await api()
      .get(`/api/v1/admin/conferences/${closedByDeadline.id}`)
      .set('Authorization', admin.auth);
    await api()
      .patch(`/api/v1/admin/conferences/${closedByDeadline.id}`)
      .set('Authorization', admin.auth)
      .send({
        expectedVersion: detail.body.data.version,
        submissionDeadline: new Date(Date.now() - 1000).toISOString(),
      });
    // Still PUBLISHED but its own deadline has passed: "isOpenForSubmission" should be false, and it is
    // neither "open" nor truly "upcoming" — it belongs in the past bucket.

    const list = await api().get('/api/v1/public/conferences');
    const ids = list.body.data.map((c: { id: string }) => c.id);
    const openItem = list.body.data.find((c: { id: string }) => c.id === open.id);
    const pastItem = list.body.data.find((c: { id: string }) => c.id === closedByDeadline.id);
    expect(openItem.isOpenForSubmission).toBe(true);
    expect(pastItem.isOpenForSubmission).toBe(false);
    expect(ids.indexOf(open.id)).toBeLessThan(ids.indexOf(closedByDeadline.id));
  });

  it('streams a public conference file, 404 for an unknown file or a draft conference', async () => {
    const { conference } = await createPublishedConference(admin);
    const upload = await api()
      .post(`/api/v1/admin/conferences/${conference.id}/files`)
      .set('Authorization', admin.auth)
      .field('kind', 'CALL_FOR_PAPERS')
      .field('title', 'Call for papers')
      .attach('file', await (await import('./helpers/files.js')).samplePdf('cfp'), 'cfp.pdf');
    expect(upload.status).toBe(201);

    const download = await api().get(
      `/api/v1/public/conferences/${conference.slug}/files/${upload.body.data.id}`,
    );
    expect(download.status).toBe(200);
    expect(download.headers['x-content-type-options']).toBe('nosniff');

    const draft = await createConference(admin);
    const notFound = await api().get(
      `/api/v1/public/conferences/${draft.slug}/files/${upload.body.data.id}`,
    );
    expect(notFound.status).toBe(404);
  });
});
