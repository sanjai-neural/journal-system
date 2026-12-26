import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { findUnboundedFields } from '../src/utils/zod-bounds.js';

/**
 * Security review (area C): every request schema's string and array/collection fields must carry an
 * explicit upper bound, or a single field can be used to exhaust memory or CPU (oversized strings,
 * huge arrays — the exploitability concern behind the open zod advisory, area F). This walks every
 * exported schema of every `*.validation.ts` module and fails the moment one is added without a bound.
 */
const VALIDATION_MODULES = [
  '../src/modules/admin-users/admin-users.validation.js',
  '../src/modules/archive/archive.validation.js',
  '../src/modules/assignments/assignments.validation.js',
  '../src/modules/auth/auth.validation.js',
  '../src/modules/auth/two-factor/two-factor.validation.js',
  '../src/modules/conferences/conference-decisions.validation.js',
  '../src/modules/conferences/conferences.validation.js',
  '../src/modules/editorial/editorial.validation.js',
  '../src/modules/evaluator-applications/evaluator-applications.validation.js',
  '../src/modules/journals/author-journals.validation.js',
  '../src/modules/journals/journals.validation.js',
  '../src/modules/papers/validations/paper.validation.js',
  '../src/modules/publications/publications.validation.js',
  '../src/modules/reviews/evaluator-profile.validation.js',
  '../src/modules/reviews/reviews.validation.js',
];

describe('every request schema bounds its strings and arrays (security review, area C)', () => {
  for (const modulePath of VALIDATION_MODULES) {
    it(`${modulePath} has no unbounded field`, async () => {
      const mod: Record<string, unknown> = await import(modulePath);
      const offenders: string[] = [];
      for (const [exportName, value] of Object.entries(mod)) {
        if (value instanceof z.ZodType) {
          for (const finding of findUnboundedFields(value, exportName)) {
            offenders.push(`${finding.path} (${finding.kind})`);
          }
        }
      }
      expect(offenders, offenders.join(', ')).toEqual([]);
    });
  }

  it('the walker itself still catches an unbounded string and an unbounded array', () => {
    const schema = z.object({
      bounded: z.string().max(10),
      unboundedString: z.string(),
      unboundedArray: z.array(z.string().max(5)),
      boundedArray: z.array(z.string().max(5)).max(20),
      exactArray: z.array(z.string().length(5)).length(2),
      wrappedBounded: z.preprocess((v) => v, z.string().max(5).nullable()).optional(),
      unboundedPreprocess: z.preprocess((v) => v, z.string().nullable()),
      unboundedTransform: z.string().transform((v) => v),
    });
    const findings = findUnboundedFields(schema).map((f) => f.path);
    expect(findings.sort()).toEqual([
      '$.unboundedArray',
      '$.unboundedPreprocess',
      '$.unboundedString',
      '$.unboundedTransform',
    ]);
  });
});
