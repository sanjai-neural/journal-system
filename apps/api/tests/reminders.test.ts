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
import { AuditService } from '../src/modules/audit/audit.service.js';

/** Resolves externally — lets a test hold one side of a real race open while it inspects the other. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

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

  describe('AuditService.claim is atomic under a real, deterministic race (not just app-level timing)', () => {
    // A previous version of this file raced two full ReminderService.runSweep() calls against each other
    // with Promise.all and asserted only one send. On this machine's local Postgres that never actually
    // overlapped — tested directly (temporarily reverting AuditService.claim to the old findFirst-then-
    // create check), and both tests passed 5/5 runs with the bug fully present. The tests below instead
    // hold a real, uncommitted database transaction open and force the second claim to contend with it, so
    // the outcome does not depend on how fast either call happens to run.

    it('a second claim for the same key blocks on the first, uncommitted one, then loses once it commits', async () => {
      const entityId = 'claim-race-commit';
      const key = {
        userRole: 'SYSTEM',
        action: 'REVIEW_REMINDER_SENT',
        entityType: 'ReviewAssignment',
      };
      const release = deferred<void>();
      let aWon: boolean | undefined;
      let bWon: boolean | undefined;

      const txA = prisma.$transaction(async (tx) => {
        aWon = await AuditService.claim(tx, { ...key, entityId });
        await release.promise; // hold the row's lock open until the test says to let go
      });
      await new Promise((r) => setTimeout(r, 50)); // let A's INSERT actually reach Postgres first

      const txB = prisma.$transaction(async (tx) => {
        bWon = await AuditService.claim(tx, { ...key, entityId });
      });
      await new Promise((r) => setTimeout(r, 200));
      expect(bWon).toBeUndefined(); // still genuinely blocked on A's open transaction, not just slow

      release.resolve();
      await Promise.all([txA, txB]);

      expect(aWon).toBe(true);
      expect(bWon).toBe(false);
      expect(await prisma.auditLog.count({ where: { action: key.action, entityId } })).toBe(1);
    });

    it('if the first claim rolls back instead, the second one is free to win', async () => {
      const entityId = 'claim-race-rollback';
      const key = {
        userRole: 'SYSTEM',
        action: 'REVIEW_REMINDER_SENT',
        entityType: 'ReviewAssignment',
      };
      const release = deferred<void>();
      let aWon: boolean | undefined;

      const txA = prisma
        .$transaction(async (tx) => {
          aWon = await AuditService.claim(tx, { ...key, entityId });
          await release.promise;
          throw new Error('deliberate rollback for this test');
        })
        .catch(() => undefined); // the deliberate throw rejects $transaction itself; expected, not a failure
      await new Promise((r) => setTimeout(r, 50));

      const txB = prisma.$transaction(async (tx) => AuditService.claim(tx, { ...key, entityId }));
      await new Promise((r) => setTimeout(r, 200));

      release.resolve();
      await txA;
      const bWon = await txB;

      expect(aWon).toBe(true); // A's own insert succeeded, before it chose to roll back
      expect(bWon).toBe(true); // A's row never committed, so B's claim on the same key is free to win
      expect(await prisma.auditLog.count({ where: { action: key.action, entityId } })).toBe(1);
    });
  });

  it('a send that throws is claimed once, logged, and never retried (documented at-most-once policy)', async () => {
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

  it('a send that resolves {success:false} (the real provider-failure shape, not a throw) is also claimed once, logged, and never retried', async () => {
    // email.service.ts's sendMail never actually throws on a real provider failure — it always resolves
    // {success:false, error}. The test above only covers the throw path (the old, already-working catch
    // block); this is the path assignments.service.ts's `if (!sent.success)` line exists for.
    const { ids } = await invitedPaper();
    await prisma.invitationToken.updateMany({
      where: { assignmentId: ids[0] },
      data: { expiresAt: new Date(Date.now() + 1.5 * day) },
    });
    outbox.clear();

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const send = vi
      .spyOn(emailService, 'sendMail')
      .mockResolvedValue({ success: false, error: 'Provider refused the message.' });
    const first = await ReminderService.runSweep();

    expect(first.invitationReminders).toBe(1);
    expect(outbox.to(ctx.e1.email)).toHaveLength(0);
    expect(errorSpy).toHaveBeenCalledWith(
      'Reminder email failed:',
      'Provider refused the message.',
    );
    await expect(
      prisma.auditLog.findFirstOrThrow({
        where: { action: 'REVIEW_REMINDER_SENT', entityId: ids[0] },
      }),
    ).resolves.toBeTruthy();
    send.mockRestore();
    errorSpy.mockRestore();

    const second = await ReminderService.runSweep();
    expect(second.invitationReminders).toBe(0);
    expect(outbox.to(ctx.e1.email)).toHaveLength(0);
  });
});
