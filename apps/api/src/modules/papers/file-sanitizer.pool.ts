import { Worker } from 'worker_threads';
import path from 'node:path';
import { env } from '../../config/env.js';
import { BlindedFileRejectedError } from './file-sanitizer.service.js';
import type { WorkerJob, WorkerResult } from './file-sanitizer.worker.mjs';

/**
 * Runs the blinded-manuscript scrub (file-sanitizer.worker.mts) in a small, fixed pool of worker threads —
 * never on the request-handling thread — so one heavy or hostile PDF/DOCX cannot stall every other request
 * (29 Nov audit finding #1). A hard timeout TERMINATES the worker (the only thing that can preempt a worker
 * stuck on synchronous CPU work); each worker's memory is capped with `resourceLimits`. Jobs beyond the pool
 * size queue (FIFO) instead of spawning unbounded workers.
 *
 * Fails closed exactly like the in-process call it replaces: a timeout, a crashed/OOM-killed worker, or a
 * normal scrub failure all reject with BlindedFileRejectedError, and no buffer is ever returned for them.
 */

// `.mts` always compiles to a self-describing `.mjs` (ESM, needs no help to run) regardless of the rest of
// this project's CommonJS build, so a compiled build points straight at it. Under tsx (dev, Vitest,
// Playwright's dev-mode server) the worker instead loads through a tiny bootstrap .mjs that registers tsx's
// own loader API for this thread — worker_threads' `execArgv` does not reliably propagate a loader hook
// into a new thread (a known Node limitation), so passing `--import tsx` here does not work.
const isTsSource = __filename.endsWith('.ts');
const WORKER_PATH = path.join(
  __dirname,
  isTsSource ? 'file-sanitizer.worker.bootstrap.mjs' : 'file-sanitizer.worker.mjs',
);
// Node's own, more limited type-stripping would otherwise compete with tsx's loader for some of the
// bootstrap's nested imports (observed: it would win for some, lose for others, inconsistently) — disabled
// here so tsx's `register()` in the bootstrap is the only thing resolving a `.mts`/`.ts` file. A plain CLI
// flag, unlike a loader hook, does reliably propagate through a Worker's execArgv.
const WORKER_EXEC_ARGV = isTsSource ? ['--no-experimental-strip-types'] : [];

interface QueuedJob {
  job: WorkerJob;
  resolve: (buffer: Buffer) => void;
  reject: (error: BlindedFileRejectedError) => void;
}

interface Slot {
  worker: Worker;
  current: QueuedJob | null;
  timer: NodeJS.Timeout | null;
}

/** Exported only so tests can point an isolated pool at a fixture worker, to prove the hard-terminate
 * timeout against a worker that truly never yields (unlike any real PDF/DOCX scrub) — see
 * file-sanitizer-pool.test.ts's "a genuinely stuck worker" case. Production code only ever uses the
 * default-constructed singleton below. */
export class BlindedScrubPool {
  private slots: Slot[] = [];
  private readonly queue: QueuedJob[] = [];

  constructor(private readonly workerPath: string = WORKER_PATH) {}

