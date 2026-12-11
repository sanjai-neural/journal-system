import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { ReminderService } from '../modules/notifications/reminder.service.js';

let timer: NodeJS.Timeout | null = null;
let running = false;

/**
 * Starts the periodic reminder sweep when ENABLE_SCHEDULER=true. Sweeps are idempotent (see ReminderService)
 * so running on several instances is safe; the `running` guard prevents overlapping sweeps in one process.
 * One line is logged at start-up (docs/HOSTINGER_DEPLOY.md §verifying schedulers), and one line per run
 * regardless of outcome — counts only (ReminderSweepResultDTO), never an e-mail address or other PII.
 */
export function startScheduler(): void {
  if (!env.ENABLE_SCHEDULER || timer) return;
  const intervalMs = env.REMINDER_SWEEP_INTERVAL_MINUTES * 60 * 1000;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await ReminderService.runSweep();
      logger.info({ sweep: 'reminder', result }, 'Reminder sweep completed');
    } catch (error) {
      logger.error({ sweep: 'reminder', err: error }, 'Reminder sweep failed');
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  logger.info(
    { sweep: 'reminder', intervalMinutes: env.REMINDER_SWEEP_INTERVAL_MINUTES },
    'Reminder scheduler enabled',
  );
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
