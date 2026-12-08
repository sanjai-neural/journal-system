import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Evaluator continuity is a JOURNAL-only feature (docs/EVALUATOR_CONTINUITY_DESIGN.md §10.3,
 * AGENTS.md §3.4): nothing under the conference modules may reference the panel, its continuation
 * route, or the admin end/decline action. Same shape as journal-settings-table-unused.test.ts's grep
 * pattern.
 */
describe('evaluator continuity: the conference side is untouched', () => {
  it('no file under src/modules/conferences references ReviewPanelMember, continueWithPanel or endReview', () => {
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
          'ReviewPanelMember|continueWithPanel|reviewPanelMember|endReview|ADMIN_TERMINATED',
          '--',
          'src/modules/conferences',
        ],
        { cwd: apiDir, encoding: 'utf8' },
      );
    } catch (error) {
      if ((error as { status?: number }).status === 1) return; // git grep: no match
      throw error;
    }
    expect(output.trim().split('\n').filter(Boolean)).toEqual([]);
  });
});
