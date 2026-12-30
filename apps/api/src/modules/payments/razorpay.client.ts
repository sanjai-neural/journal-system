import crypto from 'node:crypto';
import type { PaymentMode, Prisma } from '@prisma/client';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { logger } from '../../logger.js';
import { loadKeys, type RazorpayKeys } from './payment-config.js';

/** Razorpay Orders: https://razorpay.com/docs/api/orders/ (amounts are in paise). */
const API_URL = 'https://api.razorpay.com/v1';

export interface OrderPayment {
  id: string;
  order_id: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amount: number;
  currency: string;
}

const hmac = (secret: string, message: string | Buffer): Buffer =>
  crypto.createHmac('sha256', secret).update(message).digest();

/** Compares a hex HMAC-SHA256 signature without leaking, by timing, how much of it was right. */
export function signatureMatches(
  secret: string,
  message: string | Buffer,
  signature: string,
): boolean {
  const given = Buffer.from(signature, 'hex');
  const expected = hmac(secret, message);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

async function call(
  keys: RazorpayKeys,
  path: string,
  body?: object,
): Promise<{ status: number; json: unknown }> {
  const credentials = Buffer.from(`${keys.keyId}:${keys.keySecret}`);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${credentials.toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, json: await res.json() };
  } catch (error) {
    logger.error({ err: error }, 'Razorpay could not be reached');
    throw unavailable();
  }
}

const unavailable = () =>
  new AppError(
    'The payment service could not be reached. Please try again in a few minutes.',
    HttpStatus.BAD_GATEWAY,
    ErrorCode.PAYMENT_UNAVAILABLE,
  );
const describe = (json: unknown): string =>
  (json as { error?: { description?: string } } | null)?.error?.description ?? 'no description';

function resultOf<T>({ status, json }: { status: number; json: unknown }): T {
  if (status >= 200 && status < 300) return json as T;
  logger.error({ status, reason: describe(json) }, 'Razorpay refused a request');
  throw unavailable();
}

/** Whether Razorpay accepts these keys. Reads one payment and changes nothing. */
export async function keysAccepted(keys: RazorpayKeys): Promise<boolean> {
  const res = await call(keys, '/payments?count=1');
  if (res.status === 401) return false;
  if (res.status >= 200 && res.status < 300) return true;
  logger.error({ status: res.status }, 'Razorpay could not check the keys');
  throw unavailable();
}

/** Razorpay with the stored keys of one mode. */
export async function razorpayFor(client: Prisma.TransactionClient, mode: PaymentMode) {
  const keys = await loadKeys(client, mode);
  if (!keys) {
    throw new AppError(
      'Online payment is not set up yet. Please contact the editorial office.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.PAYMENT_UNAVAILABLE,
    );
  }
  return razorpayWith(keys);
}

export const razorpayWith = (keys: RazorpayKeys) => ({
  keyId: keys.keyId,

  /** `receipt` must be unique at Razorpay, at most 40 characters. */
  async createOrder(input: {
    receipt: string;
    amountInr: number;
    paperCode: string;
  }): Promise<string> {
    const order = resultOf<{ id: string }>(
      await call(keys, '/orders', {
        amount: input.amountInr * 100,
        currency: 'INR',
        receipt: input.receipt,
        notes: { paper: input.paperCode },
      }),
    );
    return order.id;
  },

  /** Null when these keys do not know the order (they belong to another Razorpay account). */
  async orderPayments(orderId: string): Promise<OrderPayment[] | null> {
    const res = await call(keys, `/orders/${orderId}/payments`);
    if (res.status === 400 && /does not exist/i.test(describe(res.json))) return null;
    return resultOf<{ items: OrderPayment[] }>(res).items;
  },
});
