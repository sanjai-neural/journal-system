import { stepAt, totpCode } from '../../../apps/api/src/modules/auth/two-factor/totp';

/**
 * Authenticator codes for the E2E stack. The server accepts each time step once, so a code source must hand out codes from
 * strictly increasing steps; when two are asked for within the same step it waits for the next one. Requests are
 * serialised, so concurrent sign-ins (several browser contexts started together) cannot collide.
 * Codes are for the step after the current one, which the server also accepts (clock drift): they stay valid for at least
 * two whole steps. The E2E API runs with short steps (E2E.totpStepSeconds, refused in production) to keep waits short.
 */
export function createCodeSource(secret: string, stepSeconds: number): () => Promise<string> {
  const nextStep = (): number => stepAt(Date.now(), stepSeconds) + 1;
  // Playwright replaces its worker after a failure and between browsers: never repeat the previous worker's last code.
  let lastStep = nextStep();
  let queue: Promise<unknown> = Promise.resolve();
  const next = async (): Promise<string> => {
    const stepMs = stepSeconds * 1000;
    while (nextStep() <= lastStep) {
      await new Promise((resolve) => setTimeout(resolve, stepMs - (Date.now() % stepMs) + 15));
    }
    lastStep = nextStep();
    return totpCode(secret, lastStep * stepMs, stepSeconds);
  };
  return () => {
    const run = queue.then(next);
    queue = run.catch(() => undefined);
    return run;
  };
}
