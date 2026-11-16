-- AlterTable: Add recoveryEnvelope and recoveryExpiresAt to UserSession for B-3 recovery protocol
ALTER TABLE "UserSession" ADD COLUMN "recoveryEnvelope" TEXT;
ALTER TABLE "UserSession" ADD COLUMN "recoveryExpiresAt" TIMESTAMPTZ;

