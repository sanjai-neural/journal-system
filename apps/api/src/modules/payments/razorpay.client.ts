import { env } from '../../config/env.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { logger } from '../../logger.js';

/** Razorpay Payment Links: https://razorpay.com/docs/api/payments/payment-links/ (amounts are in paise). */
const LINKS_URL = 'https://api.razorpay.com/v1/payment_links';
export const LINK_LIFETIME_SECONDS = 24 * 60 * 60;

export interface PaymentLink {
  id: string;
  short_url: string;
  status: 'created' | 'partially_paid' | 'expired' | 'cancelled' | 'paid';
  amount: number;
  currency: string;
  payments?: Array<{ payment_id: string }> | null;
}

export const razorpayConfigured = (): boolean =>
  Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
/** Test keys move no real money. */
export const razorpayTestMode = (): boolean =>
  Boolean(env.RAZORPAY_KEY_ID?.startsWith('rzp_test_'));

async function call(path: string, body?: object): Promise<{ status: number; json: unknown }> {
  if (!razorpayConfigured()) {
    throw new AppError(
      'Online payment is not set up yet. Please contact the editorial office.',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.PAYMENT_UNAVAILABLE,
    );
  }
  const credentials = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
  try {
    const res = await fetch(`${LINKS_URL}${path}`, {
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

function linkFrom({ status, json }: { status: number; json: unknown }): PaymentLink {
  if (status >= 200 && status < 300) return json as PaymentLink;
  logger.error({ status, reason: describe(json) }, 'Razorpay refused a request');
  throw unavailable();
}

export const razorpay = {
  async create(input: {
    referenceId: string;
    amountInr: number;
    description: string;
    customer: { name: string; email: string };
    returnUrl: string;
  }): Promise<PaymentLink> {
    return linkFrom(
      await call('', {
        amount: input.amountInr * 100,
        currency: 'INR',
        accept_partial: false,
        expire_by: Math.floor(Date.now() / 1000) + LINK_LIFETIME_SECONDS,
        reference_id: input.referenceId,
        description: input.description,
        customer: input.customer,
        notify: { sms: false, email: false },
        reminder_enable: false,
        callback_url: input.returnUrl,
        callback_method: 'get',
      }),
    );
  },

  /** Null when these keys do not know the link (for example after changing from test to live keys). */
  async fetch(linkId: string): Promise<PaymentLink | null> {
    const res = await call(`/${linkId}`);
    if (res.status === 400 && /does not exist/i.test(describe(res.json))) return null;
    return linkFrom(res);
  },

  async cancel(linkId: string): Promise<void> {
    linkFrom(await call(`/${linkId}/cancel`, {}));
  },
};
