import { IssueStatus, NotificationType, type Prisma } from '@prisma/client';
import { prisma } from '../db/client.js';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { errorMessage } from '../utils/error-message.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { NotificationService } from '../modules/notifications/notification.service.js';
import { lockIssue, type LockedIssue } from '../modules/archive/common.js';
import {
  deliverReleaseEmails,
  ReleaseBlockedError,
  releaseLockedIssue,
} from '../modules/archive/release.service.js';
import { PaymentsService } from '../modules/payments/payments.service.js';
import { recoverStuckConferenceDecisionEmails } from '../modules/conferences/conference-release-email.service.js';

/**
 * Releases SCHEDULED issues whose time has come. A small in-process job: it runs once at start-up (to catch up after
 * downtime) and then every RELEASE_SWEEP_INTERVAL_SECONDS.
 *
 * Several API instances may run it at the same time: each due issue is claimed with FOR UPDATE SKIP LOCKED inside the
 * transaction that releases it, so exactly one instance releases it. An issue the release gate refuses goes back to OPEN
 * with the reasons, and administrators are told: it is never retried in a loop. An unexpected error leaves it scheduled
 * for the next run, at most MAX_ATTEMPTS times.
 */
export const MAX_ATTEMPTS = 5;
export type Clock = () => Date;

export interface SweepResult {
  released: string[];
  /** Taken off the schedule with a reason. */
  failed: string[];
  /** Left scheduled after an unexpected error. */
  errored: string[];
  emails: { sent: number; failed: number };
  /** Conference decision outbox: stuck rows recovered (claim cleared), then every PENDING row attempted
   * (close-out item 2) — the same cheap piggy-back on this sweep's own timer as `emails` above. */
  conferenceEmails: { recovered: number; sent: number; failed: number };
}

/** Back to OPEN with the reason on show; recorded, and every administrator is told. */
async function giveUp(tx: Prisma.TransactionClient, issue: LockedIssue, reason: string, now: Date) {
  const label = `Volume ${issue.volume.number}, Issue ${issue.number}`;
  await tx.issue.update({
    where: { id: issue.id },
    data: {
      status: IssueStatus.OPEN,
      scheduledReleaseAt: null,
      releaseFailureReason: reason.slice(0, 4000),
      releaseFailedAt: now,
      releaseAttempts: 0,
      version: { increment: 1 },
    },
  });
  await AuditService.record(tx, {
    userId: null,
    userRole: 'SYSTEM',
    action: 'ISSUE_SCHEDULED_RELEASE_FAILED',
    entityType: 'Issue',
    entityId: issue.id,
    details: {
      volume: issue.volume.number,
      issue: issue.number,
      scheduledReleaseAt: issue.scheduledReleaseAt?.toISOString() ?? null,
      reason: reason.slice(0, 4000),
    },
  });
  await NotificationService.notifyAdmins(tx, {
    type: NotificationType.ARCHIVE_UPDATE,
    title: 'A scheduled issue was not released',
    message: `${label} was not released: ${reason}`.slice(0, 1000),
    actionUrl: `/admin/archive/issues/${issue.id}`,
  });
}

/** Claims and handles one due issue, or returns null when there is none left. */
async function releaseOne(
  now: Date,
  skip: string[],
  claimed: { id: string | null },
): Promise<'released' | 'failed' | null> {
  return prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Issue"
        WHERE "status" = 'SCHEDULED' AND "scheduledReleaseAt" <= ${now} AND NOT ("id" = ANY(${skip}))
        ORDER BY "scheduledReleaseAt", "id"
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return null;
      claimed.id = rows[0].id;
      const issue = await lockIssue(tx, rows[0].id);
      try {
        // the gate is run again at release time: things may have changed since the issue was scheduled
        await releaseLockedIssue(tx, issue, { id: null, role: 'SYSTEM' }, now);
        return 'released';
      } catch (error) {
        if (!(error instanceof ReleaseBlockedError)) throw error;
        // the gate refuses before anything is written, so this transaction can still record why
        await giveUp(tx, issue, error.blockers.map((b) => b.message).join(' '), now);
        return 'failed';
      }
    },
    { timeout: 60_000 },
  );
}

