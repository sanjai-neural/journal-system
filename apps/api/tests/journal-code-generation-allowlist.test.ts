import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Multi-journal support, chunk 3 (AGENTS.md §3.6, design §2.5): only `JournalCodeService` may compute a
 * journal paper code's next sequence number — the same static allow-list technique this project already
 * uses for other single-chokepoint rules (e.g. `conference-decision-leak-tests.test.ts`).
 */
const ALLOWED = new Set(['src/modules/journals/journal-code.service.ts']);

describe('Journal paper-code generation: one chokepoint', () => {
  it('only JournalCodeService matches the sequential-code pattern (advisory lock + startsWith prefix)', () => {
    const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const output = execFileSync(
      'git',
      ['grep', '--untracked', '-ln', '-F', 'journal_code_gen_', '--', 'src'],
      { cwd: apiDir, encoding: 'utf8' },
    )
      .trim()
      .split('\n')
      .filter(Boolean);
    expect(output).toEqual([...ALLOWED]);
  });

  it('PaperCodeService no longer exists (replaced by JournalCodeService)', () => {
    const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    let output: string;
    try {
      output = execFileSync(
        'git',
        ['grep', '--untracked', '-ln', 'class PaperCodeService', '--', 'src'],
        {
          cwd: apiDir,
          encoding: 'utf8',
        },
      );
    } catch (error) {
      if ((error as { status?: number }).status === 1) return;
      throw error;
    }
    expect(output.trim().split('\n').filter(Boolean)).toEqual([]);
  });
});
