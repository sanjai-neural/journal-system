-- Razorpay orders, webhooks, and Automatic/Manual publication after payment (AGENTS.md §3.7). No row is removed.
CREATE TYPE "PublicationMode" AS ENUM ('MANUAL', 'AUTOMATIC');

ALTER TABLE "PaymentSettings" ADD COLUMN "publicationMode" "PublicationMode" NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "PaymentCredential" ADD COLUMN "webhookSecretCiphertext" TEXT;

CREATE TABLE "PaymentOrder" (
    "id" VARCHAR(36) NOT NULL,
    "paymentId" VARCHAR(36) NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "razorpayOrderId" VARCHAR(100) NOT NULL,
    "amountInr" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    "razorpayPaymentId" VARCHAR(100),
    "paidAt" TIMESTAMPTZ,

    CONSTRAINT "PaymentOrder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_payment_order_amount" CHECK ("amountInr" > 0),
    CONSTRAINT "chk_payment_order_paid" CHECK (("paidAt" IS NULL) = ("razorpayPaymentId" IS NULL))
);
CREATE UNIQUE INDEX "PaymentOrder_razorpayOrderId_key" ON "PaymentOrder"("razorpayOrderId");
CREATE UNIQUE INDEX "PaymentOrder_razorpayPaymentId_key" ON "PaymentOrder"("razorpayPaymentId");
CREATE INDEX "PaymentOrder_paymentId_idx" ON "PaymentOrder"("paymentId");
ALTER TABLE "PaymentOrder" ADD CONSTRAINT "PaymentOrder_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "PaperPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PaymentWebhookEvent" (
    "mode" "PaymentMode" NOT NULL,
    "eventId" VARCHAR(100) NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "razorpayOrderId" VARCHAR(100),
    "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("mode", "eventId")
);
CREATE INDEX "PaymentWebhookEvent_mode_receivedAt_idx" ON "PaymentWebhookEvent"("mode", "receivedAt");

CREATE TABLE "PublicationPlan" (
    "paperId" VARCHAR(36) NOT NULL,
    "doi" VARCHAR(100),
    "articleNumber" VARCHAR(50),
    "cameraReadyFileKey" VARCHAR(500) NOT NULL,
    "cameraReadyPageCount" INTEGER,
    "approvedById" VARCHAR(36) NOT NULL,
    "approvedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicationPlan_pkey" PRIMARY KEY ("paperId")
);
CREATE INDEX "PublicationPlan_approvedById_idx" ON "PublicationPlan"("approvedById");
ALTER TABLE "PublicationPlan" ADD CONSTRAINT "PublicationPlan_paperId_fkey"
  FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PublicationPlan" ADD CONSTRAINT "PublicationPlan_approvedById_fkey"
  FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A payment is now proved by Razorpay's payment id; payment links are no longer made.
ALTER TABLE "PaperPayment" DROP CONSTRAINT "chk_paper_payment_state";
ALTER TABLE "PaperPayment" ADD CONSTRAINT "chk_paper_payment_state" CHECK (
  ("status" = 'REQUESTED' AND "paidAt" IS NULL AND "waivedAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'PAID' AND "paidAt" IS NOT NULL AND "razorpayPaymentId" IS NOT NULL AND "waivedAt" IS NULL)
  OR ("status" = 'WAIVED' AND "waivedAt" IS NOT NULL AND "waivedById" IS NOT NULL
      AND length(trim("waiverReason")) >= 10 AND "paidAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "paidAt" IS NULL AND "waivedAt" IS NULL)
);

-- Production is entered from ACCEPTED (free or waived) or PAID_AWAITING_PUBLICATION. The rest is unchanged.
CREATE OR REPLACE FUNCTION fn_guard_paper_publication_gate()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" = 'IN_PRODUCTION' AND OLD."status" NOT IN ('IN_PRODUCTION', 'ACCEPTED', 'PAID_AWAITING_PUBLICATION') THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can enter IN_PRODUCTION only from ACCEPTED or PAID_AWAITING_PUBLICATION (current status: %).', OLD."id", OLD."status";
  END IF;
  IF NEW."status" = 'PUBLISHED' AND OLD."status" <> 'PUBLISHED' AND OLD."status" <> 'IN_PRODUCTION' THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can be PUBLISHED only from IN_PRODUCTION (current status: %).', OLD."id", OLD."status";
  END IF;
  IF NEW."status" IN ('IN_PRODUCTION', 'PUBLISHED') AND NEW."status" <> OLD."status"
     AND NOT fn_publication_evidence_ok(NEW."id", NEW."reviewPath") THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % lacks the acceptance evidence its review path (%) requires.', OLD."id", NEW."reviewPath";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fn_guard_paper_fee_settled() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" IN ('IN_PRODUCTION', 'PUBLISHED') AND NEW."status" <> OLD."status"
     AND EXISTS (SELECT 1 FROM "PaperPayment" WHERE "paperId" = NEW."id" AND "status" NOT IN ('PAID', 'WAIVED')) THEN
    RAISE EXCEPTION 'Publication gate violation: the publication fee of paper % is neither paid nor waived.', OLD."id";
  END IF;
  IF NEW."status" = 'PAID_AWAITING_PUBLICATION' AND NEW."status" <> OLD."status"
     AND (OLD."status" NOT IN ('ACCEPTED', 'WITHDRAWAL_REQUESTED')
          OR NOT EXISTS (SELECT 1 FROM "PaperPayment" WHERE "paperId" = NEW."id" AND "status" = 'PAID')) THEN
    RAISE EXCEPTION 'Publication gate violation: paper % is not an accepted paper with a paid fee.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
