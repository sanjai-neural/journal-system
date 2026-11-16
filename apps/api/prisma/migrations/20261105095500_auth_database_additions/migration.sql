-- ==============================================================================
-- Phase 3B — Authentication Database Additions & Session Hardening
-- ==============================================================================

-- 1. Create Enum: AuthTokenType
CREATE TYPE "AuthTokenType" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');

-- 2. Update User: Add emailVerifiedAt timestamp
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMPTZ;

-- 3. Enforce User email verification consistency constraint:
-- Unverified accounts can NEVER have a verification timestamp;
-- Verified accounts can have NULL (legacy accounts) or a timestamp (newly verified).
ALTER TABLE "User" 
ADD CONSTRAINT "chk_user_email_verified_consistency" 
CHECK ("isEmailVerified" = TRUE OR "emailVerifiedAt" IS NULL);

-- 4. Update UserSession: Add familyId as nullable first, backfill, then apply NOT NULL
ALTER TABLE "UserSession" ADD COLUMN "familyId" VARCHAR(36);

-- Backfill any existing session records safely using their session IDs as initial family IDs
UPDATE "UserSession" SET "familyId" = "id" WHERE "familyId" IS NULL;

-- Apply NOT NULL constraint after safe backfill
ALTER TABLE "UserSession" ALTER COLUMN "familyId" SET NOT NULL;

-- Add replacedBySessionId for 1:1 self-referential session rotation
ALTER TABLE "UserSession" ADD COLUMN "replacedBySessionId" VARCHAR(36);

-- Drop old non-unique index and enforce unique index on refreshTokenHash
DROP INDEX IF EXISTS "UserSession_refreshTokenHash_idx";
CREATE UNIQUE INDEX "UserSession_refreshTokenHash_key" ON "UserSession"("refreshTokenHash");

-- Enforce unique index on replacedBySessionId (predecessor can have at most one successor)
CREATE UNIQUE INDEX "UserSession_replacedBySessionId_key" ON "UserSession"("replacedBySessionId");

-- Add index on familyId for session-family queries and revoking compromised session chains
CREATE INDEX "UserSession_familyId_idx" ON "UserSession"("familyId");

-- Add foreign key for session rotation chain (onDelete SetNull)
ALTER TABLE "UserSession" 
ADD CONSTRAINT "UserSession_replacedBySessionId_fkey" 
FOREIGN KEY ("replacedBySessionId") REFERENCES "UserSession"("id") 
ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce session anti-self-replacement check constraint
ALTER TABLE "UserSession" 
ADD CONSTRAINT "chk_session_not_self_replacing" 
CHECK ("replacedBySessionId" IS NULL OR "replacedBySessionId" <> "id");

-- 5. Create Table: AuthToken (strictly for cryptographic token hashes)
CREATE TABLE "AuthToken" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "type" "AuthTokenType" NOT NULL,
    "tokenHash" VARCHAR(255) NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- Unique token hash index (unique btree index, avoiding redundant indexes)
CREATE UNIQUE INDEX "AuthToken_tokenHash_key" ON "AuthToken"("tokenHash");

-- Compound index for fast user & type queries (e.g. invalidating prior pending tokens)
CREATE INDEX "AuthToken_userId_type_idx" ON "AuthToken"("userId", "type");

-- Foreign key linking AuthToken to User with Cascade delete
ALTER TABLE "AuthToken" 
ADD CONSTRAINT "AuthToken_userId_fkey" 
FOREIGN KEY ("userId") REFERENCES "User"("id") 
ON DELETE CASCADE ON UPDATE CASCADE;

