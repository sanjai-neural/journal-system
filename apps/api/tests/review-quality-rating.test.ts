import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { ReminderService } from '../src/modules/notifications/reminder.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  outbox,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';
import { stepUpAdmin } from './helpers/two-factor.js';

/**
 * The editors' private quality rating of a submitted review (Phase D1).
 * It must never reach authors, evaluators, the public, notifications or e-mail.
 */
const NOTE = 'PRIVATE-QUALITY-NOTE-7f3a-for-editors';
const LEAK_MARKERS = [
  NOTE,
  '"qualityRating"',
  '"qualityAverage"',
  '"qualityRatingCount"',
  'quality rating',
];

const leaks = (text: string): string[] =>
  LEAK_MARKERS.filter((m) => text.toLowerCase().includes(m.toLowerCase()));

describe('admin-only review quality rating', () => {
  let ctx: FlowActors;
  let outsider: TestUser;
  let paperA: { id: string };
  let a1: string;
  let a2: string;
  let paperB: { id: string };
  let b1: string;
  let b2: string;

  const rate = (assignmentId: string, body: unknown, as: TestUser = ctx.admin) =>
    api()
      .put(`/api/v1/admin/assignments/${assignmentId}/quality-rating`)
      .set('Authorization', as.auth)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send(body as object);

  const adminReviews = (paperId: string) =>
    api().get(`/api/v1/admin/papers/${paperId}/reviews`).set('Authorization', ctx.admin.auth);

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({
        role: UserRole.AUTHOR,
        firstName: 'Xenia',
        lastName: 'Identifiable',
        email: 'xenia@quality-authors.example.test',
        affiliation: 'Secret Author Institute of Technology',
      }),
      e1: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Ines',
        lastName: 'Alvarez',
        maxActiveReviews: 50,
        email: 'ines@alvarez-lab.example.org',
      }),
      e2: await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Omar',
        lastName: 'Haddad',
        maxActiveReviews: 50,
        email: 'omar@haddad-lab.example.net',
      }),
    };
    outsider = await createUser({ role: UserRole.AUTHOR });
    await stepUpAdmin(ctx.admin);
    const first = await reviewedPaper(ctx, {
      title: 'Scheduling Of Batch Workloads In Shared Clusters',
    });
    paperA = first.paper;
    [a1, a2] = [first.a1, first.a2];
    const second = await reviewedPaper(ctx, {
      title: 'Consensus Under Partial Synchrony In Practice',
    });
    paperB = second.paper;
    [b1, b2] = [second.a1, second.a2];
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('access and validation', () => {
    it('only an administrator can rate; the safeguards against forgery apply', async () => {
      expect(
        (await api().put(`/api/v1/admin/assignments/${a1}/quality-rating`).send({ rating: 3 }))
          .status,
      ).toBe(401);
      for (const who of [ctx.author, ctx.e1, ctx.e2, outsider]) {
        expect((await rate(a1, { rating: 5 }, who)).status).toBe(403);
      }
      const noCsrf = await api()
        .put(`/api/v1/admin/assignments/${a1}/quality-rating`)
        .set('Authorization', ctx.admin.auth)
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'text/plain')
        .send('{"rating":1}');
      expect([400, 403]).toContain(noCsrf.status);
      expect(await prisma.reviewQualityRating.count()).toBe(0);
    });

    it('rejects out-of-range, non-integer, mistyped, unknown and over-long input', async () => {
      for (const body of [
        {},
        { rating: 0 },
        { rating: 6 },
        { rating: 2.5 },
        { rating: '4' },
        { rating: 3, note: 'x'.repeat(1001) },
        { rating: 3, extra: true },
        { rating: 3, evaluatorId: 'x' },
      ]) {
        expect((await rate(a1, body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
      }
      expect((await rate('not-a-uuid', { rating: 3 })).status).toBe(400);
      expect((await rate('00000000-0000-4000-8000-000000000000', { rating: 3 })).status).toBe(404);
    });

    it('refuses to rate a review that has not been submitted', async () => {
      const paper = await submitPaperViaApi(ctx.author, {
        title: 'A Paper Whose Review Is Still Under Way',
      });
      await screenPaper(ctx.admin, paper.id);
      const assigned = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
      const [s1] = assigned.body.data.assignments as Array<{ assignmentId: string }>;
      await acceptAssignment(ctx.e1, s1.assignmentId);
      const res = await rate(s1.assignmentId, { rating: 4 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ASSIGNMENT_STATUS_CONFLICT');
      expect(await prisma.reviewQualityRating.count()).toBe(0);
    });
  });

  describe('rating, replacing and auditing', () => {
    it('stores a rating, shows it only in the admin decision studio, and keeps the previous value in the audit trail', async () => {
      const first = await rate(a1, { rating: 2, note: NOTE });
      expect(first.status).toBe(200);
      expect(first.body.data).toMatchObject({ rating: 2, note: NOTE });

      const studio = await adminReviews(paperA.id);
      const mine = studio.body.data.reviews.find(
        (r: { assignmentId: string }) => r.assignmentId === a1,
      );
      const other = studio.body.data.reviews.find(
        (r: { assignmentId: string }) => r.assignmentId === a2,
      );
      expect(mine.qualityRating).toMatchObject({ rating: 2, note: NOTE });
      expect(other.qualityRating).toBeNull();

      const second = await rate(a1, { rating: 4 });
      expect(second.body.data).toMatchObject({ rating: 4, note: null });
      expect(await prisma.reviewQualityRating.count({ where: { assignmentId: a1 } })).toBe(1);

      const audits = await prisma.auditLog.findMany({
        where: { action: 'REVIEW_QUALITY_RATED', entityId: a1 },
        orderBy: { createdAt: 'asc' },
      });
      expect(audits).toHaveLength(2);
      expect(audits[0].details).toMatchObject({ rating: 2, previousRating: null, hasNote: true });
      expect(audits[1].details).toMatchObject({ rating: 4, previousRating: 2, hasNote: false });
      expect(JSON.stringify(audits.map((a) => a.details))).not.toContain(NOTE);
      expect(audits[0]).toMatchObject({ userId: ctx.admin.id, userRole: 'ADMIN' });

      // the review itself is untouched (locked and immutable)
      const review = await prisma.review.findUniqueOrThrow({ where: { assignmentId: a1 } });
      expect(review.isLocked).toBe(true);
    });

    it('feeds the evaluator directory and the candidate list with an average and a count (admin only)', async () => {
      await rate(a1, { rating: 2, note: NOTE });
      await rate(b1, { rating: 4 });
      await rate(b2, { rating: 5 });
      const directory = await api()
        .get('/api/v1/admin/evaluators')
        .set('Authorization', ctx.admin.auth);
      const byId = new Map(directory.body.data.map((e: { userId: string }) => [e.userId, e]));
      expect(byId.get(ctx.e1.id)).toMatchObject({ qualityAverage: 3, qualityRatingCount: 2 });
      expect(byId.get(ctx.e2.id)).toMatchObject({ qualityAverage: 5, qualityRatingCount: 1 });

      const fresh = await submitPaperViaApi(ctx.author, {
        title: 'A Paper Used To Check The Candidate List',
      });
      await screenPaper(ctx.admin, fresh.id);
      const candidates = await api()
        .get(`/api/v1/admin/papers/${fresh.id}/evaluator-candidates`)
        .set('Authorization', ctx.admin.auth);
      const c1 = candidates.body.data.find((c: { userId: string }) => c.userId === ctx.e1.id);
      expect(c1).toMatchObject({ qualityAverage: 3, qualityRatingCount: 2 });
    });
  });

  describe('database guards (independent of the API)', () => {
    it('rejects a rating outside 1–5, from a non-administrator, for an unsubmitted review, or moved to another review', async () => {
      const unrated = await prisma.reviewAssignment.findUniqueOrThrow({ where: { id: a2 } });
      expect(unrated.status).toBe('SUBMITTED');
      await expect(
        prisma.reviewQualityRating.create({
          data: { assignmentId: a2, ratedById: ctx.admin.id, rating: 9 },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.reviewQualityRating.create({
          data: { assignmentId: a2, ratedById: ctx.e1.id, rating: 3 },
        }),
      ).rejects.toThrow(/only an administrator/i);

      const pending = await prisma.reviewAssignment.findFirstOrThrow({
        where: { status: { not: 'SUBMITTED' } },
      });
      await expect(
        prisma.reviewQualityRating.create({
          data: { assignmentId: pending.id, ratedById: ctx.admin.id, rating: 3 },
        }),
      ).rejects.toThrow(/submitted review/i);

      await expect(
        prisma.reviewQualityRating.update({
          where: { assignmentId: a1 },
          data: { assignmentId: a2 },
        }),
      ).rejects.toThrow(/cannot be moved/i);
      expect(await prisma.reviewQualityRating.count({ where: { assignmentId: a2 } })).toBe(0);
    });

    it('cannot be removed together with the review it rates', async () => {
      await expect(prisma.reviewAssignment.delete({ where: { id: a1 } })).rejects.toThrow();
    });
  });

  describe('never visible to authors, evaluators, the public or in notifications', () => {
    it('the scanner would catch a leak (positive control on the admin view)', async () => {
      const admin = JSON.stringify((await adminReviews(paperA.id)).body);
      expect(leaks(admin).length).toBeGreaterThan(0);
    });

    it('stays out of every author, evaluator, notification, public and e-mail surface after decisions and a publication', async () => {
      // paper A: decided (minor revision) so the author reads feedback; paper B: accepted and published
      expect((await decide(ctx.admin, paperA.id, 'MINOR_REVISION')).status).toBe(201);
      expect((await decide(ctx.admin, paperB.id, 'ACCEPT')).status).toBe(201);
      const created = await api()
        .post('/api/v1/admin/publications')
        .set('Authorization', ctx.admin.auth)
        .send({
          paperId: paperB.id,
          doi: '10.1000/journal.2026.9001',
          articleNumber: 'Q1',
          startPage: 1,
          endPage: 9,
        });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const published = await api()
        .post(`/api/v1/admin/publications/${created.body.data.publicationId}/publish`)
        .set('Authorization', ctx.admin.auth)
        .attach('cameraReadyPdf', await samplePdf('camera-ready-quality'), 'final.pdf');
      expect(published.status, JSON.stringify(published.body)).toBe(200);
      await ReminderService.runSweep();

      const surfaces: Array<[string, TestUser | null]> = [];
      const author = [
        '/papers/metrics/dashboard',
        '/papers',
        `/papers/${paperA.id}`,
        `/papers/${paperA.id}/versions`,
        `/papers/${paperA.id}/feedback`,
        `/papers/${paperA.id}/timeline`,
        `/papers/${paperB.id}`,
        `/papers/${paperB.id}/feedback`,
        `/papers/${paperB.id}/timeline`,
        '/notifications',
        '/notifications/unread-count',
        '/author/profile',
      ];
      for (const path of author) surfaces.push([path, ctx.author]);
      const evaluatorPaths = [
        '/evaluator/dashboard',
        '/evaluator/assignments',
        `/evaluator/assignments/${a1}`,
        `/evaluator/assignments/${a2}`,
        `/evaluator/assignments/${a1}/peer-review`,
        `/evaluator/assignments/${a2}/peer-review`,
        `/evaluator/assignments/${b1}/peer-review`,
        '/evaluator/history',
        '/evaluator/workload',
        '/evaluator/profile',
        '/notifications',
      ];
      for (const who of [ctx.e1, ctx.e2])
        for (const path of evaluatorPaths) surfaces.push([path, who]);
      for (const path of ['/public/archive/papers', '/public/archive/volumes'])
        surfaces.push([path, null]);

      let scanned = 0;
      for (const [path, who] of surfaces) {
        let req = api().get(`/api/v1${path}`);
        if (who) req = req.set('Authorization', who.auth);
        const res = await req;
        expect(res.status, `${path} as ${who?.email ?? 'public'}`).toBeLessThan(500);
        const found = leaks(JSON.stringify(res.body));
        expect(found, `${path} as ${who?.email ?? 'public'} leaked ${found.join(', ')}`).toEqual(
          [],
        );
        scanned += 1;
      }
      expect(scanned).toBe(surfaces.length);

      const detail = await api().get('/api/v1/public/archive/papers').expect(200);
      const first = detail.body.data[0]?.publicationId ?? detail.body.data[0]?.id;
      if (first) {
        const article = await api().get(`/api/v1/public/archive/papers/${first}`);
        expect(leaks(JSON.stringify(article.body))).toEqual([]);
      }

      // in-app notifications of every user and every e-mail ever sent
      const notifications = await prisma.notification.findMany();
      expect(leaks(JSON.stringify(notifications))).toEqual([]);
      expect(outbox.all().length).toBeGreaterThan(0);
      expect(leaks(JSON.stringify(outbox.all()))).toEqual([]);
    });

    it('the rating is read only by admin code paths', async () => {
      // Structural guard: no module outside the assignments/editorial admin services may select the rating.
      const root = fileURLToPath(new URL('../src', import.meta.url));
      const walk = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
          const full = path.join(dir, e.name);
          return e.isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
        });
      const hits = walk(root)
        .filter((f) =>
          /qualityRating|reviewQualityRating|ReviewQualityService/.test(fs.readFileSync(f, 'utf8')),
        )
        .map((f) => 'src/' + path.relative(root, f).split(path.sep).join('/'))
        .sort();
      expect(hits).toEqual([
        'src/modules/assignments/assignments.controller.ts',
        'src/modules/assignments/assignments.service.ts',
        'src/modules/assignments/evaluator-suggestion.service.ts', // admin-only route
        'src/modules/assignments/review-quality.service.ts',
        'src/modules/editorial/decisions.service.ts',
      ]);
    });
  });
});
