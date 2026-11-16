import { ApiClientError } from '../services/api-client.js';

const MAX_DETAILS_SHOWN = 3;

/** "authorOrder" → "Author order" — field keys are API identifiers, not user-facing copy. */
function humanizeField(field: string): string {
  const leaf = field.split('.').pop() ?? field;
  const spaced = leaf.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Converts any thrown value into a user-presentable message without resorting to `any`.
 * API errors carry a server-authored, already-safe message; field-level validation details are
 * appended so people can see *what* to fix. Anything that is not an API error falls back to the
 * caller-supplied copy so internal error text is never shown to end users.
 */
export function toErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (!(err instanceof ApiClientError)) {
    return fallback;
  }
  const base = err.message || fallback;
  const details = (err.details ?? [])
    .filter((detail) => detail.message)
    .slice(0, MAX_DETAILS_SHOWN)
    .map((detail) =>
      detail.field ? `${humanizeField(detail.field)}: ${detail.message}` : detail.message,
    );
  return details.length > 0 ? `${base} — ${details.join('; ')}` : base;
}

/** Field-level validation details returned by the API (Zod issues), keyed by field path. */
export function toFieldErrors(err: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (err instanceof ApiClientError && err.details) {
    for (const detail of err.details) {
      if (!(detail.field in result)) {
        result[detail.field] = detail.message;
      }
    }
  }
  return result;
}

/** HTTP status of an API error, or undefined for non-API failures (network, programming). */
export function toErrorStatus(err: unknown): number | undefined {
  return err instanceof ApiClientError ? err.status : undefined;
}

/** Machine-readable API error code (e.g. EMAIL_NOT_VERIFIED), if the error came from the API. */
export function toErrorCode(err: unknown): string | undefined {
  return err instanceof ApiClientError ? err.code : undefined;
}
