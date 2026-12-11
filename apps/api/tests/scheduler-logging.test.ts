import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { logger } from '../src/logger.js';
import { startScheduler, stopScheduler } from '../src/jobs/scheduler.js';
import { startReleaseScheduler, stopReleaseScheduler } from '../src/jobs/release-scheduler.js';
import * as reminderService from '../src/modules/notifications/reminder.service.js';

/**
 * docs/HOSTINGER_DEPLOY.md §verifying schedulers: one line at start for each enabled sweep, and one line
 * per run regardless of outcome (not only when something happened) — proven here by mocking a run that
 * finds nothing to do, and asserting the "completed" line is still logged.
 */
describe('scheduler logging', () => {
  afterEach(() => {
    stopScheduler();
    stopReleaseScheduler();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('reminder scheduler: logs one line at start, and one line per run even with all-zero counts', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    vi.spyOn(reminderService.ReminderService, 'runSweep').mockResolvedValue({
      invitationReminders: 0,
      reviewReminders: 0,
      overdueNotices: 0,
      expiredInvitations: 0,
      revisionReminders: 0,
    });
    vi.useFakeTimers();

    const original = env.ENABLE_SCHEDULER;
    (env as { ENABLE_SCHEDULER: boolean }).ENABLE_SCHEDULER = true;
    try {
      startScheduler();
      expect(infoSpy.mock.calls.some(([, msg]) => msg === 'Reminder scheduler enabled')).toBe(true);

      const intervalMs = env.REMINDER_SWEEP_INTERVAL_MINUTES * 60 * 1000;
      await vi.advanceTimersByTimeAsync(intervalMs);

      expect(infoSpy.mock.calls.some(([, msg]) => msg === 'Reminder sweep completed')).toBe(true);
    } finally {
      (env as { ENABLE_SCHEDULER: boolean }).ENABLE_SCHEDULER = original;
    }
  });

  it('release scheduler: logs one line at start, and one line for a run with nothing due', async () => {
    const infoSpy = vi.spyOn(logger, 'info');

    const pending = startReleaseScheduler({
      enabled: true,
      intervalMs: 3_600_000, // long enough that only the immediate catch-up run fires in this test
      clock: () => new Date('2000-01-01T00:00:00.000Z'), // long before any seeded/leftover scheduled issue
    });
    expect(infoSpy.mock.calls.some(([, msg]) => msg === 'Scheduled issue release enabled')).toBe(
      true,
    );

    await pending;

    expect(infoSpy.mock.calls.some(([, msg]) => msg === 'Release sweep completed')).toBe(true);
  });
});
