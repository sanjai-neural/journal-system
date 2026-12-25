import type { PaymentStatus } from './enums.js';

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
}

export interface AdminPaymentDTO extends PaperPaymentDTO {
  razorpayPaymentId: string | null;
  waiverReason: string | null;
}

export interface AdminPaymentListItemDTO extends AdminPaymentDTO {
  paperId: string;
  paperCode: string;
  title: string;
  authorName: string;
}
