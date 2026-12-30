import crypto from 'node:crypto';
import { env } from '../../../config/env.js';
import { openSecret, sealSecret } from '../../../utils/secret-cipher.js';

/**
 * Encrypts TOTP secrets at rest (AES-256-GCM) and keys the hashes of recovery and enrolment codes. Two different keys are
 * derived from TOTP_ENCRYPTION_SECRET so one cannot be used for the other's purpose. The ciphertext is bound to the owner
 * (user id as additional authenticated data), so a stolen ciphertext cannot be moved to another account.
 */
const derive = (label: string): Buffer =>
  Buffer.from(crypto.hkdfSync('sha256', env.TOTP_ENCRYPTION_SECRET, 'journal-2fa', label, 32));

let encryptionKey: Buffer | undefined;
let hashKey: Buffer | undefined;
const encKey = (): Buffer => (encryptionKey ??= derive('secret-encryption'));
const macKey = (): Buffer => (hashKey ??= derive('code-hash'));

export const encryptSecret = (userId: string, plaintext: string): string =>
  sealSecret(encKey(), userId, plaintext);

export const decryptSecret = (userId: string, stored: string): string =>
  openSecret(encKey(), userId, stored);

/** Keyed hash (HMAC-SHA-256, hex) for codes that already carry >= 50 bits of entropy. */
export const hashCode = (value: string): string =>
  crypto.createHmac('sha256', macKey()).update(value).digest('hex');

// No I, O, 0 or 1: nothing to misread when a code is copied from paper.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const randomCode = (length: number): string =>
  Array.from({ length }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');

const group = (code: string, size: number): string =>
  code.match(new RegExp(`.{1,${size}}`, 'g'))?.join('-') ?? code;

/** Canonical form: upper case, no spaces or hyphens. */
export const normaliseCode = (value: string): string => value.replace(/[\s-]/g, '').toUpperCase();

/** 10 characters (~50 bits), shown as XXXXX-XXXXX. */
export const newRecoveryCode = (): string => group(randomCode(10), 5);
/** 16 characters (~80 bits), shown as XXXX-XXXX-XXXX-XXXX. */
export const newEnrolmentCode = (): string => group(randomCode(16), 4);
