import { parentPort } from 'worker_threads';
import { FileSanitizerService, BlindedFileRejectedError } from './file-sanitizer.service.js';

/**
 * The actual CPU-heavy work of file-sanitizer.service.ts (PDF/DOCX parsing, metadata scrubbing, re-saving),
 * run OFF the request-handling thread (file-sanitizer.pool.ts spawns and messages this file). A `.mts` file
 * so Node always recognises it as ESM. `tsc` always compiles a `.mts` file to a self-describing `.mjs` file
 * regardless of the rest of the project's CommonJS build, so a compiled build loads this file directly with
 * no special handling. Under tsx (dev, Vitest, Playwright's dev-mode server) this file is instead reached
 * through file-sanitizer.worker.bootstrap.mjs, which registers tsx's own loader for this thread before
 * importing it — see that file and file-sanitizer.pool.ts's WORKER_PATH for why. One worker handles one job
 * at a time, then signals it is free for the next.
 */
export interface WorkerJob {
  buffer: Buffer;
  type: 'pdf' | 'docx';
  timeoutMs: number;
}
export type WorkerResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; reason: ReturnType<typeof classify> };

function classify(error: unknown): BlindedFileRejectedError['reason'] {
  if (error instanceof BlindedFileRejectedError) return error.reason;
  return 'NOT_VERIFIED';
}

if (!parentPort) throw new Error('file-sanitizer.worker.mts must be run as a worker_threads Worker');

parentPort.on('message', (job: WorkerJob) => {
  FileSanitizerService.scrubBlinded(job.buffer, job.type, { timeoutMs: job.timeoutMs })
    .then((result) => {
      const message: WorkerResult = { ok: true, buffer: result.buffer };
      parentPort!.postMessage(message);
    })
    .catch((error: unknown) => {
      const message: WorkerResult = { ok: false, reason: classify(error) };
      parentPort!.postMessage(message);
    });
});
