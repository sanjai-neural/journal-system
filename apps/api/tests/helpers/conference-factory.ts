import crypto from 'node:crypto';
import { api, type TestUser } from './factory.js';
import { stepUpAdmin } from './two-factor.js';

let counter = 0;

/** Base-26 letters for a unique, regex-valid (letters only) acronym suffix: 1 -> A, 2 -> B, 27 -> AA, ... */
function numberToLetters(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

export interface ConferenceOverrides {
  slug?: string;
  name?: string;
  acronym?: string;
  editionYear?: number;
  description?: string;
  contactEmail?: string;
  timezone?: string;
  submissionDeadline?: string;
  reviewDeadline?: string;
  notificationDate?: string;
  cameraReadyDeadline?: string;
  startDate?: string;
  endDate?: string;
  venue?: string;
  attendanceMode?: 'IN_PERSON' | 'VIRTUAL' | 'HYBRID';
}

/** Creates a DRAFT conference via the real API. Defaults are internally consistent and always publishable. */
export async function createConference(admin: TestUser, overrides: ConferenceOverrides = {}) {
  counter += 1;
  const n = counter;
  const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
  const res = await api()
    .post('/api/v1/admin/conferences')
    .set('Authorization', admin.auth)
    .send({
      slug: overrides.slug ?? `test-conf-${n}-${crypto.randomBytes(2).toString('hex')}`,
      name: overrides.name ?? `Test Conference ${n}`,
      acronym: overrides.acronym ?? `TC${numberToLetters(n)}`,
      editionYear: overrides.editionYear ?? new Date().getFullYear() + 1,
      description: overrides.description ?? 'A conference created for automated testing purposes.',
      venue: overrides.venue ?? 'Test Convention Center',
      attendanceMode: overrides.attendanceMode,
      contactEmail: overrides.contactEmail ?? `chair${n}@example.test`,
      timezone: overrides.timezone ?? 'UTC',
      submissionDeadline: overrides.submissionDeadline ?? future(30),
      reviewDeadline: overrides.reviewDeadline ?? future(60),
      notificationDate: overrides.notificationDate ?? future(75),
      cameraReadyDeadline: overrides.cameraReadyDeadline ?? future(90),
      startDate: overrides.startDate ?? future(120),
      endDate: overrides.endDate ?? future(123),
    });
  if (res.status !== 201) {
    throw new Error(`createConference failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as {
    id: string;
    slug: string;
    version: number;
    status: string;
    acronym: string;
    editionYear: number;
  };
}

export async function createTrack(admin: TestUser, conferenceId: string, name?: string) {
  const res = await api()
    .post(`/api/v1/admin/conferences/${conferenceId}/tracks`)
    .set('Authorization', admin.auth)
    .send({ name: name ?? `Track ${crypto.randomBytes(3).toString('hex')}` });
  if (res.status !== 201) {
    throw new Error(`createTrack failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { id: string; name: string; isActive: boolean };
}

export async function publishConference(admin: TestUser, conferenceId: string, version: number) {
  await stepUpAdmin(admin);
  const res = await api()
    .post(`/api/v1/admin/conferences/${conferenceId}/publish`)
    .set('Authorization', admin.auth)
    .send({ expectedVersion: version });
  if (res.status !== 200) {
    throw new Error(`publishConference failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { version: number; status: string };
}

/** Creates a conference, one active track, and publishes it. Ready to accept submissions. */
export async function createPublishedConference(
  admin: TestUser,
  overrides: ConferenceOverrides = {},
) {
  const conference = await createConference(admin, overrides);
  const track = await createTrack(admin, conference.id);
  const published = await publishConference(admin, conference.id, conference.version);
  return { conference: { ...conference, ...published }, track };
}

export async function createConferenceDraft(
  author: TestUser,
  conferenceSlug: string,
  trackId: string,
  overrides: Partial<{ title: string; abstract: string; keywords: string[] }> = {},
) {
  const res = await api()
    .post('/api/v1/papers')
    .set('Authorization', author.auth)
    .send({
      title: overrides.title ?? 'A Rigorous Study of Distributed Consensus Protocols',
      abstract:
        overrides.abstract ??
        'We study the safety and liveness properties of leader-based consensus protocols under partial synchrony and present a new proof technique.',
      keywords: overrides.keywords ?? ['consensus', 'distributed systems'],
      submissionTarget: 'CONFERENCE',
      conferenceSlug,
      trackId,
    });
  if (res.status !== 201) {
    throw new Error(`createConferenceDraft failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { id: string; paperCode: string };
}
