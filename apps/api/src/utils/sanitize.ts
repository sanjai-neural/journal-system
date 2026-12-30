import sanitizeHtml from 'sanitize-html';
import { z } from 'zod';

const STRIP_ALL = { allowedTags: [] as string[], allowedAttributes: {} } as const;

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
};

const decodeBasicEntities = (value: string): string =>
  value.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (match) => ENTITY_MAP[match] ?? match);

/**
 * Normalises user-authored free text into plain text that can never carry markup.
 *
 * `sanitize-html` strips every tag (and the content of script/style blocks) but
 * entity-encodes `<`, `>` and `&`. Scholarly prose legitimately contains inequalities
 * ("p < 0.05"), so entities are decoded again afterwards. Because decoding could
 * re-assemble a tag from an entity-encoded payload, the strip/decode cycle is repeated
 * until it reaches a fixed point: a stable output provably contains no tags.
 */
export function sanitizeText(input: string): string {
  let current = input.replaceAll('\u0000', '');
  for (let i = 0; i < 6; i++) {
    const next = decodeBasicEntities(sanitizeHtml(current, STRIP_ALL));
    if (next === current) {
      return current.trim();
    }
    current = next;
  }
  // Did not converge (pathological nesting): fall back to fully stripped + re-encoded text.
  return sanitizeHtml(current, STRIP_ALL).trim();
}

interface SanitizedStringOptions {
  min?: number;
  max: number;
  /** Raw (pre-sanitisation) ceiling to bound CPU work on hostile input. */
  rawMax?: number;
  minMessage?: string;
}

/** Zod error option: this message when the value is missing; Zod's own message when it has the wrong type. */
export const requiredError = (message: string) => ({
  error: (issue: { input?: unknown }) => (issue.input === undefined ? message : undefined),
});

/** Zod string that is sanitised before its length bounds are enforced. */
export function sanitizedString(options: SanitizedStringOptions) {
  const rawMax = options.rawMax ?? options.max * 4;
  return z
    .string(requiredError('This field is required'))
    .max(rawMax, `Must not exceed ${options.max} characters`)
    .transform(sanitizeText)
    .pipe(
      z
        .string()
        .min(options.min ?? 0, options.minMessage ?? `Must be at least ${options.min} characters`)
        .max(options.max, `Must not exceed ${options.max} characters`),
    );
}