/** Counts an unexpected error; after MAX_ATTEMPTS the issue is taken off the schedule. */
async function countFailure(issueId: string, error: unknown, now: Date): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const issue = await lockIssue(tx, issueId);
    if (issue.status !== IssueStatus.SCHEDULED) return false;
    if (issue.releaseAttempts + 1 < MAX_ATTEMPTS) {
      await tx.issue.update({
        where: { id: issueId },
        data: { releaseAttempts: { increment: 1 } },
      });
      return false;
    }
    await giveUp(
      tx,
      issue,
      `The release failed ${MAX_ATTEMPTS} times with an unexpected error (${errorMessage(error).slice(0, 300)}). Check the server log, then release or schedule it again.`,
      now,
    );
    return true;
  });
}

export async function runReleaseSweep(clock: Clock = () => new Date()): Promise<SweepResult> {
  const now = clock();
  const result: SweepResult = {
    released: [],
    failed: [],
    errored: [],
    emails: { sent: 0, failed: 0 },
    conferenceEmails: { recovered: 0, sent: 0, failed: 0 },
  };
  const handled: string[] = [];
  for (;;) {
    const claimed: { id: string | null } = { id: null };
    try {
      const outcome = await releaseOne(now, handled, claimed);
      if (outcome === null) break;
      handled.push(claimed.id!);
      result[outcome].push(claimed.id!);
    } catch (error) {
      console.error('Scheduled release failed unexpectedly:', error);
      if (!claimed.id) break; // the database itself is unavailable: try again next run
      handled.push(claimed.id);
      if (await countFailure(claimed.id, error, now)) result.failed.push(claimed.id);
      else result.errored.push(claimed.id);
    }
  }
  // also catches e-mails queued by a release whose process stopped before sending them
  result.emails = await deliverReleaseEmails(undefined, now);
  result.conferenceEmails = await recoverStuckConferenceDecisionEmails(now).catch(
    (error: unknown) => {
      console.error('Conference decision outbox recovery failed:', error);
      return { recovered: 0, sent: 0, failed: 0 };
    },
  );
  // payments neither the browser nor the webhook reported, and automatic publications that were interrupted
  await PaymentsService.sweep(now).catch((error: unknown) =>
    console.error('Payment check failed:', error),
  );
  return result;
}

let timer: NodeJS.Timeout | null = null;
let running: Promise<unknown> | null = null;

export function startReleaseScheduler(
  options: { clock?: Clock; intervalMs?: number; enabled?: boolean } = {},
): Promise<unknown> | null {
  const enabled = options.enabled ?? env.ENABLE_RELEASE_SCHEDULER;
  if (!enabled || timer) return null;
  const intervalMs = options.intervalMs ?? env.RELEASE_SWEEP_INTERVAL_SECONDS * 1000;
  const sweep = () => {
    if (running) return running;
    // One line per run regardless of outcome (docs/HOSTINGER_DEPLOY.md §verifying schedulers) — issue ids
    // are internal UUIDs, never a name or e-mail address; result also carries only send/fail counts.
    running = runReleaseSweep(options.clock)
      .then((result) => logger.info({ sweep: 'release', result }, 'Release sweep completed'))
      .catch((error) => logger.error({ sweep: 'release', err: error }, 'Release sweep failed'))
      .finally(() => {
        running = null;
      });
    return running;
  };
  timer = setInterval(sweep, intervalMs);
  timer.unref();
  logger.info(
    { sweep: 'release', intervalSeconds: Math.round(intervalMs / 1000) },
    'Scheduled issue release enabled',
  );
  return sweep(); // catch up at once after downtime
}

export function stopReleaseScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
