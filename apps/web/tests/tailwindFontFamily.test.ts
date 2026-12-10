import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain JS config, no type declarations
import tailwindConfig from '../tailwind.config.js';

/**
 * Chunk 2 (docs/ui/REDESIGN_PROGRESS.md): an unquoted, multi-word font name (e.g. `Source Serif 4`) is
 * invalid CSS once Tailwind emits it as `font-family: Source Serif 4, Georgia, serif;` — browsers drop the
 * whole declaration and fall back to the next font-family rule up the cascade. A digit-leading or
 * space-containing name must be wrapped in quotes.
 */
function isQuoted(raw: string): boolean {
  return /^'[^']*'$/.test(raw) || /^"[^"]*"$/.test(raw);
}

function bareName(raw: string): string {
  return isQuoted(raw) ? raw.slice(1, -1) : raw;
}

describe('tailwind.config.js fontFamily — every multi-word or digit-containing name is quoted', () => {
  const families = (tailwindConfig.theme?.extend?.fontFamily ?? {}) as Record<string, string[]>;
  const entries = Object.entries(families);

  it('has at least one font family to check (fixture sanity)', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  for (const [key, names] of entries) {
    for (const name of names) {
      const bare = bareName(name);
      const needsQuoting = /\s/.test(bare) || /\d/.test(bare);
      if (!needsQuoting) continue;
      it(`fontFamily.${key}: "${name}" is quoted`, () => {
        expect(
          isQuoted(name),
          `"${name}" in fontFamily.${key} contains a space or digit and must be wrapped in quotes, e.g. '"${bare}"'`,
        ).toBe(true);
      });
    }
  }
});
