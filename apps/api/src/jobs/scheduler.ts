import { env } from '../config/env.js';
import { ReminderService } from '../modules/notifications/reminder.service.js';

let timer: NodeJS.Timeout | null = null;
let running = false;

/**
 * Starts the periodic reminder sweep when ENABLE_SCHEDULER=true. Sweeps are idempotent (see ReminderService)
 * so running on several instances is safe; the `running` guard prevents overlapping sweeps in one process.
 */
export function startScheduler(): void {
  if (!env.ENABLE_SCHEDULER || timer) return;
  const intervalMs = env.REMINDER_SWEEP_INTERVAL_MINUTES * 60 * 1000;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await ReminderService.runSweep();
      const total = Object.values(result).reduce((a, b) => a + b, 0);
      if (total > 0) console.log('⏰ Reminder sweep completed:', result);
    } catch (error) {
      console.error('Reminder sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  console.log(`⏰ Reminder scheduler enabled (every ${env.REMINDER_SWEEP_INTERVAL_MINUTES} min)`);
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
