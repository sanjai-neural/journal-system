-- Publication fees (AGENTS.md Rule 14, §3.7). Additive: a journal without a fee behaves exactly as before.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PAYMENT_UPDATE';

CREATE TYPE "PaymentStatus" AS ENUM ('REQUESTED', 'PAID', 'WAIVED');

ALTER TABLE "Journal" ADD COLUMN "publicationFeeInr" INTEGER;
ALTER TABLE "Journal" ADD CONSTRAINT "chk_journal_publication_fee" CHECK ("publicationFeeInr" > 0);

CREATE TABLE "PaperPayment" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "amountInr" INTEGER NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'REQUESTED',
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "razorpayLinkId" VARCHAR(100),
    "razorpayLinkAt" TIMESTAMPTZ,
    "razorpayPaymentId" VARCHAR(100),
    "requestedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMPTZ,
    "waivedAt" TIMESTAMPTZ,
    "waivedById" VARCHAR(36),
    "waiverReason" TEXT,

    CONSTRAINT "PaperPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_paper_payment_amount" CHECK ("amountInr" > 0),
    CONSTRAINT "chk_paper_payment_state" CHECK (
      ("status" = 'REQUESTED' AND "paidAt" IS NULL AND "waivedAt" IS NULL)
      OR ("status" = 'PAID' AND "paidAt" IS NOT NULL AND "razorpayLinkId" IS NOT NULL AND "waivedAt" IS NULL)
      OR ("status" = 'WAIVED' AND "waivedAt" IS NOT NULL AND "waivedById" IS NOT NULL
          AND length(trim("waiverReason")) >= 10 AND "paidAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "PaperPayment_paperId_key" ON "PaperPayment"("paperId");
CREATE UNIQUE INDEX "PaperPayment_razorpayLinkId_key" ON "PaperPayment"("razorpayLinkId");
CREATE INDEX "PaperPayment_status_idx" ON "PaperPayment"("status");
CREATE INDEX "PaperPayment_waivedById_idx" ON "PaperPayment"("waivedById");

ALTER TABLE "PaperPayment" ADD CONSTRAINT "PaperPayment_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaperPayment" ADD CONSTRAINT "PaperPayment_waivedById_fkey" FOREIGN KEY ("waivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backstop for modules/payments/payment-gate.ts: an unpaid fee keeps a paper out of production.
CREATE OR REPLACE FUNCTION fn_guard_paper_fee_settled() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" IN ('IN_PRODUCTION', 'PUBLISHED') AND NEW."status" <> OLD."status"
     AND EXISTS (SELECT 1 FROM "PaperPayment" WHERE "paperId" = NEW."id" AND "status" = 'REQUESTED') THEN
    RAISE EXCEPTION 'Publication gate violation: the publication fee of paper % is neither paid nor waived.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_guard_paper_fee_settled"
BEFORE UPDATE OF "status" ON "Paper"
FOR EACH ROW EXECUTE FUNCTION fn_guard_paper_fee_settled();
