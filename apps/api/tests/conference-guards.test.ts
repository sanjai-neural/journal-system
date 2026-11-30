import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { app } from '../src/app.js';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, type TestUser } from './helpers/factory.js';
import { samplePdf } from './helpers/files.js';
import { listRoutes } from './helpers/routes.js';
import { createConferenceDraft, createPublishedConference } from './helpers/conference-factory.js';

/**
 * Defence in depth, layer 1 + the route sweep (docs/CONFERENCE_DESIGN.md §0.B). Every admin/author route that
 * takes a `:paperId` is enumerated from the real router; each one is called against a seeded CONFERENCE paper
 * and must either be on this explicit, closed allow-list (screening, withdrawal, and read/own-draft-management
 * endpoints that work identically for either target) or refuse to succeed.
 */
const ALLOWED = new Set([
  'GET /admin/papers/:paperId',
  // C3a (AGENTS.md §3.5): the picker is allowed, filtered to the conference's accepted Program Committee
  // (empty here, since this fixture's conference has no committee) — never 409s on its own.
  'GET /admin/papers/:paperId/evaluator-candidates',
  // C3b (AGENTS.md §3.5): the decision route is conference-only by construction, never refused by layer 1
  // (assertJournalWorkflow is never called here at all — a journal paper simply has no row to find/record).
  'GET /admin/conference-papers/:paperId/decision',
  'POST /admin/conference-papers/:paperId/decision',
  'DELETE /admin/conference-papers/:paperId/decision',
  'POST /admin/papers/:paperId/start-screening',
  'POST /admin/papers/:paperId/desk-screening',
  'GET /admin/papers/:paperId/reviews',
  'POST /admin/papers/:paperId/withdrawal',
  'GET /papers/:paperId',
  'PATCH /papers/:paperId',
  'DELETE /papers/:paperId',
  'GET /papers/:paperId/authors',
  'POST /papers/:paperId/authors',
  'PATCH /papers/:paperId/authors/:authorId',
  'DELETE /papers/:paperId/authors/:authorId',
  'PATCH /papers/:paperId/authors/:authorId/set-corresponding',
  'PUT /papers/:paperId/authors/reorder',
  'POST /papers/:paperId/files',
  'GET /papers/:paperId/versions',
  'POST /papers/:paperId/files/supplementary',
  'GET /papers/:paperId/versions/:versionId/supplementary-download',
  'GET /papers/:paperId/versions/:versionId/download',
  'GET /papers/:paperId/validate',
  'POST /papers/:paperId/submit',
  'POST /papers/:paperId/withdraw',
  'GET /papers/:paperId/revisions/compare',
  'GET /papers/:paperId/decision-letter',
  'GET /papers/:paperId/feedback',
  'GET /papers/:paperId/timeline',
  // Needs REVISION_REQUIRED, which a conference paper can never reach (guarded elsewhere): refused for an
  // unrelated, pre-existing reason, not by the conference guard; harmless to allow through this sweep.
  'POST /papers/:paperId/revisions',
]);

const UUID = '00000000-0000-4000-8000-000000000099';
const concrete = (path: string) =>
  path.replace(/:(\w+)/g, (_m, name: string) => (name === 'paperId' ? '__PAPER_ID__' : UUID));

describe('Conference papers: route sweep over every :paperId route (defence in depth, layer 1)', () => {
  let admin: TestUser;
  let author: TestUser;
  let conferencePaperId: string;

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({ role: UserRole.AUTHOR });
    const { conference, track } = await createPublishedConference(admin);
    const paper = await createConferenceDraft(author, conference.slug, track.id);
    // SUBMITTED, so screening/withdrawal/review-dependent routes have a realistic status to act on.
    await api().post(`/api/v1/papers/${paper.id}/authors`).set('Authorization', author.auth).send({
      firstName: author.firstName,
      lastName: author.lastName,
      email: author.email,
      affiliation: 'Test University',
      country: 'Testland',
      isCorresponding: true,
      authorOrder: 1,
    });
    await api()
      .post(`/api/v1/papers/${paper.id}/files`)
      .set('Authorization', author.auth)
      .attach('manuscript', await samplePdf('sweep-manuscript'), 'manuscript.pdf')
      .attach('blindedManuscript', await samplePdf('sweep-manuscript-blinded'), 'blinded.pdf')
      .field('blindedConfirmed', 'true');
    await api().post(`/api/v1/papers/${paper.id}/submit`).set('Authorization', author.auth);
    conferencePaperId = paper.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('every route with :paperId is refused for a conference paper unless explicitly allow-listed', async () => {
    const all = listRoutes(app)
      .map((r) => ({ ...r, path: r.path.replace(/^\/api\/v1/, '') }))
      .filter((r) => r.path.includes(':paperId'));
    expect(all.length).toBeGreaterThan(20); // sanity: the sweep is actually covering something

    const results: string[] = [];
    for (const route of all) {
      const key = `${route.method} ${route.path}`;
      const isAdmin = route.path.startsWith('/admin/');
      const actor = isAdmin ? admin : author;
      const concretePath = concrete(route.path).replace('__PAPER_ID__', conferencePaperId);
      const url = `/api/v1${concretePath}`;
      const req =
        route.method === 'GET'
          ? api().get(url)
          : route.method === 'DELETE'
            ? api().delete(url)
            : route.method === 'PUT'
              ? api().put(url).send({})
              : route.method === 'PATCH'
                ? api().patch(url).send({})
                : api().post(url).send({});
      const res = await req
        .set('Authorization', actor.auth)
        .set('X-Requested-With', 'XMLHttpRequest');

      if (!ALLOWED.has(key)) {
        // A journal-only route must never succeed for a conference paper.
        if (res.status >= 200 && res.status < 300) {
          results.push(`${key}: expected a refusal, got ${res.status}`);
        }
      }
    }
    expect(results).toEqual([]);
  });

  it('the explicitly-guarded entry points refuse with exactly 409 CONFERENCE_PAPER_NOT_SUPPORTED_YET', async () => {
    const explicit: Array<{ method: 'GET' | 'POST' | 'PUT'; path: string; body?: object }> = [
      // evaluator-candidates is dropped here (C3a): it is now allowed, and succeeds (empty list) instead of
      // 409ing. A dedicated test file covers the assignment flow itself (picker, PC check, IN_REVIEW +
      // deadline, chair conflict); this sweep only proves everything ELSE still refuses.
      { method: 'GET', path: `/admin/papers/${conferencePaperId}/evaluator-suggestions` },
      {
        method: 'POST',
        path: `/admin/papers/${conferencePaperId}/decisions`,
        body: { decisionType: 'ACCEPT', decisionLetter: 'x'.repeat(25) },
      },
      {
        method: 'POST',
        path: `/admin/papers/${conferencePaperId}/direct-publish`,
        body: { reason: 'x'.repeat(30), expectedUpdatedAt: new Date().toISOString() },
      },
      { method: 'POST', path: `/admin/papers/${conferencePaperId}/editor-only-round` },
    ];
    for (const { method, path, body } of explicit) {
      const req =
        method === 'GET'
          ? api().get(`/api/v1${path}`)
          : method === 'PUT'
            ? api().put(`/api/v1${path}`)
            : api().post(`/api/v1${path}`);
      const res = await req
        .set('Authorization', admin.auth)
        .set('X-Requested-With', 'XMLHttpRequest')
        .send(body ?? {});
      expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(409);
      expect(res.body.error.code).toBe('CONFERENCE_PAPER_NOT_SUPPORTED_YET');
    }
  });
});
