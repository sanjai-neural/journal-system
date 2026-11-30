import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Prisma applies migrations in folder-name order. A migration folder added later in git history
 * but named with an earlier timestamp (a stale clock, or a copy-pasted name) would sort ahead of
 * one already committed — breaking `prisma migrate deploy` on a fresh database. This guards
 * against that by checking the folder names sort the same way the commits that added them do.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const migrationsDir = path.join(repoRoot, 'apps/api/prisma/migrations');

interface MigrationEntry {
  name: string;
  addedAt: number;
}

/** True when sorting by the commit that first added each folder yields the same order as sorting by name. */
function sortedMonotonically(entries: MigrationEntry[]): boolean {
  const byCommitOrder = [...entries].sort((a, b) => a.addedAt - b.addedAt).map((e) => e.name);
  const byName = entries.map((e) => e.name).sort();
  return JSON.stringify(byCommitOrder) === JSON.stringify(byName);
}

describe('Prisma migration folder order', () => {
  it('every migration folder sorts, by name, no earlier than the one committed before it', () => {
    const folders = fs
      .readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders.length).toBeGreaterThan(0);

    const entries: MigrationEntry[] = folders.map((name) => {
      const out = execSync(
        `git log --diff-filter=A --format=%ct -1 -- "apps/api/prisma/migrations/${name}"`,
        { cwd: repoRoot, encoding: 'utf8' },
      ).trim();
      // Number('') is 0, not NaN — an uncommitted folder must fail the "found in git history" check below,
      // not silently sort as if committed at the start of time.
      return { name, addedAt: out === '' ? NaN : Number(out) };
    });

    for (const entry of entries) {
      expect(
        Number.isFinite(entry.addedAt),
        `${entry.name}: not found in git history (uncommitted, or a shallow clone)`,
      ).toBe(true);
    }

    expect(sortedMonotonically(entries)).toBe(true);
  });

  it('catches a migration folder that sorts before one already committed (synthetic case)', () => {
    const bad: MigrationEntry[] = [
      { name: '20260101000000_first', addedAt: 1_000 },
      { name: '20260102000000_second', addedAt: 2_000 },
      { name: '20260101120000_oops_backdated', addedAt: 3_000 }, // committed last, sorts before "second"
    ];
    expect(sortedMonotonically(bad)).toBe(false);

    const good: MigrationEntry[] = [
      { name: '20260101000000_first', addedAt: 1_000 },
      { name: '20260102000000_second', addedAt: 2_000 },
      { name: '20260103000000_third', addedAt: 3_000 },
    ];
    expect(sortedMonotonically(good)).toBe(true);
  });
});
