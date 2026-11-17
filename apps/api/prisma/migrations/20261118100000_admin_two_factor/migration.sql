-- Administrator two-factor authentication (TOTP). Schema only: no data, no secrets, no credentials.

-- CreateEnum
CREATE TYPE "TwoFactorStatus" AS ENUM ('AWAITING_ENROLMENT', 'PENDING_CONFIRMATION', 'ACTIVE');

-- CreateTable
CREATE TABLE "AdminTwoFactor" (
    "userId" VARCHAR(36) NOT NULL,
    "status" "TwoFactorStatus" NOT NULL DEFAULT 'AWAITING_ENROLMENT',
    "secretCiphertext" TEXT,
    "enrolledAt" TIMESTAMPTZ,
    "lastUsedStep" BIGINT,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ,
    "enrolmentCodeHash" VARCHAR(64),
    "enrolmentCodeExpiresAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "AdminTwoFactor_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "AdminRecoveryCode" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "codeHash" VARCHAR(64) NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminRecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminRecoveryCode_userId_codeHash_key" ON "AdminRecoveryCode"("userId", "codeHash");
CREATE INDEX "AdminRecoveryCode_userId_usedAt_idx" ON "AdminRecoveryCode"("userId", "usedAt");

-- AddForeignKey
ALTER TABLE "AdminTwoFactor" ADD CONSTRAINT "AdminTwoFactor_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdminRecoveryCode" ADD CONSTRAINT "AdminRecoveryCode_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Integrity rules enforced by the database itself (defence in depth behind the application)
ALTER TABLE "AdminTwoFactor" ADD CONSTRAINT "chk_2fa_active_has_secret"
  CHECK ("status" <> 'ACTIVE' OR ("secretCiphertext" IS NOT NULL AND "enrolledAt" IS NOT NULL));
ALTER TABLE "AdminTwoFactor" ADD CONSTRAINT "chk_2fa_pending_has_secret"
  CHECK ("status" <> 'PENDING_CONFIRMATION' OR "secretCiphertext" IS NOT NULL);
ALTER TABLE "AdminTwoFactor" ADD CONSTRAINT "chk_2fa_failed_attempts_non_negative" CHECK ("failedAttempts" >= 0);

-- Only administrator accounts may carry two-factor data.
CREATE OR REPLACE FUNCTION fn_guard_admin_two_factor_owner() RETURNS trigger AS $$
DECLARE owner_role "UserRole";
BEGIN
  SELECT "role" INTO owner_role FROM "User" WHERE "id" = NEW."userId";
  IF owner_role IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Integrity error: two-factor data can only belong to an administrator account.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_admin_two_factor_owner
  BEFORE INSERT ON "AdminTwoFactor" FOR EACH ROW EXECUTE FUNCTION fn_guard_admin_two_factor_owner();
CREATE TRIGGER trg_guard_admin_recovery_code_owner
  BEFORE INSERT ON "AdminRecoveryCode" FOR EACH ROW EXECUTE FUNCTION fn_guard_admin_two_factor_owner();
