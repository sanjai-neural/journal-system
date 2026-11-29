import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AssignmentStatus, PaperStatus, UserRole } from '@prisma/client';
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
import { ReminderService } from '../src/modules/notifications/reminder.service.js';
import { emailService } from '../src/services/email/email.service.js';

const day = 24 * 60 * 60 * 1000;

describe('Deadline & invitation reminder sweeps (Phase 9)', () => {
  let ctx: FlowActors;

  beforeAll(async () => {
    await resetDatabase();
    ctx = {
      admin: await createUser({ role: UserRole.ADMIN }),
      author: await createUser({ role: UserRole.AUTHOR }),
      e1: await createUser({
        role: UserRole.EVALUATOR,
        maxActiveReviews: 100,
        email: 'rem1@rem-one.org',
      }),
      e2: await createUser({
        role: UserRole.EVALUATOR,
        maxActiveReviews: 100,
        email: 'rem2@rem-two.org',
      }),
    };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const invitedPaper = async () => {
    const paper = await submitPaperViaApi(ctx.author);
    await screenPaper(ctx.admin, paper.id);
    const res = await assignEvaluators(ctx.admin, paper.id, [ctx.e1, ctx.e2]);
    return {
      paper,
      ids: (res.body.data.assignments as Array<{ assignmentId: string }>).map(
        (a) => a.assignmentId,
      ),
    };
  };

  it('is restricted to administrators when triggered manually', async () => {
    expect(
      (
        await api()
          .post('/api/v1/admin/maintenance/run-reminders')
          .set('Authorization', ctx.author.auth)
      ).status,
    ).toBe(403);
    expect((await api().post('/api/v1/admin/maintenance/run-reminders')).status).toBe(401);
  });

  it('does nothing when nothing is due', async () => {
    await invitedPaper(); // fresh 7-day invitation window, 21-day deadline
    const res = await api()
      .post('/api/v1/admin/maintenance/run-reminders')
      .set('Authorization', ctx.admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      invitationReminders: 0,
      reviewReminders: 0,
      overdueNotices: 0,
      expiredInvitations: 0,
      revisionReminders: 0,
    });
  });

  it('reminds evaluators shortly before an invitation window closes — exactly once', async () => {
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: { in: ids } },
      data: { expiresAt: new Date(Date.now() + 1.5 * day) },
    });
    outbox.clear();

    const first = await ReminderService.runSweep();
    expect(first.invitationReminders).toBe(2);
    expect(
      outbox
        .to(ctx.e1.email)
        .some((m) => /Reminder/.test(m.subject) && /invitation/i.test(m.subject)),
    ).toBe(true);
    expect(
      await prisma.notification.count({
        where: { userId: ctx.e1.id, type: 'ASSIGNMENT_REMINDER' },
      }),
    ).toBeGreaterThanOrEqual(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'REVIEW_REMINDER_SENT', entityId: ids[0] },
    });
    expect(audit.userRole).toBe('SYSTEM');
    expect(audit.details).toMatchObject({ kind: 'INVITATION', automated: true });

    const second = await ReminderService.runSweep();
    expect(second.invitationReminders).toBe(0); // idempotent
  });

  it('alerts editors once when an invitation lapsed without a response', async () => {
    const { paper, ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: ids[0] },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const before = await prisma.notification.count({
      where: { userId: ctx.admin.id, title: 'Review invitation expired' },
    });

    const first = await ReminderService.runSweep();
    expect(first.expiredInvitations).toBe(1);
    const notice = await prisma.notification.findFirstOrThrow({
      where: { userId: ctx.admin.id, title: 'Review invitation expired' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice.actionUrl).toBe(`/admin/papers/${paper.id}`);
    expect(
      await prisma.notification.count({
        where: { userId: ctx.admin.id, title: 'Review invitation expired' },
      }),
    ).toBe(before + 1);
    expect((await ReminderService.runSweep()).expiredInvitations).toBe(0);
  });

  it('reminds about running reviews before the deadline and flags overdue ones once', async () => {
    const { paper, ids } = await invitedPaper();
    await acceptAssignment(ctx.e1, ids[0]);
    await acceptAssignment(ctx.e2, ids[1]);
    expect((await prisma.paper.findUniqueOrThrow({ where: { id: paper.id } })).status).toBe(
      PaperStatus.UNDER_REVIEW,
    );

    await prisma.reviewAssignment.update({
      where: { id: ids[0] },
      data: { deadlineAt: new Date(Date.now() + 1 * day) },
    });
    await prisma.reviewAssignment.update({
      where: { id: ids[1] },
      data: { deadlineAt: new Date(Date.now() - 1 * day) },
    });
    outbox.clear();

    const first = await ReminderService.runSweep();
    expect(first.reviewReminders).toBe(1);
    expect(first.overdueNotices).toBe(1);
    expect(outbox.to(ctx.e1.email).some((m) => /due soon/i.test(m.subject))).toBe(true);
    expect(
      await prisma.notification.count({ where: { userId: ctx.admin.id, title: 'Review overdue' } }),
    ).toBeGreaterThanOrEqual(1);

    // the dashboard of the late evaluator reports the overdue review
    const dash = await api().get('/api/v1/evaluator/dashboard').set('Authorization', ctx.e2.auth);
    expect(dash.body.data.overdueReviews).toBeGreaterThanOrEqual(1);

    const second = await ReminderService.runSweep();
    expect(second).toMatchObject({ reviewReminders: 0, overdueNotices: 0 });

    // finishing the review stops further attention
    await prisma.reviewAssignment.update({
      where: { id: ids[1] },
      data: { status: AssignmentStatus.SUBMITTED },
    });
  });

  it('skips manuscripts under a withdrawal request', async () => {
    const { paper, ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: { in: ids } },
      data: { expiresAt: new Date(Date.now() + 1 * day) },
    });
    await prisma.paper.update({
      where: { id: paper.id },
      data: { status: PaperStatus.WITHDRAWAL_REQUESTED },
    });
    expect((await ReminderService.runSweep()).invitationReminders).toBe(0);
  });

  it('reminds authors whose revision is nearly due (once)', async () => {
    const { paper } = await reviewedPaper(ctx);
    await decide(ctx.admin, paper.id, 'MINOR_REVISION', { revisionDeadlineDays: 1 });
    const first = await ReminderService.runSweep();
    expect(first.revisionReminders).toBe(1);
    const notice = await prisma.notification.findFirstOrThrow({
      where: { userId: ctx.author.id, title: 'Revision deadline approaching' },
    });
    expect(notice.actionUrl).toBe(`/author/papers/${paper.id}`);
    expect((await ReminderService.runSweep()).revisionReminders).toBe(0);
  });

  it('manual admin trigger returns the sweep counts', async () => {
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: { in: ids } },
      data: { expiresAt: new Date(Date.now() + 1 * day) },
    });
    const res = await api()
      .post('/api/v1/admin/maintenance/run-reminders')
      .set('Authorization', ctx.admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.invitationReminders).toBe(2);
  });

  it('two sweeps racing for the same assignment never both send — the claim is atomic', async () => {
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: { in: ids } },
      data: { expiresAt: new Date(Date.now() + 1.5 * day) },
    });
    outbox.clear();

    const [first, second] = await Promise.all([
      ReminderService.runSweep(),
      ReminderService.runSweep(),
    ]);
    // Exactly 2 assignments were due; across both concurrent sweeps, exactly 2 reminders were sent in
    // total (whichever sweep's claim won each assignment) — never 4.
    expect(first.invitationReminders + second.invitationReminders).toBe(2);
    expect(outbox.to(ctx.e1.email)).toHaveLength(1);
    expect(outbox.to(ctx.e2.email)).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: { action: 'REVIEW_REMINDER_SENT', entityId: { in: ids } },
      }),
    ).toBe(2);
  });

  it('the scheduled timer and a manual admin run racing for the same assignment never both send', async () => {
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: { in: ids } },
      data: { expiresAt: new Date(Date.now() + 1.5 * day) },
    });
    outbox.clear();

    const [timerResult, manualResult] = await Promise.all([
      ReminderService.runSweep(), // stands in for the scheduler.ts timer, which calls the same function
      api().post('/api/v1/admin/maintenance/run-reminders').set('Authorization', ctx.admin.auth),
    ]);
    expect(timerResult.invitationReminders + manualResult.body.data.invitationReminders).toBe(2);
    expect(outbox.to(ctx.e1.email)).toHaveLength(1);
    expect(outbox.to(ctx.e2.email)).toHaveLength(1);
  });

  it('a failed send is claimed once, logged, and never retried (documented at-most-once policy)', async () => {
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: ids[0] },
      data: { expiresAt: new Date(Date.now() + 1.5 * day) },
    });
    outbox.clear();

    const send = vi
      .spyOn(emailService, 'sendMail')
      .mockRejectedValue(new Error('SMTP connection refused'));
    const first = await ReminderService.runSweep();
    // The claim (audit log + in-app notification) still committed — only the e-mail leg failed.
    expect(first.invitationReminders).toBe(1);
    expect(outbox.to(ctx.e1.email)).toHaveLength(0);
    await expect(
      prisma.auditLog.findFirstOrThrow({
        where: { action: 'REVIEW_REMINDER_SENT', entityId: ids[0] },
      }),
    ).resolves.toBeTruthy();
    send.mockRestore();

    // A later sweep does NOT retry it: the claim is permanent once committed, exactly like the
    // release-e-mail outbox's own "can be lost, never doubled" tradeoff (docs/DATABASE_DESIGN.md §4.22).
    const second = await ReminderService.runSweep();
    expect(second.invitationReminders).toBe(0);
    expect(outbox.to(ctx.e1.email)).toHaveLength(0);
  });
});
