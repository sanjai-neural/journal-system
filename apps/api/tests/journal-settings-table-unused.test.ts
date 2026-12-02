import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Multi-journal support, chunk 3 (AGENTS.md §3.6): the admin settings surface now reads and writes the real
 * `Journal` row; nothing in the application may read or write `JournalSettings` any more (the table itself
 * is kept, retired in a later chunk — this just proves nothing in `src/` still touches it).
 */
describe('JournalSettings: unused by every non-migration source file', () => {
  it('no file under apps/api/src references prisma.journalSettings', () => {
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

  it('the JournalSettings model itself still exists (kept, not dropped, this chunk)', () => {
    const schema = fs.readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../prisma/schema.prisma'),
      'utf8',
    );
    expect(schema).toContain('model JournalSettings');
  });
});
