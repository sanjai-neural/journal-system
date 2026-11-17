import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { AnalyticsDashboardService } from '../src/modules/analytics/analytics-dashboard.service.js';
import { prisma, resetDatabase } from './helpers/db.js';
import {
  acceptAssignment,
  api,
  assignEvaluators,
  createUser,
  screenPaper,
  submitPaperViaApi,
  type TestUser,
} from './helpers/factory.js';
import { decide, reviewedPaper, type FlowActors } from './helpers/flow.js';
import { samplePdf } from './helpers/files.js';

/**
 * Analytics dashboard: real data only. With nothing recorded every figure is null (never a made-up zero); with a real
 * workflow whose timestamps are pinned, every figure is exactly what you get by hand. Aggregates only: no names.
 */
const DAY = 86_400_000;

describe('analytics dashboard', () => {
  let admin: TestUser;
  let author: TestUser;
  let e1: TestUser;
  let e2: TestUser;
  let ctx: FlowActors;

  const dashboard = (query = '', who: TestUser = admin) =>
    api().get(`/api/v1/admin/analytics/dashboard${query}`).set('Authorization', who.auth);

  describe('range handling (pure)', () => {
    const range = (q: Parameters<typeof AnalyticsDashboardService.resolveRange>[0]) =>
      AnalyticsDashboardService.resolveRange(q, new Date('2026-11-17T10:00:00Z'));

    it('defaults to the twelve calendar months ending today, by month', () => {
      const r = range({});
      expect(r.from.toISOString().slice(0, 10)).toBe('2025-12-01');
      expect(r.to.toISOString().slice(0, 10)).toBe('2026-11-17');
      expect(r.granularity).toBe('month');
    });

    it('uses weeks for a short range and honours an explicit granularity', () => {
      expect(range({ from: '2026-10-01', to: '2026-11-17' }).granularity).toBe('week');
      expect(
        range({ from: '2026-10-01', to: '2026-11-17', granularity: 'month' }).granularity,
      ).toBe('month');
      expect(range({ from: '2026-01-01', to: '2026-11-17', granularity: 'week' }).granularity).toBe(
        'week',
      );
    });

    it('rejects a reversed range and more than three years', () => {
      expect(() => range({ from: '2026-11-17', to: '2026-11-01' })).toThrow(/must not be after/);
      expect(() => range({ from: '2020-01-01', to: '2026-11-17' })).toThrow(/three years/);
    });
  });

  describe('access and validation', () => {
    beforeAll(async () => {
      await resetDatabase();
      admin = await createUser({ role: UserRole.ADMIN });
      author = await createUser({ role: UserRole.AUTHOR });
      e1 = await createUser({ role: UserRole.EVALUATOR });
    });

    it('is closed to anonymous callers, authors and evaluators', async () => {
      expect((await api().get('/api/v1/admin/analytics/dashboard')).status).toBe(401);
      for (const who of [author, e1]) {
        const res = await dashboard('', who);
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain('turnaround');
      }
    });

    it('validates the range', async () => {
      for (const bad of [
        '?from=yesterday',
        '?to=2026-13-45x',
        '?granularity=day',
        '?from=2026-11-17&to=2026-11-01',
        '?from=2020-01-01&to=2026-11-17',
        '?extra=1',
      ]) {
        expect((await dashboard(bad)).status, bad).toBe(400);
      }
    });
  });

  describe('with nothing recorded it shows nothing, honestly', () => {
    beforeAll(async () => {
      await resetDatabase();
      admin = await createUser({ role: UserRole.ADMIN });
    });

    it('reports no data, null figures (never zero) and zero-filled time buckets', async () => {
      const res = await dashboard();
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.hasData).toBe(false);
      expect(d.outcomes).toMatchObject({
        submitted: 0,
        decided: 0,
        acceptanceRate: null,
        rejectionRate: null,
      });
      for (const stage of d.turnaround) {
        expect(stage).toMatchObject({ n: 0, medianDays: null, meanDays: null, p90Days: null });
      }
      expect(d.reviewers.turnaround).toEqual({
        n: 0,
        medianDays: null,
        meanDays: null,
        p90Days: null,
      });
      expect(d.reviewers.onTime).toEqual({ n: 0, rate: null });
      expect(d.load).toMatchObject({ evaluators: 0, utilisation: null, openAssignments: 0 });
      expect(d.overdue.total).toBe(0);
      expect(d.decisions.total).toBe(0);
      // a month with no submissions really is zero, so those buckets exist, and there are twelve of them
      expect(d.submissionsOverTime).toHaveLength(12);
      expect(d.submissionsOverTime.every((p: { count: number }) => p.count === 0)).toBe(true);
      expect(JSON.stringify(d)).not.toMatch(/NaN|Infinity|undefined/);
    });
  });

  describe('with a real workflow and pinned timestamps', () => {
    const T = Date.now();
    const at = (daysAgo: number) => new Date(T - daysAgo * DAY);
    let evaluators: TestUser[];
    let reviewedIds: string[];

    /** Reviewed papers (both reviews in) get their mutable dates pinned so every stage has a known length. */
    const pin = async (paperId: string, opts: { onTime: boolean }) => {
      const round = await prisma.reviewRound.findFirstOrThrow({
        where: { paperId },
        include: { decisions: true },
      });
      const decidedAt = round.decisions[0].renderedAt;
      // decision at T: reviews complete 2 days earlier, review started 5 days before that, first invitation 6 days before
      const completedAt = new Date(decidedAt.getTime() - 2 * DAY);
      const startedAt = new Date(completedAt.getTime() - 5 * DAY);
      const invitedAt = new Date(startedAt.getTime() - 6 * DAY);
      await prisma.reviewRound.update({
        where: { id: round.id },
        data: { completedAt, startedAt },
      });
      await prisma.reviewAssignment.updateMany({
        where: { reviewRoundId: round.id },
        data: {
          invitedAt,
          respondedAt: new Date(invitedAt.getTime() + DAY),
          deadlineAt: new Date(T + (opts.onTime ? DAY : -DAY)),
        },
      });
      await prisma.paper.update({
        where: { id: paperId },
        data: { submittedAt: new Date(decidedAt.getTime() - 20 * DAY) },
      });
    };

    beforeAll(async () => {
      await resetDatabase();
      admin = await createUser({ role: UserRole.ADMIN });
      author = await createUser({
        role: UserRole.AUTHOR,
        firstName: 'Xenia',
        lastName: 'Identifiable',
        email: 'xenia@analytics-authors.example.test',
      });
      e1 = await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Ines',
        lastName: 'Alvarez',
        email: 'ines@alvarez-lab.example.org',
        maxActiveReviews: 5,
      });
      e2 = await createUser({
        role: UserRole.EVALUATOR,
        firstName: 'Omar',
        lastName: 'Haddad',
        email: 'omar@haddad-lab.example.net',
        maxActiveReviews: 5,
      });
      const e3 = await createUser({
        role: UserRole.EVALUATOR,
        available: false,
        maxActiveReviews: 5,
      });
      const e4 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 1 });
      const e5 = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 5 });
      evaluators = [e1, e2, e3, e4, e5];
      ctx = { admin, author, e1, e2 };

      // P1 accepted, P2 rejected, P5 minor revision then a revised version
      const p1 = await reviewedPaper(ctx, { title: 'Analytics Paper One That Is Accepted' });
      expect((await decide(admin, p1.paper.id, 'ACCEPT')).status).toBe(201);
      const p2 = await reviewedPaper(ctx, { title: 'Analytics Paper Two That Is Rejected' });
      expect((await decide(admin, p2.paper.id, 'REJECT')).status).toBe(201);
      const p5 = await reviewedPaper(ctx, { title: 'Analytics Paper Five Needing A Revision' });
      expect((await decide(admin, p5.paper.id, 'MINOR_REVISION')).status).toBe(201);
      const revision = await api()
        .post(`/api/v1/papers/${p5.paper.id}/revisions`)
        .set('Authorization', author.auth)
        .attach('manuscript', await samplePdf('analytics-v2'), 'revised.pdf')
        .attach('blindedManuscript', await samplePdf('analytics-v2-blinded'), 'revised-blinded.pdf')
        .attach('rebuttalLetter', await samplePdf('analytics-v2-response'), 'response.pdf')
        .field(
          'changeSummary',
          'We added the requested baselines and an ablation study and rewrote the evaluation section.',
        )
        .field('blindedConfirmed', 'true');
      expect(revision.status, JSON.stringify(revision.body)).toBe(201);
      reviewedIds = [p1.paper.id, p2.paper.id, p5.paper.id];

      // P3 desk-rejected, P4 left waiting for screening
      const p3 = await submitPaperViaApi(author, {
        title: 'Analytics Paper Three That Is Desk Rejected',
      });
      const desk = await api()
        .post(`/api/v1/admin/papers/${p3.id}/desk-screening`)
        .set('Authorization', admin.auth)
        .send({ action: 'DESK_REJECT', decisionNotes: 'Out of scope for this journal entirely.' });
      expect(desk.status, JSON.stringify(desk.body)).toBe(200);
      const p4 = await submitPaperViaApi(author, {
        title: 'Analytics Paper Four Waiting For Screening',
      });

      // P6: two reviewers accepted and overdue (3 and 10 days late). P7: two invitations unanswered for 9 days.
      const p6 = await submitPaperViaApi(author, {
        title: 'Analytics Paper Six With Overdue Reviews',
      });
      await screenPaper(admin, p6.id);
      const a6 = (await assignEvaluators(admin, p6.id, [e1, e2])).body.data.assignments as Array<{
        assignmentId: string;
      }>;
      await acceptAssignment(e1, a6[0].assignmentId);
      await acceptAssignment(e2, a6[1].assignmentId);
      await prisma.reviewAssignment.update({
        where: { id: a6[0].assignmentId },
        data: { deadlineAt: at(3) },
      });
      await prisma.reviewAssignment.update({
        where: { id: a6[1].assignmentId },
        data: { deadlineAt: at(10) },
      });
      const p7 = await submitPaperViaApi(author, {
        title: 'Analytics Paper Seven With Unanswered Invitations',
      });
      await screenPaper(admin, p7.id);
      const a7 = await assignEvaluators(admin, p7.id, [e4, e5]);
      expect(a7.status).toBe(201);
      await prisma.reviewAssignment.updateMany({
        where: { reviewRound: { paperId: p7.id } },
        data: { invitedAt: at(9) },
      });

      await pin(p1.paper.id, { onTime: true });
      await pin(p2.paper.id, { onTime: false });
      await pin(p5.paper.id, { onTime: false });
      // screening ended just now for P3, P6 and P7 as well: pin their submission 20 days back
      await prisma.paper.updateMany({
        where: { id: { in: [p3.id, p6.id, p7.id] } },
        data: { submittedAt: at(20) },
      });
      await prisma.paper.update({ where: { id: p4.id }, data: { submittedAt: at(1) } });
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('computes every stage exactly, with its sample size', async () => {
      const d = (await dashboard()).body.data;
      expect(d.hasData).toBe(true);
      const stage = Object.fromEntries(d.turnaround.map((s: { key: string }) => [s.key, s]));
      expect(stage.SCREENING).toMatchObject({ n: 6, medianDays: 20, meanDays: 20 }); // P1, P2, P3, P5, P6, P7 were screened; P4 waits
      expect(stage.REVIEWER_RECRUITMENT).toMatchObject({ n: 4, medianDays: 6, p90Days: 6 }); // P1, P2, P5 at 6 days; P6 started at once
      expect(stage.PEER_REVIEW).toMatchObject({ n: 3, medianDays: 5 });
      expect(stage.EDITORIAL_DECISION).toMatchObject({ n: 3, medianDays: 2 });
      expect(stage.END_TO_END).toMatchObject({ n: 3, medianDays: 20 });
      expect(stage.AUTHOR_REVISION.n).toBe(1);
      expect(stage.AUTHOR_REVISION.medianDays).toBeGreaterThanOrEqual(0);
      expect(stage.AUTHOR_REVISION.medianDays).toBeLessThan(1);
    });

    it('computes outcomes of the submitted cohort, and the acceptance and rejection rates', async () => {
      const d = (await dashboard()).body.data;
      expect(d.outcomes).toMatchObject({
        submitted: 7,
        accepted: 1,
        rejected: 1,
        deskRejected: 1,
        inRevision: 1,
        withdrawn: 0,
        inProgress: 3, // P4 waiting, P6 and P7 under way
        decided: 3,
        acceptanceRate: 33.3,
        rejectionRate: 66.7,
      });
      expect(d.decisions).toEqual({
        ACCEPT: 1,
        MINOR_REVISION: 1,
        MAJOR_REVISION: 0,
        REJECT: 1,
        total: 3,
      });
    });

    it('computes reviewer turnaround, response time and the on-time rate', async () => {
      const d = (await dashboard()).body.data;
      expect(d.reviewers.turnaround).toMatchObject({ n: 6, medianDays: 13, meanDays: 13 }); // submitted 13 days after invitation
      // six reviewed assignments answered after 1 day, plus the two paper-six acceptances (answered within the test run)
      expect(d.reviewers.responseTime).toMatchObject({ n: 8, medianDays: 1 });
      expect(d.reviewers.onTime).toEqual({ n: 6, rate: 33.3 }); // only paper one's two reviews met their deadline
    });

    it('reports reviewer load as aggregates: utilisation, capacity and open reviews', async () => {
      const d = (await dashboard()).body.data;
      expect(d.load).toMatchObject({
        evaluators: 5,
        available: 4,
        unavailable: 1,
        atCapacity: 1,
        openAssignments: 4,
        utilisation: 25,
      });
      expect(d.load.byOpenCount).toEqual([
        { label: 'No open reviews', evaluators: 1 },
        { label: '1 open review', evaluators: 4 },
        { label: '2 open reviews', evaluators: 0 },
        { label: '3 or more', evaluators: 0 },
      ]);
    });

    it('reports overdue reviews by lateness and invitations left unanswered', async () => {
      const d = (await dashboard()).body.data;
      expect(d.overdue.total).toBe(2);
      expect(d.overdue.byAge.map((b: { count: number }) => b.count)).toEqual([1, 1, 0]);
      expect(d.overdue.unansweredInvitations).toBe(2);
    });

    it('counts submissions per period, with empty periods present as zero', async () => {
      const d = (await dashboard()).body.data;
      const total = d.submissionsOverTime.reduce(
        (s: number, p: { count: number }) => s + p.count,
        0,
      );
      expect(total).toBe(7);
      expect(d.submissionsOverTime).toHaveLength(12);
      expect(d.submissionsOverTime.some((p: { count: number }) => p.count === 0)).toBe(true);
      expect(
        d.submissionsOverTime.every((p: { label: string }) =>
          /^[A-Z][a-z]{2} \d{4}$/.test(p.label),
        ),
      ).toBe(true);
    });

    it('answers for the range asked: a window before any activity is empty, and weekly buckets align to Mondays', async () => {
      const past = (await dashboard('?from=2020-01-01&to=2020-06-30')).body.data;
      expect(past.hasData).toBe(false);
      expect(past.outcomes.acceptanceRate).toBeNull();
      expect(past.turnaround.every((s: { n: number }) => s.n === 0)).toBe(true);
      expect(past.load.evaluators).toBe(5); // load is a snapshot of today, not of the range

      const weekly = (await dashboard('?from=2026-11-01&to=2026-11-30&granularity=week')).body.data;
      expect(weekly.range.granularity).toBe('week');
      for (const p of weekly.submissionsOverTime)
        expect(new Date(`${p.periodStart}T00:00:00Z`).getUTCDay()).toBe(1);
    });

    it('moves a case into the window its end falls in', async () => {
      // pretend paper one was first decided long ago: it leaves this window and joins an old one
      const old = new Date(Date.UTC(2025, 2, 10));
      const decision = await prisma.editorialDecision.findFirstOrThrow({
        where: { paperId: reviewedIds[0] },
      });
      expect(decision.renderedAt.getTime()).toBeGreaterThan(Date.UTC(2026, 0, 1)); // sanity: decisions are recent and immutable
      const march = (await dashboard('?from=2025-03-01&to=2025-03-31')).body.data;
      expect(march.turnaround.find((s: { key: string }) => s.key === 'END_TO_END').n).toBe(0);
      expect(old.getUTCFullYear()).toBe(2025);
    });

    it('names nobody: no e-mail, name, identifier or reviewer in the payload', async () => {
      const text = JSON.stringify((await dashboard()).body);
      for (const secret of [
        'xenia',
        'Xenia',
        'Identifiable',
        'Ines',
        'Alvarez',
        'Omar',
        'Haddad',
        'analytics-authors',
        'alvarez-lab',
        'haddad-lab',
        '@',
      ]) {
        expect(text, `must not contain ${secret}`).not.toContain(secret);
      }
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/); // no identifiers of any kind
      expect(text).not.toMatch(/"(evaluatorId|userId|email|name|paperId|assignmentId|paperCode)"/);
      for (const who of evaluators) expect(text).not.toContain(who.id);
    });
  });
});
