import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * `.env.hostinger` and similar real-secret files (`.env.production`, …) must never be committed.
 * `.env.example` must stay committed (it is the template contributors and CI read). This checks
 * `.gitignore` actually enforces that, rather than trusting the pattern by eye.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function isIgnored(relativePath: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', relativePath], { cwd: repoRoot });
    return true;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 1) return false;
    throw error;
  }
}

describe('.gitignore env-file rules', () => {
  it('ignores .env.production', () => {
    expect(isIgnored('.env.production')).toBe(true);
  });

  it('ignores .env.hostinger', () => {
    expect(isIgnored('.env.hostinger')).toBe(true);
  });

  it('does not ignore .env.example', () => {
    expect(isIgnored('.env.example')).toBe(false);
  });
});
