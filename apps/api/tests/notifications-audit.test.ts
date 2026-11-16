import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { prisma, resetDatabase } from './helpers/db.js';
import { api, createUser, submitPaperViaApi, type TestUser } from './helpers/factory.js';
import { acceptedPaper, decide, reviewedPaper, type FlowActors } from './helpers/flow.js';

describe('Notifications inbox, audit viewer & analytics (Phase 9)', () => {
  let ctx: FlowActors;
  let other: TestUser;

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR, firstName: 'Ada', lastName: 'Lovelace' }),
      e1: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 100 }),
      e2: await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 100 }),
    };
    other = await createUser({ role: UserRole.AUTHOR });
    // generate a realistic event history: one accepted, one rejected, one still pending
    await acceptedPaper(ctx, { title: 'Analytics Seed Paper One Accepted For Publication' });
    const rejected = await reviewedPaper(ctx, {
      title: 'Analytics Seed Paper Two Rejected After Review',
    });
    await decide(ctx.admin, rejected.paper.id, 'REJECT');
    await reviewedPaper(ctx, { title: 'Analytics Seed Paper Three Awaiting A Decision' });
    await submitPaperViaApi(ctx.author, { title: 'Analytics Seed Paper Four Freshly Submitted' });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // -----------------------------------------------------------------------------------------
  describe('notification inbox', () => {
    it('requires authentication and is available to every role', async () => {
      expect((await api().get('/api/v1/notifications')).status).toBe(401);
      for (const user of [ctx.admin, ctx.author, ctx.e1]) {
        const res = await api().get('/api/v1/notifications').set('Authorization', user.auth);
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveProperty('unreadCount');
        expect(Array.isArray(res.body.data.notifications)).toBe(true);
      }
    });

    it('only ever returns the caller’s own notifications, newest first, with accurate unread counts', async () => {
      const mine = await api()
        .get('/api/v1/notifications?pageSize=100')
        .set('Authorization', ctx.author.auth);
      expect(mine.body.data.notifications.length).toBeGreaterThanOrEqual(4);
      const stored = await prisma.notification.findMany({ where: { userId: ctx.author.id } });
      expect(mine.body.meta.totalCount).toBe(stored.length);
      const stamps = mine.body.data.notifications.map((n: { createdAt: string }) => n.createdAt);
      expect([...stamps].sort().reverse()).toEqual(stamps);
      expect(mine.body.data.unreadCount).toBe(stored.filter((n) => !n.isRead).length);

      const theirs = await api().get('/api/v1/notifications').set('Authorization', other.auth);
      expect(theirs.body.data.notifications).toHaveLength(0);
      expect(theirs.body.data.unreadCount).toBe(0);
    });

    it('paginates and filters unread-only', async () => {
      const page = await api()
        .get('/api/v1/notifications?pageSize=2&page=1')
        .set('Authorization', ctx.author.auth);
      expect(page.body.data.notifications).toHaveLength(2);
      expect(page.body.meta).toMatchObject({ page: 1, pageSize: 2 });
      expect(
        (
          await api()
            .get('/api/v1/notifications?pageSize=500')
            .set('Authorization', ctx.author.auth)
        ).status,
      ).toBe(400);
      const unread = await api()
        .get('/api/v1/notifications?unreadOnly=true&pageSize=100')
        .set('Authorization', ctx.author.auth);
      expect(unread.body.data.notifications.every((n: { isRead: boolean }) => !n.isRead)).toBe(
        true,
      );
    });

    it('marks notifications read individually (idempotent, owner-only) and in bulk', async () => {
      const list = await api()
        .get('/api/v1/notifications?pageSize=100')
        .set('Authorization', ctx.author.auth);
      const first = list.body.data.notifications[0];
      const before = list.body.data.unreadCount;

      expect(
        (
          await api()
            .post(`/api/v1/notifications/${first.id}/read`)
            .set('Authorization', other.auth)
        ).status,
      ).toBe(404);
      const read = await api()
        .post(`/api/v1/notifications/${first.id}/read`)
        .set('Authorization', ctx.author.auth);
      expect(read.status).toBe(200);
      expect(read.body.data).toMatchObject({ id: first.id, isRead: true });
      expect(read.body.data.readAt).toBeTruthy();
      expect(
        (
          await api()
            .post(`/api/v1/notifications/${first.id}/read`)
            .set('Authorization', ctx.author.auth)
        ).status,
      ).toBe(200);
      expect(
        (
          await api()
            .get('/api/v1/notifications/unread-count')
            .set('Authorization', ctx.author.auth)
        ).body.data.unreadCount,
      ).toBe(before - 1);
      expect(
        (
          await api()
            .post('/api/v1/notifications/not-a-uuid/read')
            .set('Authorization', ctx.author.auth)
        ).status,
      ).toBe(400);

      const all = await api()
        .post('/api/v1/notifications/read-all')
        .set('Authorization', ctx.author.auth);
      expect(all.status).toBe(200);
      expect(all.body.data.updated).toBe(before - 1);
      expect(
        (
          await api()
            .get('/api/v1/notifications/unread-count')
            .set('Authorization', ctx.author.auth)
        ).body.data.unreadCount,
      ).toBe(0);
      // other users' state is untouched
      expect(
        (await api().get('/api/v1/notifications/unread-count').set('Authorization', ctx.admin.auth))
          .body.data.unreadCount,
      ).toBeGreaterThan(0);
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('audit-log viewer', () => {
    it('is restricted to administrators', async () => {
      for (const actor of [ctx.author, ctx.e1]) {
        expect(
          (await api().get('/api/v1/admin/audit-logs').set('Authorization', actor.auth)).status,
        ).toBe(403);
        expect(
          (await api().get('/api/v1/admin/audit-logs/facets').set('Authorization', actor.auth))
            .status,
        ).toBe(403);
      }
      expect((await api().get('/api/v1/admin/audit-logs')).status).toBe(401);
    });

    it('returns the trail newest-first with actor details and supports every documented filter', async () => {
      const get = (qs = '') =>
        api().get(`/api/v1/admin/audit-logs?${qs}`).set('Authorization', ctx.admin.auth);
      const all = await get('pageSize=200');
      expect(all.status).toBe(200);
      expect(all.body.meta.totalCount).toBeGreaterThan(30);
      const stamps = all.body.data.map((e: { timestamp: string }) => e.timestamp);
      expect([...stamps].sort().reverse()).toEqual(stamps);

      const decision = (await get('action=EDITORIAL_DECISION_RENDERED')).body.data;
      expect(decision.length).toBe(2);
      expect(decision[0]).toMatchObject({
        entityType: 'EditorialDecision',
        user: { email: ctx.admin.email, role: 'ADMIN' },
        userRole: 'ADMIN',
      });
      expect(decision[0].details).toHaveProperty('decisionType');

      const paperId = decision[0].details.paperId as string;
      const forPaper = (await get(`entityType=Paper&entityId=${paperId}&pageSize=200`)).body.data;
      expect(forPaper.length).toBeGreaterThanOrEqual(3);
      expect(forPaper.every((e: { entityId: string }) => e.entityId === paperId)).toBe(true);

      expect(
        (await get(`userId=${ctx.admin.id}&pageSize=200`)).body.data.every(
          (e: { user: { id: string } | null }) => e.user?.id === ctx.admin.id,
        ),
      ).toBe(true);
      expect(
        (await get('q=review_round&pageSize=200')).body.data.every((e: { action: string }) =>
          /review_round/i.test(e.action),
        ),
      ).toBe(true);

      const today = new Date().toISOString().slice(0, 10);
      expect((await get(`startDate=${today}&endDate=${today}`)).body.meta.totalCount).toBe(
        all.body.meta.totalCount,
      );
      expect((await get('endDate=2000-01-01')).body.data).toHaveLength(0);
      expect((await get('startDate=not-a-date')).status).toBe(400);
      expect((await get('userId=nope')).status).toBe(400);
      expect((await get('pageSize=1000')).status).toBe(400);

      const page = await get('pageSize=5&page=2');
      expect(page.body.data).toHaveLength(5);
      expect(page.body.meta).toMatchObject({ page: 2, pageSize: 5 });
    });

    it('offers facets for the filter controls', async () => {
      const res = await api()
        .get('/api/v1/admin/audit-logs/facets')
        .set('Authorization', ctx.admin.auth);
      expect(res.status).toBe(200);
      const actions = res.body.data.actions.map((a: { value: string }) => a.value);
      expect(actions).toEqual(
        expect.arrayContaining(['PAPER_SUBMITTED', 'REVIEW_SUBMITTED', 'PAPER_STATUS_CHANGED']),
      );
      expect(res.body.data.entityTypes.map((e: { value: string }) => e.value)).toEqual(
        expect.arrayContaining(['Paper', 'Review', 'ReviewAssignment']),
      );
    });

    it('exposes no way to modify history (API and database)', async () => {
      const entry = await prisma.auditLog.findFirstOrThrow();
      const verbs = {
        put: (url: string) => api().put(url),
        patch: (url: string) => api().patch(url),
        delete: (url: string) => api().delete(url),
      } as const;
      for (const method of ['put', 'patch', 'delete'] as const) {
        const res = await verbs[method](`/api/v1/admin/audit-logs/${entry.id}`)
          .set('Authorization', ctx.admin.auth)
          .send({});
        expect(res.status).toBe(404);
      }
      await expect(
        prisma.auditLog.update({ where: { id: entry.id }, data: { action: 'TAMPERED' } }),
      ).rejects.toThrow(/append-only/);
      await expect(prisma.auditLog.delete({ where: { id: entry.id } })).rejects.toThrow(
        /append-only/,
      );
    });
  });

  // -----------------------------------------------------------------------------------------
  describe('executive analytics', () => {
    it('is restricted to administrators', async () => {
      expect(
        (await api().get('/api/v1/admin/analytics/overview').set('Authorization', ctx.author.auth))
          .status,
      ).toBe(403);
      expect((await api().get('/api/v1/admin/analytics/overview')).status).toBe(401);
    });

    it('reports live queue sizes, reviewer workload, throughput and decision statistics', async () => {
      const res = await api()
        .get('/api/v1/admin/analytics/overview')
        .set('Authorization', ctx.admin.auth);
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.statusCounts).toMatchObject({
        ACCEPTED: 1,
        REJECTED: 1,
        DECISION_PENDING: 1,
        SUBMITTED: 1,
      });
      expect(d.queues).toMatchObject({
        decisionPending: 1,
        awaitingScreening: 1,
        acceptedAwaitingProduction: 1,
        inProduction: 0,
      });
      expect(d.reviewers).toMatchObject({
        totalEvaluators: 2,
        activeAssignments: 0,
        pendingInvitations: 0,
        overdueReviews: 0,
      });
      expect(d.throughput).toMatchObject({
        submittedLast30Days: 4,
        decisionsLast30Days: 2,
        publishedLast30Days: 0,
      });
      expect(d.acceptanceRate).toBe(50);
      expect(typeof d.avgDaysToFirstDecision).toBe('number');
      expect(d.avgDaysToFirstDecision).toBeGreaterThanOrEqual(0);
      expect(d.recentActivity.length).toBeLessThanOrEqual(10);
      expect(
        d.recentActivity.every(
          (e: { action: string }) =>
            !['MANUSCRIPT_DOWNLOADED', 'REVIEW_STARTED'].includes(e.action),
        ),
      ).toBe(true);
    });

    it('returns null statistics (not zero or NaN) on an empty journal', async () => {
      const { AnalyticsService } = await import('../src/modules/analytics/analytics.service.js');
      await resetDatabase();
      const empty = await AnalyticsService.overview();
      expect(empty.acceptanceRate).toBeNull();
      expect(empty.avgDaysToFirstDecision).toBeNull();
      expect(empty.statusCounts).toEqual({});
      expect(empty.queues.underReview).toBe(0);
    });
  });
});
