/** Message of any thrown value, without trusting its type. */
export function errorMessage(err: unknown, fallback = ''): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