  private spawn(): Slot {
    const worker = new Worker(this.workerPath, {
      execArgv: WORKER_EXEC_ARGV,
      resourceLimits: { maxOldGenerationSizeMb: env.BLIND_SCRUB_WORKER_MAX_OLD_GEN_MB },
    });
    const slot: Slot = { worker, current: null, timer: null };

    worker.on('message', (message: WorkerResult) => {
      const entry = this.finishSlot(slot);
      if (!entry) return; // a stray message after we already gave up on this slot's job
      // postMessage's structured clone turns a Buffer into a plain Uint8Array on the far side; callers of
      // this pool expect a real Buffer, exactly as FileSanitizerService.scrubBlinded already returns.
      if (message.ok) entry.resolve(Buffer.from(message.buffer));
      else entry.reject(new BlindedFileRejectedError(message.reason));
      this.dispatchNext();
    });

    // A crashed or resourceLimits-killed worker never posts a 'message': only 'error' and/or 'exit' fire.
    // Either path replaces the dead worker and fails its in-flight job closed. Only the category is logged,
    // the same rule file-sanitizer.service.ts itself follows: never the file, its contents or a raw error.
    const onDeath = (cause: string) => {
      console.error(`Blinded-scrub worker ${cause}; the file (if any) was refused, not scrubbed.`);
      const entry = this.finishSlot(slot);
      this.replace(slot);
      if (entry) entry.reject(new BlindedFileRejectedError('TOO_LARGE'));
      this.dispatchNext();
    };
    worker.on('error', () => onDeath('crashed'));
    worker.on('exit', (code) => {
      if (code !== 0) onDeath(`exited with code ${code} (likely a memory-limit kill)`);
    });

    return slot;
  }

  /** Detaches the slot's current job (if any) and clears its timeout, exactly once. */
  private finishSlot(slot: Slot): QueuedJob | null {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    const entry = slot.current;
    slot.current = null;
    return entry;
  }

  private replace(slot: Slot): void {
    const index = this.slots.indexOf(slot);
    if (index === -1) return; // already replaced (e.g. both 'error' and 'exit' fired for the same crash)
    this.slots[index] = this.spawn();
  }

  private ensureCapacity(): void {
    while (this.slots.length < env.BLIND_SCRUB_WORKER_POOL_SIZE) {
      this.slots.push(this.spawn());
    }
  }

  private dispatchNext(): void {
    const slot = this.slots.find((s) => s.current === null);
    const entry = this.queue.shift();
    if (!slot || !entry) {
      if (entry) this.queue.unshift(entry); // put it back: no free slot yet
      return;
    }
    slot.current = entry;
    slot.timer = setTimeout(() => {
      const timedOut = this.finishSlot(slot);
      void slot.worker.terminate();
      this.replace(slot);
      if (timedOut) timedOut.reject(new BlindedFileRejectedError('TIMEOUT'));
      this.dispatchNext();
    }, entry.job.timeoutMs);
    slot.worker.postMessage(entry.job);
  }

  public run(job: WorkerJob): Promise<Buffer> {
    this.ensureCapacity();
    return new Promise((resolve, reject) => {
      this.queue.push({ job, resolve, reject });
      this.dispatchNext();
    });
  }
}

const pool = new BlindedScrubPool();

/** Cheap, pre-parse guard against an implausibly complex PDF (the DOCX path already has its own zip-bomb
 * guard, by declared size, before decompression — see file-sanitizer.service.ts's scrubDocx). A legitimate
 * manuscript PDF under 25 MB has at most a few thousand indirect objects; this is a byte-level count (no
 * parsing), so it is fast even at the 25 MB upload limit. */
const MAX_PLAUSIBLE_PDF_OBJECTS = 50_000;

function assertPlausiblePdf(buffer: Buffer): void {
  const objectCount = (buffer.toString('latin1').match(/\d+\s+\d+\s+obj\b/g) ?? []).length;
  if (objectCount > MAX_PLAUSIBLE_PDF_OBJECTS) throw new BlindedFileRejectedError('TOO_LARGE');
}

/**
 * Drop-in replacement for FileSanitizerService.scrubBlinded, run in the worker pool above instead of on the
 * calling (request-handling) thread. Same signature, same fail-closed contract.
 */
export async function scrubBlindedInWorker(
  buffer: Buffer,
  type: 'pdf' | 'docx',
  options: { timeoutMs?: number } = {},
): Promise<{ buffer: Buffer }> {
  if (type === 'pdf') assertPlausiblePdf(buffer);
  const timeoutMs = options.timeoutMs ?? env.BLIND_SCRUB_TIMEOUT_MS;
  const scrubbed = await pool.run({ buffer, type, timeoutMs });
  return { buffer: scrubbed };
}
