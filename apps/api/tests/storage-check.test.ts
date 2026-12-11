import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureStorageWritable } from '../src/storage-check.js';

/**
 * Private storage startup gate (AGENTS.md §17, docs/HOSTINGER_DEPLOY.md): server.ts calls this before
 * app.listen and lets any throw stop the process — a server that started anyway would accept submissions
 * it then cannot save.
 */
describe('ensureStorageWritable', () => {
  const created: string[] = [];

  afterEach(() => {
    for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('creates the directory when it does not exist yet', () => {
    const dir = path.join(os.tmpdir(), `journal-storage-check-${Date.now()}-${Math.random()}`);
    created.push(dir);
    expect(fs.existsSync(dir)).toBe(false);

    ensureStorageWritable(dir);

    expect(fs.existsSync(dir)).toBe(true);
    expect(fs.statSync(dir).isDirectory()).toBe(true);
  });

  it('creates missing parent directories too', () => {
    const dir = path.join(
      os.tmpdir(),
      `journal-storage-check-${Date.now()}-${Math.random()}`,
      'nested',
      'deeper',
    );
    created.push(path.join(dir, '..', '..'));

    expect(() => ensureStorageWritable(dir)).not.toThrow();
    expect(fs.existsSync(dir)).toBe(true);
  });

  it('leaves no probe file behind on success', () => {
    const dir = path.join(os.tmpdir(), `journal-storage-check-${Date.now()}-${Math.random()}`);
    created.push(dir);

    ensureStorageWritable(dir);

    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('is safe to call repeatedly against the same directory', () => {
    const dir = path.join(os.tmpdir(), `journal-storage-check-${Date.now()}-${Math.random()}`);
    created.push(dir);

    ensureStorageWritable(dir);
    expect(() => ensureStorageWritable(dir)).not.toThrow();
  });

  it('throws when the path is a file, not a directory, so the server refuses to start', () => {
    const file = path.join(os.tmpdir(), `journal-storage-check-file-${Date.now()}`);
    fs.writeFileSync(file, 'not a directory');
    created.push(file);

    expect(() => ensureStorageWritable(file)).toThrow();
  });

  it('throws when the directory exists but is not writable, so the server refuses to start', () => {
    const dir = path.join(os.tmpdir(), `journal-storage-check-readonly-${Date.now()}`);
    fs.mkdirSync(dir);
    created.push(dir);
    fs.chmodSync(dir, 0o555);

    try {
      // root (and some CI/sandbox environments) ignores the write-protect bit; skip the assertion there
      // rather than assert a false positive.
      if (process.getuid && process.getuid() === 0) return;
      expect(() => ensureStorageWritable(dir)).toThrow();
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});
