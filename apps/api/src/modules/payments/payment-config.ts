import crypto from 'node:crypto';
import { PaymentMode, PublicationMode, type PaymentSettings, type Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { logger } from '../../logger.js';
import { openSecret, sealSecret } from '../../utils/secret-cipher.js';

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
}

const SETTINGS_ID = 'default';

/** One key, one purpose: a value shared with another secret counts as missing. */
export const encryptionReady = (): boolean => {
  const secret = env.PAYMENT_ENCRYPTION_SECRET ?? '';
  return (
    secret.length >= 32 &&
    ![env.JWT_ACCESS_SECRET, env.RECOVERY_ENVELOPE_SECRET, env.TOTP_ENCRYPTION_SECRET].includes(
      secret,
    )
  );
};

const encryptionKey = (): Buffer =>
  Buffer.from(
    crypto.hkdfSync(
      'sha256',
      env.PAYMENT_ENCRYPTION_SECRET!,
      'journal-payments',
      'razorpay-key-secret',
      32,
    ),
  );

/** Names what a stored secret is for, so that neither can be moved to the other's place or mode. */
type SecretKind = 'key-secret' | 'webhook-secret';
const seal = (kind: SecretKind, mode: PaymentMode, secret: string): string =>
  sealSecret(encryptionKey(), `${kind}:${mode}`, secret);

export const sealKeySecret = (mode: PaymentMode, secret: string): string =>
  seal('key-secret', mode, secret);
export const sealWebhookSecret = (mode: PaymentMode, secret: string): string =>
  seal('webhook-secret', mode, secret);

function open(kind: SecretKind, mode: PaymentMode, stored: string): string | null {
  try {
    return openSecret(encryptionKey(), `${kind}:${mode}`, stored);
  } catch {
    logger.error({ mode, kind }, 'A stored Razorpay secret cannot be read: enter it again');
    return null;
  }
}

/** The keys of a mode, or null when there are none this server can read. */
export async function loadKeys(
  client: Prisma.TransactionClient,
  mode: PaymentMode,
): Promise<RazorpayKeys | null> {
  if (!encryptionReady()) return null;
  const row = await client.paymentCredential.findUnique({ where: { mode } });
  if (!row) return null;
  const keySecret = open('key-secret', mode, row.keySecretCiphertext);
  return keySecret === null ? null : { keyId: row.keyId, keySecret };
}

export async function loadWebhookSecret(
  client: Prisma.TransactionClient,
  mode: PaymentMode,
): Promise<string | null> {
  if (!encryptionReady()) return null;
  const row = await client.paymentCredential.findUnique({ where: { mode } });
  return row?.webhookSecretCiphertext
    ? open('webhook-secret', mode, row.webhookSecretCiphertext)
    : null;
}

export type PaymentControls = Pick<
  PaymentSettings,
  'enabled' | 'mode' | 'publicationMode' | 'version'
>;

export async function readControls(client: Prisma.TransactionClient): Promise<PaymentControls> {
  return (
    (await client.paymentSettings.findUnique({ where: { id: SETTINGS_ID } })) ?? {
      enabled: false,
      mode: PaymentMode.TEST,
      publicationMode: PublicationMode.MANUAL,
      version: 1,
    }
  );
}

/**
 * Lock order: these controls first, then the paper, then its PaperPayment row. Payments share the lock; changing the controls takes it
 * alone, so no payment is recorded under a mode that is being switched.
 */
export async function shareControls(tx: Prisma.TransactionClient): Promise<PaymentControls> {
  await tx.$executeRaw`SELECT 1 FROM "PaymentSettings" WHERE "id" = ${SETTINGS_ID} FOR SHARE`;
  return readControls(tx);
}

export async function lockControls(tx: Prisma.TransactionClient): Promise<PaymentControls> {
  await tx.paymentSettings.createMany({ data: { id: SETTINGS_ID }, skipDuplicates: true });
  await tx.$executeRaw`SELECT 1 FROM "PaymentSettings" WHERE "id" = ${SETTINGS_ID} FOR UPDATE`;
  return readControls(tx);
}

export async function saveControls(
  tx: Prisma.TransactionClient,
  data: Omit<PaymentControls, 'version'>,
): Promise<void> {
  await tx.paymentSettings.update({
    where: { id: SETTINGS_ID },
    data: { ...data, version: { increment: 1 } },
  });
}
