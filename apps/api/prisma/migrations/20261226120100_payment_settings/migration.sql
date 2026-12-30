-- Razorpay keys and controls in the admin dashboard, and fees that stop being due (AGENTS.md §3.7). No row is removed.
CREATE TYPE "PaymentMode" AS ENUM ('TEST', 'LIVE');

CREATE TABLE "PaymentSettings" (
    "id" VARCHAR(36) NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mode" "PaymentMode" NOT NULL DEFAULT 'TEST',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_payment_settings_single" CHECK ("id" = 'default')
);

CREATE TABLE "PaymentCredential" (
    "mode" "PaymentMode" NOT NULL,
    "keyId" VARCHAR(100) NOT NULL,
    "keySecretCiphertext" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentCredential_pkey" PRIMARY KEY ("mode"),
    -- a live key saved as a test key would take real money from someone who thinks they are testing
    CONSTRAINT "chk_payment_credential_key_mode" CHECK (
      ("mode" = 'TEST' AND "keyId" LIKE 'rzp\_test\_%') OR ("mode" = 'LIVE' AND "keyId" LIKE 'rzp\_live\_%')
    )
);

ALTER TABLE "PaperPayment" ADD COLUMN "cancelledAt" TIMESTAMPTZ;
ALTER TABLE "PaperPayment" DROP CONSTRAINT "chk_paper_payment_state";
ALTER TABLE "PaperPayment" ADD CONSTRAINT "chk_paper_payment_state" CHECK (
  ("status" = 'REQUESTED' AND "paidAt" IS NULL AND "waivedAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'PAID' AND "paidAt" IS NOT NULL AND "razorpayLinkId" IS NOT NULL AND "waivedAt" IS NULL)
  OR ("status" = 'WAIVED' AND "waivedAt" IS NOT NULL AND "waivedById" IS NOT NULL
      AND length(trim("waiverReason")) >= 10 AND "paidAt" IS NULL AND "cancelledAt" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "paidAt" IS NULL AND "waivedAt" IS NULL)
);

-- Only PAID and WAIVED settle a fee; naming them (not the unsettled ones) keeps later states safe by default.
CREATE OR REPLACE FUNCTION fn_guard_paper_fee_settled() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" IN ('IN_PRODUCTION', 'PUBLISHED') AND NEW."status" <> OLD."status"
     AND EXISTS (SELECT 1 FROM "PaperPayment" WHERE "paperId" = NEW."id" AND "status" NOT IN ('PAID', 'WAIVED')) THEN
    RAISE EXCEPTION 'Publication gate violation: the publication fee of paper % is neither paid nor waived.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
