import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import {
  acceptAssignment,
  addCoAuthor,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  tokenFromEmail,
  uploadFiles,
  type TestUser,
} from './factory.js';
import { prisma } from './db.js';
import { samplePdf } from './files.js';
import { reviewBody } from './flow.js';
import { stepUpAdmin } from './two-factor.js';

export const PC_INVITATION_TOKEN_PATTERN = /\/evaluator\/pc-invitations\/([a-f0-9]{64})/;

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

export async function closeSubmissions(admin: TestUser, conferenceId: string, version: number) {
  const res = await api()
    .post(`/api/v1/admin/conferences/${conferenceId}/close-submissions`)
    .set('Authorization', admin.auth)
    .send({ expectedVersion: version });
  if (res.status !== 200) {
    throw new Error(`closeSubmissions failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { version: number; status: string };
}

/** Starts review (AGENTS.md §3.5): requires reviewDeadline already set in the future by the caller. */
export async function startReview(admin: TestUser, conferenceId: string, version: number) {
  const res = await api()
    .post(`/api/v1/admin/conferences/${conferenceId}/start-review`)
    .set('Authorization', admin.auth)
    .send({ expectedVersion: version });
  if (res.status !== 200) {
    throw new Error(`startReview failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { version: number; status: string };
}

/** Invites an evaluator to a conference's Program Committee through the real admin route. */
export async function inviteCommitteeMember(
  admin: TestUser,
  conferenceId: string,
  email: string,
  trackInterests?: string[],
) {
  const res = await api()
    .post(`/api/v1/admin/conferences/${conferenceId}/committee`)
    .set('Authorization', admin.auth)
    .send({ email, ...(trackInterests ? { trackInterests } : {}) });
  if (res.status !== 201) {
    throw new Error(`inviteCommitteeMember failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { id: string; evaluatorId: string; status: string };
}

/** Accepts (or declines) a Program Committee invitation through the real public token link, from the outbox. */
export async function respondToCommitteeInvitation(
  email: string,
  action: 'ACCEPT' | 'DECLINE' = 'ACCEPT',
) {
  const mail = outbox.to(email).find((m) => PC_INVITATION_TOKEN_PATTERN.test(m.text));
  if (!mail) throw new Error(`No Program Committee invitation e-mail found for ${email}`);
  const token = tokenFromEmail(mail, PC_INVITATION_TOKEN_PATTERN);
  const res = await api()
    .post(`/api/v1/evaluator/pc-invitations/${token}/respond`)
    .send({ action, ...(action === 'DECLINE' ? { declineReason: 'Scheduling conflict.' } : {}) });
  if (res.status !== 200) {
    throw new Error(
      `respondToCommitteeInvitation failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return res.body.data as { status: string };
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

/** Creates a fully valid conference draft (author roster + original + blinded PDF) and submits it. */
export async function submitConferencePaper(
  author: TestUser,
  conferenceSlug: string,
  trackId: string,
  overrides: Partial<{ title: string; abstract: string; keywords: string[] }> = {},
) {
  const draft = await createConferenceDraft(author, conferenceSlug, trackId, overrides);
  await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
  const label = `${draft.paperCode}-${crypto.randomBytes(3).toString('hex')}`;
  const upload = await uploadFiles(author, draft.id, {
    manuscript: await samplePdf(`${label}-original`, { author: 'Dr. Identifiable Author' }),
    blinded: await samplePdf(`${label}-blinded`),
  });
  if (upload.status !== 201) {
    throw new Error(`upload failed: ${upload.status} ${JSON.stringify(upload.body)}`);
  }
  const submit = await api()
    .post(`/api/v1/papers/${draft.id}/submit`)
    .set('Authorization', author.auth);
  if (submit.status !== 200) {
    throw new Error(`submit failed: ${submit.status} ${JSON.stringify(submit.body)}`);
  }
  return draft;
}

/** One conference, published, with two FRESH evaluators already on its accepted Program Committee.
 * Fresh evaluators per conference, rather than reusing one pair across many conferences, avoids the real
 * invitation outbox ever holding two invitation e-mails to the same address (the token regex would then
 * match the wrong, already-consumed one). */
export async function conferenceWithPC(admin: TestUser) {
  const { conference, track } = await createPublishedConference(admin);
  const e1 = await createUser({ role: UserRole.EVALUATOR });
  const e2 = await createUser({ role: UserRole.EVALUATOR });
  for (const e of [e1, e2]) {
    await inviteCommitteeMember(admin, conference.id, e.email);
    await respondToCommitteeInvitation(e.email, 'ACCEPT');
  }
  return { conference, track, e1, e2 };
}

/** Submits and screens one conference paper, left at AWAITING_REVIEWER_ASSIGNMENT (no decision yet). */
export async function submittedAndScreened(
  author: TestUser,
  admin: TestUser,
  conference: { slug: string },
  track: { id: string },
  tag: string,
) {
  const paper = await submitConferencePaper(author, conference.slug, track.id, {
    title: `Release Test Paper ${tag}`,
  });
  await screenPaper(admin, paper.id);
  return paper;
}

/** Assigns both evaluators, both accept, both submit a review — the paper reaches DECISION_PENDING. */
export async function toDecisionPending(
  admin: TestUser,
  paper: { id: string },
  e1: TestUser,
  e2: TestUser,
  tag: string,
) {
  const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
  if (assign.status !== 201) {
    throw new Error(`assignEvaluators failed: ${assign.status} ${JSON.stringify(assign.body)}`);
  }
  const [s1, s2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(e1, s1.assignmentId);
  await acceptAssignment(e2, s2.assignmentId);
  for (const [evaluator, assignmentId, t] of [
    [e1, s1.assignmentId, `${tag}A`],
    [e2, s2.assignmentId, `${tag}B`],
  ] as const) {
    const r = await api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(reviewBody('ACCEPT', t));
    if (r.status !== 201) throw new Error(`review failed: ${r.status} ${JSON.stringify(r.body)}`);
  }
}

/** Records an editorial decision on a conference paper through the real admin route. */
export async function recordConferenceDecision(
  admin: TestUser,
  paperId: string,
  outcome: 'ACCEPT' | 'REJECT',
) {
  const res = await api()
    .post(`/api/v1/admin/conference-papers/${paperId}/decision`)
    .set('Authorization', admin.auth)
    .send({ outcome, decisionLetter: `Decision letter for ${paperId}: ${'x'.repeat(20)}` });
  if (res.status !== 201) {
    throw new Error(`recordConferenceDecision failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as { id: string; outcome: string };
}

/** Builds one conference, one accepted paper, releases it through the real admin route (step-up included)
 * — the quickest path to one genuine `ConferenceDecisionEmail` outbox row for a test. */
export async function releasedConferenceDecisionEmail(
  admin: TestUser,
  author: TestUser,
  tag: string,
) {
  const { conference, track, e1, e2 } = await conferenceWithPC(admin);
  const paper = await submittedAndScreened(author, admin, conference, track, tag);
  await closeSubmissions(admin, conference.id, conference.version);
  const started = await startReview(admin, conference.id, conference.version + 1);
  await toDecisionPending(admin, paper, e1, e2, tag);
  await recordConferenceDecision(admin, paper.id, 'ACCEPT');
  await stepUpAdmin(admin);
  const release = await api()
    .post(`/api/v1/admin/conferences/${conference.id}/release-decisions`)
    .set('Authorization', admin.auth)
    .send({ expectedVersion: started.version });
  if (release.status !== 200) {
    throw new Error(`release failed: ${release.status} ${JSON.stringify(release.body)}`);
  }
  return prisma.conferenceDecisionEmail.findFirstOrThrow({ where: { paperId: paper.id } });
}

export interface ReviewedConferencePaperResult {
  conference: Awaited<ReturnType<typeof createPublishedConference>>['conference'];
  track: Awaited<ReturnType<typeof createPublishedConference>>['track'];
  paper: { id: string; paperCode: string };
  a1: string;
  a2: string;
}

/**
 * Builds a conference, publishes it, submits a paper, screens it, stands up a two-member accepted
 * Program Committee, starts review, assigns both, accepts, and submits both reviews — the paper ends at
 * DECISION_PENDING, same shape as flow.ts's `reviewedPaper` for a journal paper. One call for every C3b
 * test that needs a conference paper ready for an editorial decision.
 */
export async function reviewedConferencePaper(
  admin: TestUser,
  author: TestUser,
  e1: TestUser,
  e2: TestUser,
  options: { title?: string } = {},
): Promise<ReviewedConferencePaperResult> {
  const { conference, track } = await createPublishedConference(admin);
  const paper = await submitConferencePaper(author, conference.slug, track.id, {
    title: options.title,
  });
  await screenPaper(admin, paper.id);
  for (const e of [e1, e2]) {
    await inviteCommitteeMember(admin, conference.id, e.email);
    await respondToCommitteeInvitation(e.email, 'ACCEPT');
  }
  await closeSubmissions(admin, conference.id, conference.version);
  await startReview(admin, conference.id, conference.version + 1);
  const assign = await assignEvaluators(admin, paper.id, [e1, e2]);
  if (assign.status !== 201) {
    throw new Error(`assignEvaluators failed: ${assign.status} ${JSON.stringify(assign.body)}`);
  }
  const [slot1, slot2] = assign.body.data.assignments as Array<{ assignmentId: string }>;
  await acceptAssignment(e1, slot1.assignmentId);
  await acceptAssignment(e2, slot2.assignmentId);
  for (const [evaluator, assignmentId, tag] of [
    [e1, slot1.assignmentId, 'E1'],
    [e2, slot2.assignmentId, 'E2'],
  ] as const) {
    const r = await api()
      .post(`/api/v1/evaluator/assignments/${assignmentId}/review`)
      .set('Authorization', evaluator.auth)
      .send(reviewBody('ACCEPT', tag));
    if (r.status !== 201) {
      throw new Error(`review failed: ${r.status} ${JSON.stringify(r.body)}`);
    }
  }
  return {
    conference,
    track,
    paper,
    a1: slot1.assignmentId,
    a2: slot2.assignmentId,
  };
}
