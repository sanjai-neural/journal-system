import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssignmentStatus, UserRole } from '@prisma/client';
import { env } from '../src/config/env.js';
import { ReminderService } from '../src/modules/notifications/reminder.service.js';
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

/**
 * Evaluator self-service: profile, availability, workload and the personal deadline-reminder preference (Phase D1).
 * Double-blind is absolute: none of these responses may carry anything about a manuscript's authors or about the
 * other evaluators.
 */
const day = 24 * 60 * 60 * 1000;
const AUTHOR_FIRST = 'Xenia';
const AUTHOR_LAST = 'Identifiable';
const AUTHOR_AFFILIATION = 'Secret Author Institute of Technology';

describe('evaluator profile, availability and workload', () => {
  let admin: TestUser;
  let author: TestUser;
  let me: TestUser;
  let colleague: TestUser;

  const get = (path: string, as: TestUser) =>
    api().get(`/api/v1/evaluator${path}`).set('Authorization', as.auth);
  const patch = (body: unknown, as: TestUser = me) =>
    api()
      .patch('/api/v1/evaluator/profile')
      .set('Authorization', as.auth)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send(body as object);

  beforeAll(async () => {
    await resetDatabase();
    admin = await createUser({ role: UserRole.ADMIN });
    author = await createUser({
      role: UserRole.AUTHOR,
      firstName: AUTHOR_FIRST,
      lastName: AUTHOR_LAST,
      affiliation: AUTHOR_AFFILIATION,
      email: 'xenia@author-secret.example.test',
    });
    me = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Ines',
      lastName: 'Alvarez',
      maxActiveReviews: 3,
      discipline: 'Physics',
    });
    colleague = await createUser({
      role: UserRole.EVALUATOR,
      firstName: 'Omar',
      lastName: 'Haddad',
      maxActiveReviews: 50,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('access', () => {
    it('is closed to anonymous callers, authors and administrators', async () => {
      for (const path of ['/profile', '/workload']) {
        expect((await api().get(`/api/v1/evaluator${path}`)).status).toBe(401);
        expect((await get(path, author)).status).toBe(403);
        expect((await get(path, admin)).status).toBe(403);
      }
      expect((await patch({ isAvailable: false }, author)).status).toBe(403);
      expect((await patch({ isAvailable: false }, admin)).status).toBe(403);
    });
  });

  describe('profile', () => {
    it('shows the evaluator their own profile, capacity and effective reminder lead time', async () => {
      const res = await get('/profile', me);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        email: me.email,
        firstName: 'Ines',
        lastName: 'Alvarez',
        discipline: 'Physics',
        isAvailable: true,
        maxActiveReviews: 3,
        reminderLeadDays: null,
        effectiveReminderLeadDays: env.REMINDER_LEAD_DAYS,
      });
      expect(JSON.stringify(res.body)).not.toContain('Omar'); // never anyone else
    });

    it('updates editable fields, de-duplicates specializations, treats a blank ORCID as none, strips markup and audits the change', async () => {
      const res = await patch({
        affiliation: 'University <b>of</b> Testing',
        department: 'Optics Group',
        country: 'Spain',
        orcid: '0000-0002-1825-0097',
        discipline: 'Applied Physics',
        specializations: ['Lasers', 'lasers', ' Quantum Optics ', 'Photonics'],
      });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        department: 'Optics Group',
        country: 'Spain',
        orcid: '0000-0002-1825-0097',
        discipline: 'Applied Physics',
        specializations: ['Lasers', 'Quantum Optics', 'Photonics'],
      });
      expect(res.body.data.affiliation).not.toMatch(/<\/?[a-z]/i);

      const blank = await patch({ orcid: '  ' });
      expect(blank.body.data.orcid).toBeNull();

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'EVALUATOR_PROFILE_UPDATED', userId: me.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.userRole).toBe('EVALUATOR');
      expect((audit.details as { fields: string[] }).fields).toEqual(
        expect.arrayContaining(['affiliation', 'discipline', 'specializations']),
      );
      expect(JSON.stringify(audit.details)).not.toContain('0000-0002-1825-0097'); // values are not copied into the log
    });

    it('rejects fields the evaluator must not control (identity, capacity, role), unknown fields, malformed values and empty updates', async () => {
      for (const body of [
        { maxActiveReviews: 500 },
        { email: 'new@elsewhere.example.test' },
        { role: 'ADMIN' },
        { firstName: 'Renamed' },
        { orcid: '1234' },
        { specializations: Array.from({ length: 16 }, (_, i) => `field ${i}`) },
        { specializations: ['x'] },
        { reminderLeadDays: 0 },
        { reminderLeadDays: 15 },
        { reminderLeadDays: 2.5 },
        { isAvailable: 'yes' },
        {},
      ]) {
        const res = await patch(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      const unchanged = await get('/profile', me);
      expect(unchanged.body.data.maxActiveReviews).toBe(3);
      expect(unchanged.body.data.email).toBe(me.email);
    });

    it('requires the anti-CSRF safeguard on the write', async () => {
      const res = await api()
        .patch('/api/v1/evaluator/profile')
        .set('Authorization', me.auth)
        .set('Origin', 'https://evil.example')
        .set('Content-Type', 'text/plain')
        .send('{"isAvailable":false}');
      expect([400, 403]).toContain(res.status);
      expect((await get('/profile', me)).body.data.isAvailable).toBe(true);
    });
  });

  describe('availability', () => {
    it('an evaluator who switches themselves off cannot be assigned, and can switch back on', async () => {
      const paper = await submitPaperViaApi(author, {
        title: 'A Paper Used To Test Evaluator Availability',
      });
      await screenPaper(admin, paper.id);

      expect((await patch({ isAvailable: false })).body.data.isAvailable).toBe(false);
      const blocked = await assignEvaluators(admin, paper.id, [me, colleague]);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('EVALUATOR_UNAVAILABLE');

      expect((await patch({ isAvailable: true })).body.data.isAvailable).toBe(true);
      const allowed = await assignEvaluators(admin, paper.id, [me, colleague]);
      expect(allowed.status).toBe(201);
    });
  });

  describe('workload', () => {
    it('lists open assignments by deadline with capacity, excludes finished ones, and flags an overdue running review', async () => {
      const paper = await submitPaperViaApi(author, {
        title: 'A Paper Used To Test The Evaluator Workload View',
      });
      await screenPaper(admin, paper.id);
      const assigned = await assignEvaluators(admin, paper.id, [me, colleague]);
      const myAssignment = (
        assigned.body.data.assignments as Array<{ assignmentId: string; evaluatorId?: string }>
      )[0].assignmentId;

      const own = await prisma.reviewAssignment.findMany({ where: { evaluatorId: me.id } });
      const before = await get('/workload', me);
      expect(before.status).toBe(200);
      const openCount = own.filter((a) =>
        (['INVITED', 'ACCEPTED', 'IN_PROGRESS'] as AssignmentStatus[]).includes(a.status),
      ).length;
      expect(before.body.data.capacity).toEqual({
        max: 3,
        used: openCount,
        remaining: 3 - openCount,
      });
      expect(before.body.data.assignments.map((a: { deadlineAt: string }) => a.deadlineAt)).toEqual(
        [...before.body.data.assignments.map((a: { deadlineAt: string }) => a.deadlineAt)].sort(),
      );

      // accept, then push the deadline into the past: the running review is overdue
      const mine = own.find((a) => a.id === myAssignment) ?? own[0];
      await acceptAssignment(me, mine.id);
      await prisma.reviewAssignment.update({
        where: { id: mine.id },
        data: { deadlineAt: new Date(Date.now() - 2 * day) },
      });
      const overdue = await get('/workload', me);
      const item = overdue.body.data.assignments.find(
        (a: { assignmentId: string }) => a.assignmentId === mine.id,
      );
      expect(item).toMatchObject({ assignmentStatus: 'ACCEPTED', isOverdue: true });
      expect(item.daysLeft).toBeLessThanOrEqual(-1);

      // a declined / cancelled / submitted assignment no longer counts
      await prisma.reviewAssignment.update({
        where: { id: mine.id },
        data: { status: AssignmentStatus.CANCELLED },
      });
      const after = await get('/workload', me);
      expect(
        after.body.data.assignments.some(
          (a: { assignmentId: string }) => a.assignmentId === mine.id,
        ),
      ).toBe(false);
    });
  });

  describe('double-blind: nothing about authors or other evaluators leaks', () => {
    it('keeps every self-service response free of author identity, e-mail, affiliation and of the other evaluator', async () => {
      const responses = [
        await get('/profile', me),
        await get('/workload', me),
        await patch({ discipline: 'Applied Physics' }),
      ];
      for (const res of responses) {
        expect(res.status).toBe(200);
        const text = JSON.stringify(res.body);
        for (const secret of [
          AUTHOR_FIRST,
          AUTHOR_LAST,
          AUTHOR_AFFILIATION,
          'author-secret',
          'Haddad',
          'Omar',
          colleague.email,
        ]) {
          expect(text, `must not contain ${secret}`).not.toContain(secret);
        }
        expect(text).not.toMatch(
          /"(authors?|submittingUser|evaluatorId|peer|slotNumber|storageKey|FileKey)"/i,
        );
      }
    });
  });

  describe('personal deadline reminders', () => {
    const runningReview = async (deadlineInDays: number, leadDays: number | null) => {
      const paper = await submitPaperViaApi(author, {
        title: `Reminder Preference Paper ${deadlineInDays}-${leadDays}`,
      });
      await screenPaper(admin, paper.id);
      const reviewer = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 });
      const other = await createUser({ role: UserRole.EVALUATOR, maxActiveReviews: 50 });
      const res = await assignEvaluators(admin, paper.id, [reviewer, other]);
      const ids = (res.body.data.assignments as Array<{ assignmentId: string }>).map(
        (a) => a.assignmentId,
      );
      await acceptAssignment(reviewer, ids[0]);
      await acceptAssignment(other, ids[1]);
      await prisma.evaluatorExpertise.update({
        where: { userId: reviewer.id },
        data: { reminderLeadDays: leadDays },
      });
      await prisma.reviewAssignment.update({
        where: { id: ids[0] },
        data: { deadlineAt: new Date(Date.now() + deadlineInDays * day) },
      });
      // the second evaluator keeps a far deadline so it never interferes
      await prisma.reviewAssignment.update({
        where: { id: ids[1] },
        data: { deadlineAt: new Date(Date.now() + 60 * day) },
      });
      return ids[0];
    };
    const reminded = (assignmentId: string) =>
      prisma.auditLog.count({ where: { action: 'REVIEW_REMINDER_SENT', entityId: assignmentId } });

    it('an evaluator who asked for 1 day is not reminded 2 days before the deadline; one who asked for 5 days is', async () => {
      const late = await runningReview(2, 1);
      const early = await runningReview(2, 5);
      await ReminderService.runSweep();
      expect(await reminded(late)).toBe(0);
      expect(await reminded(early)).toBe(1);
    });

    it('without a preference the journal default applies', async () => {
      const inside = await runningReview(Math.max(1, env.REMINDER_LEAD_DAYS - 1), null);
      const outside = await runningReview(env.REMINDER_LEAD_DAYS + 5, null);
      await ReminderService.runSweep();
      expect(await reminded(inside)).toBe(1);
      expect(await reminded(outside)).toBe(0);
    });

    it('the stored preference is bounded by the database as well as by the API', async () => {
      await expect(
        prisma.evaluatorExpertise.update({
          where: { userId: me.id },
          data: { reminderLeadDays: 99 },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.evaluatorExpertise.update({
          where: { userId: me.id },
          data: { reminderLeadDays: 0 },
        }),
      ).rejects.toThrow();
    });
  });
});
