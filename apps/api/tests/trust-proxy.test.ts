import { describe, expect, it } from 'vitest';
import { describeTrustProxy } from '../src/trust-proxy.js';

/**
 * Logged once at start-up (server.ts) so a wrong TRUST_PROXY hop count — which silently collapses every
 * client's rate limit and audit IP to the proxy's own address — is visible immediately, not from a bug
 * report. Covers every shape env.ts's parseTrustProxy() can produce.
 */
describe('describeTrustProxy', () => {
  it('describes "disabled": the direct socket address', () => {
    expect(describeTrustProxy(false)).toMatch(/direct socket/i);
  });

  it('describes "true" as trusting every hop, and warns against it', () => {
    expect(describeTrustProxy(true)).toMatch(/ALL X-Forwarded-For hops trusted/i);
    expect(describeTrustProxy(true)).toMatch(/never use this in production/i);
  });

  it('describes a numeric hop count, singular for 1', () => {
    expect(describeTrustProxy(1)).toBe(
      '1 X-Forwarded-For hop trusted (the client IP is the first address counted from the right)',
    );
  });

  it('describes a numeric hop count, plural for more than 1', () => {
    expect(describeTrustProxy(2)).toContain('2 X-Forwarded-For hops trusted');
  });

  it('describes a named/CIDR trusted-proxy list verbatim', () => {
    expect(describeTrustProxy('loopback, 10.0.0.0/8')).toContain('loopback, 10.0.0.0/8');
  });
});
