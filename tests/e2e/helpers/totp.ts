import { stepAt, totpCode } from '../../../apps/api/src/modules/auth/two-factor/totp';

/**
 * Authenticator codes for the E2E stack. The server accepts each time step once, so a code source must hand out codes from
 * strictly increasing steps; when two are asked for within the same step it waits for the next one. Requests are
 * serialised, so concurrent sign-ins (several browser contexts started together) cannot collide.
 * The E2E API runs with TOTP_STEP_SECONDS=1 (refused in production), which keeps the wait to at most a second.
 */
export function createCodeSource(secret: string, stepSeconds: number): () => Promise<string> {
  let lastStep = -1;
  let queue: Promise<unknown> = Promise.resolve();
  const next = async (): Promise<string> => {
    const stepMs = stepSeconds * 1000;
    let now = Date.now();
    while (stepAt(now, stepSeconds) <= lastStep) {
      await new Promise((resolve) => setTimeout(resolve, stepMs - (now % stepMs) + 15));
      now = Date.now();
    }
    lastStep = stepAt(now, stepSeconds);
    return totpCode(secret, now, stepSeconds);
  };
  return () => {
    const run = queue.then(next);
    queue = run.catch(() => undefined);
    return run;
  };
}
