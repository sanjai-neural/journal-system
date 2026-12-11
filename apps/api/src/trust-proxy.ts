/**
 * Describes, in one readable line, which client address Express's `trust proxy` setting (env.TRUST_PROXY)
 * will actually use — logged once at start-up (server.ts) so a misconfigured deploy is visible immediately,
 * without waiting for a rate-limit or audit-log bug report. docs/HOSTINGER_DEPLOY.md documents how to check
 * the real hop count from outside the process (curl with X-Forwarded-For against GET /healthz, which echoes
 * the client IP Express resolved).
 */
export function describeTrustProxy(value: boolean | number | string): string {
  if (value === false) {
    return 'direct socket address only (no proxy headers are trusted) — correct only when nothing sits in front of this process';
  }
  if (value === true) {
    return 'ALL X-Forwarded-For hops trusted — any client can spoof its IP; never use this in production';
  }
  if (typeof value === 'number') {
    return `${value} X-Forwarded-For hop${value === 1 ? '' : 's'} trusted (the client IP is the ${value === 1 ? 'first' : `${value}th`} address counted from the right)`;
  }
  return `trusted proxy list: "${value}"`;
}
