// Test fixture only: a worker that never responds and never yields once it has a message — unlike any real
// PDF/DOCX scrub, which always has at least one await point. Used to prove file-sanitizer.pool.ts's hard
// timeout (worker.terminate()) is itself what rescues a job, independent of file-sanitizer.service.ts's own
// internal (non-preemptive) timeout racing a Promise, which cannot fire while synchronous work is running.
import { parentPort } from 'worker_threads';
parentPort.on('message', () => {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    // deliberately never yields to the event loop
  }
});
