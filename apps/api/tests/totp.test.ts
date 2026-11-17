import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateSecret,
  hotp,
  otpauthUri,
  stepAt,
  totpCode,
  verifyTotp,
} from '../src/modules/auth/two-factor/totp.js';
import {
  decryptSecret,
  encryptSecret,
  hashCode,
  newEnrolmentCode,
  newRecoveryCode,
  normaliseCode,
} from '../src/modules/auth/two-factor/secret-box.js';

describe('TOTP (RFC 4226 / RFC 6238)', () => {
  // RFC 6238 appendix B, HMAC-SHA1, shared secret "12345678901234567890" (8 digits as published)
  const rfcSecret = Buffer.from('12345678901234567890', 'ascii');
  const vectors: Array<[number, string]> = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];

  it.each(vectors)('matches the published RFC 6238 vector at t=%i', (seconds, expected) => {
    expect(hotp(rfcSecret, stepAt(seconds * 1000, 30), 8)).toBe(expected);
    // the 6-digit code authenticator apps show is the last 6 digits of the same value
    expect(totpCode(base32Encode(rfcSecret), seconds * 1000)).toBe(expected.slice(-6));
  });

  it('matches the RFC 4226 HOTP vectors', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expected.forEach((code, counter) => expect(hotp(rfcSecret, counter)).toBe(code));
  });

  it('encodes and decodes base32 per RFC 4648 and ignores spaces, hyphens, padding and case', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb-oi==').toString()).toBe('foobar');
    const secret = generateSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/); // 160 bits
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    expect(() => base32Decode('not*base32')).toThrow();
    expect(generateSecret()).not.toBe(generateSecret());
  });

  describe('verifyTotp', () => {
    const secret = base32Encode(rfcSecret);
    const now = 1111111111 * 1000;
    const at = (offsetSteps: number) => totpCode(secret, now + offsetSteps * 30_000);
    const verify = (code: string, extra: { lastUsedStep?: number | null; window?: number } = {}) =>
      verifyTotp({ secretBase32: secret, code, nowMs: now, ...extra });

    it('accepts the current code and one step of clock drift either way, with spaces tolerated', () => {
      expect(verify(at(0))).toEqual({ ok: true, step: stepAt(now, 30) });
      expect(verify(at(-1)).ok).toBe(true);
      expect(verify(at(1)).ok).toBe(true);
      expect(verify(`${at(0).slice(0, 3)} ${at(0).slice(3)}`).ok).toBe(true);
    });

    it('rejects codes two steps away, wrong codes and anything that is not six digits', () => {
      expect(verify(at(-2)).ok).toBe(false);
      expect(verify(at(2)).ok).toBe(false);
      expect(verify('000000').ok).toBe(false);
      for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 56 7'])
        expect(verify(bad).ok, bad).toBe(false);
    });

    it('lets a time step be used once: a code at or before the last used step is refused', () => {
      const current = stepAt(now, 30);
      expect(verify(at(0), { lastUsedStep: current - 1 }).ok).toBe(true);
      expect(verify(at(0), { lastUsedStep: current }).ok).toBe(false);
      expect(verify(at(-1), { lastUsedStep: current }).ok).toBe(false);
      expect(verify(at(1), { lastUsedStep: current }).ok).toBe(true); // a newer step is still fine
    });

    it('honours a different step length (used only by tests, refused in production)', () => {
      const code = totpCode(secret, now, 1);
      expect(verifyTotp({ secretBase32: secret, code, nowMs: now, stepSeconds: 1 }).ok).toBe(true);
    });
  });

  it('builds the otpauth URI authenticator apps read', () => {
    const uri = otpauthUri({
      issuer: 'Journal of Tests',
      account: 'ed@example.org',
      secretBase32: 'JBSWY3DPEHPK3PXP',
    });
    expect(uri).toBe(
      'otpauth://totp/Journal%20of%20Tests:ed%40example.org?secret=JBSWY3DPEHPK3PXP&issuer=Journal+of+Tests&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('secret box (encryption at rest and keyed code hashes)', () => {
  it('round-trips a secret, uses a fresh nonce each time, and never contains the plaintext', () => {
    const secret = generateSecret();
    const a = encryptSecret('user-1', secret);
    const b = encryptSecret('user-1', secret);
    expect(a).not.toBe(b);
    expect(a).not.toContain(secret);
    expect(decryptSecret('user-1', a)).toBe(secret);
  });

  it('is bound to its owner and detects tampering', () => {
    const stored = encryptSecret('user-1', generateSecret());
    expect(() => decryptSecret('user-2', stored)).toThrow(); // moved to another account
    const parts = stored.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptSecret('user-1', parts.join('.'))).toThrow();
    expect(() => decryptSecret('user-1', 'v9.x.y.z')).toThrow();
  });

  it('hashes codes with a key, deterministically, after normalising case, spaces and hyphens', () => {
    expect(hashCode('ABCDE12345')).toBe(hashCode('ABCDE12345'));
    expect(hashCode('ABCDE12345')).toMatch(/^[a-f0-9]{64}$/);
    expect(normaliseCode(' abcde-12345 ')).toBe('ABCDE12345');
    expect(hashCode(normaliseCode('abcde-12345'))).toBe(hashCode('ABCDE12345'));
  });

  it('generates readable codes with no look-alike characters and enough entropy', () => {
    const recovery = newRecoveryCode();
    expect(recovery).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(newEnrolmentCode()).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
    const many = new Set(Array.from({ length: 500 }, () => newRecoveryCode()));
    expect(many.size).toBe(500);
  });
});
