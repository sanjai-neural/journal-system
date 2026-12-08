import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Multi-journal support, chunk 5 (AGENTS.md §3.6): `JournalSettings` is retired for good — the model is
 * dropped from the schema and the table dropped by migration `20261208083000_drop_journal_settings`.
 * Nothing in the application may reference it, under `src/` or `tests/` (a resurrected reference there
 * would mean someone is relying on a table that no longer exists).
 */
describe('JournalSettings: fully retired, not merely unused', () => {
  it('no file under apps/api/src or apps/api/tests references prisma.journalSettings', () => {
    const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    let output: string;
    try {
      output = execFileSync(
        'git',
        [
          'grep',
          '--untracked',
          '-ln',
          '-E',
          'journalSettings|JournalSettingsInclude|JournalSettingsGetPayload',
          '--',
          'src',
          'tests',
          // Excluded: this file itself (its own source quotes the pattern above), and the two migration
          // tests that legitimately seed a PRE-migration schema state with raw SQL quoting the literal
          // table name "JournalSettings" (capital J — never matched by this lowercase-property pattern
          // anyway, but excluded for clarity) to prove the chunk-1 backfill and this chunk's drop.
          ':!tests/journal-settings-table-unused.test.ts',
          ':!tests/archive-backfill.test.ts',
          ':!tests/journal-migration.test.ts',
        ],
        { cwd: apiDir, encoding: 'utf8' },
      );
    } catch (error) {
      // git grep exits 1 when nothing matches — that's the passing case.
      if ((error as { status?: number }).status === 1) return;
      throw error;
    }
    expect(output.trim().split('\n').filter(Boolean)).toEqual([]);
  });

  it('the JournalSettings model no longer exists in the schema', () => {
    const schema = fs.readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../prisma/schema.prisma'),
      'utf8',
    );
    expect(schema).not.toContain('model JournalSettings');
  });

  it('the drop migration exists, and is the one that removed it', () => {
    const migrationsDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../prisma/migrations',
    );
    const folder = fs
      .readdirSync(migrationsDir)
      .find((name) => name.endsWith('_drop_journal_settings'));
    expect(folder).toBeDefined();
    const sql = fs.readFileSync(path.join(migrationsDir, folder!, 'migration.sql'), 'utf8');
    expect(sql).toContain('DROP TABLE "JournalSettings"');
  });
});
