import type { PaymentMode, PaymentStatus, PublicationMode } from './enums.js';

/** A publication fee. Never part of any evaluator or public DTO. Amounts are whole rupees. */
export interface PaperPaymentDTO {
  status: PaymentStatus;
  amountInr: number;
  /** Paid (or to be paid) with Razorpay test keys: no real money moved. */
  isTest: boolean;
  requestedAt: string;
  paidAt: string | null;
  waivedAt: string | null;
}

export interface AuthorPaymentDTO extends PaperPaymentDTO {
  canPay: boolean;
  /** Paying now would use Razorpay's Test mode: no real money moves. */
  testMode: boolean;
}

export interface AdminPaymentDTO extends PaperPaymentDTO {
  razorpayPaymentId: string | null;
  waiverReason: string | null;
  /** Razorpay ids of real payments received while no fee was due (left acceptance, waived, or paid twice). */
  refundsDue: string[];
}

export interface AdminPaymentListItemDTO extends AdminPaymentDTO {
  paperId: string;
  paperCode: string;
  title: string;
  authorName: string;
}

/** What the browser needs to open Razorpay's payment window. The key id is public; the secret stays on the server. */
export interface CheckoutDTO {
  keyId: string;
  orderId: string;
  amountInr: number;
  journalName: string;
  description: string;
  payer: { name: string; email: string };
  testMode: boolean;
}

export interface VerifyPaymentPayload {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

/** What an administrator approved for publication as soon as the fee is paid (Automatic mode). */
export interface PublicationPlanDTO {
  doi: string | null;
  articleNumber: string | null;
  approvedAt: string;
}

/** The saved Razorpay keys of one mode. The secrets are never returned. */
export interface PaymentKeysDTO {
  keyId: string;
  /** False when the server's encryption secret changed: the keys must be entered again. */
  readable: boolean;
  savedAt: string;
  webhookReady: boolean;
  lastWebhookAt: string | null;
}

export interface PaymentSettingsDTO {
  /** False until PAYMENT_ENCRYPTION_SECRET is set on the server; keys cannot be saved before that. */
  encryptionReady: boolean;
  enabled: boolean;
  mode: PaymentMode;
  publicationMode: PublicationMode;
  version: number;
  keys: Record<PaymentMode, PaymentKeysDTO | null>;
}

export interface UpdatePaymentSettingsPayload {
  expectedVersion: number;
  enabled?: boolean;
  mode?: PaymentMode;
  publicationMode?: PublicationMode;
  /** Must be "LIVE" when switching to Live mode. */
  confirmation?: string;
}

export interface SavePaymentKeysPayload {
  keyId: string;
  keySecret: string;
}
