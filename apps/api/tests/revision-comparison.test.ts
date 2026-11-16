import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { decide, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';

/** The author's revision comparison (Phase D1). Double-blind is absolute: the same projection as /feedback, nothing more. */
const SUMMARY_V2 =
  'We added three baselines, an ablation study, and rewrote Section 4 following the reviewers’ comments in detail.';
const SUMMARY_V3 =
  'Only the cover page and the acknowledgements changed; the technical content of the manuscript is identical to version two.';

describe('GET /papers/:paperId/revisions/compare', () => {
  let ctx: FlowActors;
  let other: TestUser;
  let paperId: string;
  let a1: string;
  let v2Original: Buffer;

  const compare = (id: string, query = '', as: TestUser = ctx.author) =>
    api().get(`/api/v1/papers/${id}/revisions/compare${query}`).set('Authorization', as.auth);

  const revise = async (id: string, summary: string, manuscript: Buffer, label: string) => {
    const res = await api()
      .post(`/api/v1/papers/${id}/revisions`)
      .set('Authorization', ctx.author.auth)
      .attach('manuscript', manuscript, 'revised.pdf')
      .attach('blindedManuscript', await samplePdf(`${label}-blinded`), 'revised-blinded.pdf')
      .attach('rebuttalLetter', await samplePdf(`${label}-response`), 'response.pdf')
      .field('changeSummary', summary)
      .field('blindedConfirmed', 'true');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res;
  };

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({
        role: UserRole.AUTHOR,
        firstName: 'Xenia',
        lastName: 'Identifiable',
        email: 'xenia@compare-authors.example.test',
      }),
      e1: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Ines',
        lastName: 'Alvarez',
        email: 'ines@alvarez-lab.example.org',
        maxActiveReviews: 50,
      }),
      e2: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Omar',
        lastName: 'Haddad',
        email: 'omar@haddad-lab.example.net',
        maxActiveReviews: 50,
      }),
    };
    other = await createUser({ role: UserRole.AUTHOR });

    const flow = await reviewedPaper(ctx, {
      title: 'Comparing Versions Of A Manuscript Across Rounds',
    });
    paperId = flow.paper.id;
    a1 = flow.a1;
    // an editors-only rating exists, so a leak of it would show
    await api()
      .put(`/api/v1/admin/assignments/${a1}/quality-rating`)
      .set('Authorization', ctx.admin.auth)
      .send({ rating: 4, note: 'PRIVATE-QUALITY-NOTE-compare' });
    expect((await decide(ctx.admin, paperId, 'MINOR_REVISION')).status).toBe(201);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('has nothing to compare before a revision exists', async () => {
    const res = await compare(paperId);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('VERSION_NOT_FOUND');
  });

  describe('after version 2 is submitted', () => {
    beforeAll(async () => {
      v2Original = await samplePdf('v2-original-content', { author: 'Dr. Identifiable Author' });
      await revise(paperId, SUMMARY_V2, v2Original, 'v2');
    });

    it('compares the two latest versions by default and explains what the revision responds to', async () => {
      const res = await compare(paperId);
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.availableVersions).toEqual([1, 2]);
      expect(data.from).toMatchObject({
        versionNumber: 1,
        changeSummary: null,
        hasResponseLetter: false,
        hasBlindedManuscript: true,
      });
      expect(data.to).toMatchObject({
        versionNumber: 2,
        changeSummary: SUMMARY_V2,
        hasResponseLetter: true,
        hasBlindedManuscript: true,
      });
      expect(data.differences).toMatchObject({ fileChanged: true, responseLetterAdded: true });
      expect(typeof data.differences.fileSizeDeltaBytes).toBe('number');
      expect(data.differences.daysBetween).toBeGreaterThanOrEqual(0);
      expect(data.respondsTo).toMatchObject({
        roundNumber: 1,
        versionNumber: 1,
        decision: { decisionType: 'MINOR_REVISION' },
      });
      expect(data.respondsTo.reviews.map((r: { label: string }) => r.label)).toEqual([
        'Reviewer 1',
        'Reviewer 2',
      ]);
      expect(data.respondsTo.reviews[0].commentsForAuthor).toMatch(/methodology is sound/);
    });

    it('accepts explicit versions and rejects reversed, missing, malformed or unknown parameters', async () => {
      expect((await compare(paperId, '?from=1&to=2')).body.data.to.versionNumber).toBe(2);
      for (const query of [
        '?from=2&to=1',
        '?from=1&to=1',
        '?from=0',
        '?to=abc',
        '?from=1.5',
        '?extra=1',
      ]) {
        expect((await compare(paperId, query)).status, query).toBe(400);
      }
      expect((await compare(paperId, '?from=1&to=9')).status).toBe(404);
      expect((await compare('not-a-uuid')).status).toBe(400);
    });

    it('reports an identical file as unchanged and a decision round without reviewers as empty (editor-only round)', async () => {
      const start = await api()
        .post(`/api/v1/admin/papers/${paperId}/editor-only-round`)
        .set('Authorization', ctx.admin.auth);
      expect(start.status).toBe(201);
      expect((await decide(ctx.admin, paperId, 'MINOR_REVISION')).status).toBe(201);
      await revise(paperId, SUMMARY_V3, v2Original, 'v3'); // byte-identical manuscript

      const res = await compare(paperId);
      expect(res.body.data.availableVersions).toEqual([1, 2, 3]);
      expect(res.body.data.from.versionNumber).toBe(2);
      expect(res.body.data.differences).toMatchObject({
        fileChanged: false,
        fileSizeDeltaBytes: 0,
      });
      expect(res.body.data.respondsTo).toMatchObject({
        roundNumber: 2,
        versionNumber: 2,
        reviews: [],
      });

      const wide = await compare(paperId, '?from=1&to=3');
      expect(wide.body.data.differences.fileChanged).toBe(true);
      expect(wide.body.data.respondsTo.roundNumber).toBe(1);
    });

    it('is read-only: comparing changes nothing', async () => {
      const before = await Promise.all([
        prisma.paperVersion.count(),
        prisma.auditLog.count(),
        prisma.notification.count(),
      ]);
      await compare(paperId);
      await compare(paperId, '?from=1&to=3');
      const after = await Promise.all([
        prisma.paperVersion.count(),
        prisma.auditLog.count(),
        prisma.notification.count(),
      ]);
      expect(after).toEqual(before);
    });
  });

  describe('access and double-blind', () => {
    it('belongs to the owning author alone', async () => {
      expect((await api().get(`/api/v1/papers/${paperId}/revisions/compare`)).status).toBe(401);
      for (const who of [other, ctx.e1, ctx.admin]) {
        const res = await compare(paperId, '', who);
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain('respondsTo');
      }
    });

    it('never reveals reviewer identities, recommendations, confidential comments, ratings, storage keys or checksums', async () => {
      for (const query of ['', '?from=1&to=2', '?from=1&to=3', '?from=2&to=3']) {
        const text = JSON.stringify((await compare(paperId, query)).body);
        for (const secret of [
          'Ines',
          'Alvarez',
          'Omar',
          'Haddad',
          ctx.e1.email,
          ctx.e2.email,
          'E1-CONFIDENTIAL-EDITOR-NOTE',
          'E2-CONFIDENTIAL-EDITOR-NOTE',
          'PRIVATE-QUALITY-NOTE',
        ]) {
          expect(text, `${query}: must not contain ${secret}`).not.toContain(secret);
        }
        expect(text).not.toMatch(
          /"(recommendation|confidentialComments|evaluatorId|evaluatorName|assignmentId|slotNumber|qualityRating|qualityAverage|fileChecksum|checksum)"/,
        );
        expect(text).not.toMatch(/FileKey|storageKey|\.pdf/i);
      }
    });

    it('answers 404 for a paper that does not exist and matches the owner-only rule for a second paper', async () => {
      expect((await compare('00000000-0000-4000-8000-000000000000')).status).toBe(404);
      const mine = await submitPaperViaApi(ctx.author, {
        title: 'A Different Single Version Manuscript For Comparison',
      });
      expect((await compare(mine.id)).status).toBe(404);
      expect((await compare(mine.id, '', other)).status).toBe(403);
    });
  });
});
