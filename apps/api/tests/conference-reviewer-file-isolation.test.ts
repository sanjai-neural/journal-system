import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  addCoAuthor,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  uploadFiles,
  type TestUser,
} from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import {
  closeSubmissions,
  createConferenceDraft,
  createPublishedConference,
  inviteCommitteeMember,
  respondToCommitteeInvitation,
  startReview,
} from './helpers/conference-factory.js';

/**
 * Reviewer file isolation for conference papers (AGENTS.md §3.5, C3a close-out item 2): an assigned
 * reviewer gets only the blinded manuscript — never the original, a supplementary file, or another
 * paper's blinded copy — and a Program Committee member who is not assigned to this paper gets nothing.
 * Uses the existing reviewer file routes (manuscript download, supplementary-download) unchanged.
 */
describe('Conference reviewer file isolation', () => {
  let chair: TestUser;
  let author: TestUser;
  let r1: TestUser;
  let r2: TestUser;
  let nonAssignedMember: TestUser;
  let paperAId: string;
  let versionAId: string;
  let assignmentId: string;
  let paperBId: string;
  let versionBId: string;

  /** Builds a submitted conference paper with a supplementary file, from a fresh draft. */
  async function submitConferencePaperWithSupplementary(
    conferenceSlug: string,
    trackId: string,
    title: string,
  ) {
    const draft = await createConferenceDraft(author, conferenceSlug, trackId, { title });
    await addCoAuthor(author, draft.id, { authorOrder: 1, isCorresponding: true });
    const label = `${draft.paperCode}-${Date.now()}`;
    const upload = await uploadFiles(author, draft.id, {
      manuscript: await samplePdf(`${label}-original`, { author: 'Dr. Identifiable Author' }),
      blinded: await samplePdf(`${label}-blinded`),
    });
    if (upload.status !== 201) throw new Error(`upload failed: ${JSON.stringify(upload.body)}`);
    const supplementary = await api()
      .post(`/api/v1/papers/${draft.id}/files/supplementary`)
      .set('Authorization', author.auth)
      .attach('supplementary', await samplePdf(`${label}-supplementary`), 'supplementary.pdf');
    if (supplementary.status !== 201) {
      throw new Error(`supplementary upload failed: ${JSON.stringify(supplementary.body)}`);
    }
    const submit = await api()
      .post(`/api/v1/papers/${draft.id}/submit`)
      .set('Authorization', author.auth);
    if (submit.status !== 200) throw new Error(`submit failed: ${JSON.stringify(submit.body)}`);
    return draft;
  }

  beforeAll(async () => {
    await resetDatabase();
    chair = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    r1 = await createUser({ role: UserRole.EVALUATOR });
    r2 = await createUser({ role: UserRole.EVALUATOR });
    nonAssignedMember = await createUser({ role: UserRole.EVALUATOR });

    const { conference, track } = await createPublishedConference(chair);
    for (const e of [r1, r2, nonAssignedMember]) {
      await inviteCommitteeMember(chair, conference.id, e.email);
      await respondToCommitteeInvitation(e.email, 'ACCEPT');
    }

    const paperA = await submitConferencePaperWithSupplementary(
      conference.slug,
      track.id,
      'Conference Paper A — File Isolation Fixture',
    );
    const paperB = await submitConferencePaperWithSupplementary(
      conference.slug,
      track.id,
      'Conference Paper B — Untouched By Reviewer A',
    );
    paperAId = paperA.id;
    paperBId = paperB.id;
    await screenPaper(chair, paperAId);
    await screenPaper(chair, paperBId);

    await closeSubmissions(chair, conference.id, conference.version);
    await startReview(chair, conference.id, conference.version + 1);

    const assign = await assignEvaluators(chair, paperAId, [r1, r2]);
    if (assign.status !== 201) throw new Error(`assign failed: ${JSON.stringify(assign.body)}`);
    const [slot1] = assign.body.data.assignments as Array<{ assignmentId: string }>;
    assignmentId = slot1.assignmentId;
    await acceptAssignment(r1, assignmentId);

    versionAId = (await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paperAId } })).id;
    versionBId = (await prisma.paperVersion.findFirstOrThrow({ where: { paperId: paperBId } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const manuscriptUrl = (paperId: string, versionId: string, variant?: string) =>
    `/api/v1/papers/${paperId}/versions/${versionId}/download${variant ? `?file=${variant}` : ''}`;
  const supplementaryUrl = (paperId: string, versionId: string) =>
    `/api/v1/papers/${paperId}/versions/${versionId}/supplementary-download`;

  it('the assigned reviewer receives ONLY the blinded copy — never the original', async () => {
    const blinded = await api()
      .get(manuscriptUrl(paperAId, versionAId, 'blinded'))
      .set('Authorization', r1.auth);
    expect(blinded.status).toBe(200);

    const byDefault = await api()
      .get(manuscriptUrl(paperAId, versionAId))
      .set('Authorization', r1.auth);
    expect(byDefault.status).toBe(200);
    expect(byDefault.headers['content-disposition']).toContain('-blinded.pdf');

    const original = await api()
      .get(manuscriptUrl(paperAId, versionAId, 'original'))
      .set('Authorization', r1.auth);
    expect(original.status).toBe(403);
    expect(original.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
  });

  it('the assigned reviewer is refused the supplementary file', async () => {
    const res = await api()
      .get(supplementaryUrl(paperAId, versionAId))
      .set('Authorization', r1.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
  });

  it("the assigned reviewer is refused another paper's blinded file", async () => {
    const res = await api()
      .get(manuscriptUrl(paperBId, versionBId, 'blinded'))
      .set('Authorization', r1.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
  });

  it('a Program Committee member who is not assigned to this paper is refused', async () => {
    const res = await api()
      .get(manuscriptUrl(paperAId, versionAId, 'blinded'))
      .set('Authorization', nonAssignedMember.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DOWNLOAD_ACCESS_DENIED');
  });

  it('the author view never shows reviewer identity', async () => {
    const feedback = await api()
      .get(`/api/v1/papers/${paperAId}/feedback`)
      .set('Authorization', author.auth);
    expect(feedback.status).toBe(200);
    const timeline = await api()
      .get(`/api/v1/papers/${paperAId}/timeline`)
      .set('Authorization', author.auth);
    expect(timeline.status).toBe(200);
    const raw = `${JSON.stringify(feedback.body)}${JSON.stringify(timeline.body)}`;
    expect(raw).not.toContain(r1.email);
    expect(raw).not.toContain(r2.email);
    expect(raw).not.toContain(r1.id);
    expect(raw).not.toContain(r2.id);
  });
});
