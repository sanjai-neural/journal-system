import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

/**
 * Startup gate for private manuscript storage (AGENTS.md §17, docs/HOSTINGER_DEPLOY.md): creates STORAGE_DIR
 * if it does not exist yet, then proves it is actually writable by writing and removing a small probe file
 * (a permission-bit check alone can be wrong on some filesystems/ACLs). Throws on any failure — the caller
 * (server.ts) must let that stop the process before it starts accepting requests: a server that starts
 * anyway would accept submissions it then cannot save.
 */
export function ensureStorageWritable(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, `.write-check-${crypto.randomUUID()}`);
  try {
    fs.writeFileSync(probe, 'ok');
  } finally {
    fs.rmSync(probe, { force: true });
  }
}
