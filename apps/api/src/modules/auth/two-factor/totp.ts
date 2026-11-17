import crypto from 'node:crypto';

/** RFC 4648 base32 (what authenticator apps expect for the shared secret). */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret (the size RFC 4226 recommends), base32 encoded. */
export function generateSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** RFC 4226 HOTP with HMAC-SHA1. */
export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', secret).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export const stepAt = (nowMs: number, stepSeconds: number): number =>
  Math.floor(nowMs / 1000 / stepSeconds);

/** RFC 6238 TOTP for the time step containing `nowMs`. */
export function totpCode(
  secretBase32: string,
  nowMs: number,
  stepSeconds = 30,
  digits = 6,
): string {
  return hotp(base32Decode(secretBase32), stepAt(nowMs, stepSeconds), digits);
}

export type TotpResult = { ok: true; step: number } | { ok: false };

/**
 * Accepts the code for the current time step or one step either side (clock drift), and refuses any step that is not
 * newer than `lastUsedStep`: a code works once. Comparison is constant-time.
 */
export function verifyTotp(input: {
  secretBase32: string;
  code: string;
  nowMs: number;
  stepSeconds?: number;
  window?: number;
  lastUsedStep?: number | null;
}): TotpResult {
  const code = input.code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false };
  const stepSeconds = input.stepSeconds ?? 30;
  const window = input.window ?? 1;
  const secret = base32Decode(input.secretBase32);
  const current = stepAt(input.nowMs, stepSeconds);
  let match: number | null = null;
  for (let step = current - window; step <= current + window; step += 1) {
    const expected = Buffer.from(hotp(secret, step));
    // evaluate every candidate: the time taken must not depend on which one matched
    if (crypto.timingSafeEqual(expected, Buffer.from(code)) && match === null) match = step;
  }
  if (match === null) return { ok: false };
  if (
    input.lastUsedStep !== undefined &&
    input.lastUsedStep !== null &&
    match <= input.lastUsedStep
  ) {
    return { ok: false };
  }
  return { ok: true, step: match };
}

/** The otpauth:// URI that authenticator apps (and QR codes) consume. */
export function otpauthUri(input: {
  issuer: string;
  account: string;
  secretBase32: string;
  stepSeconds?: number;
}): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  const params = new URLSearchParams({
    secret: input.secretBase32,
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(input.stepSeconds ?? 30),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
