-- Archive settings: journal details, volumes, issues, Online First and release e-mail bookkeeping.
-- Schema only. Additive: no existing column or row is removed or rewritten. The two old Publication columns
-- ("volume", "issue") become nullable and are kept as deprecated history.
-- Applied before 20261126090100 (backfill) and 20261126090200 (guards).

-- CreateEnum
CREATE TYPE "PublicationFrequency" AS ENUM ('MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL', 'CONTINUOUS');

-- CreateEnum
CREATE TYPE "VolumeStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('DRAFT', 'OPEN', 'SCHEDULED', 'RELEASED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReleaseEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'ARCHIVE_UPDATE';

-- AlterTable
ALTER TABLE "Publication" ADD COLUMN     "cameraReadyPageCount" INTEGER,
ADD COLUMN     "isOnlineFirst" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "issueId" VARCHAR(36),
ADD COLUMN     "legacyBackfilledAt" TIMESTAMPTZ,
ADD COLUMN     "orderInIssue" INTEGER,
ALTER COLUMN "volume" DROP NOT NULL,
ALTER COLUMN "issue" DROP NOT NULL;

-- CreateTable
CREATE TABLE "JournalSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "journalName" VARCHAR(255) NOT NULL,
    "shortName" VARCHAR(60),
    "printIssn" VARCHAR(9),
    "onlineIssn" VARCHAR(9),
    "publisher" VARCHAR(255),
    "doiPrefix" VARCHAR(20),
    "publicationFrequency" "PublicationFrequency",
    "issuesPerVolumeHint" INTEGER,
    "licenseName" VARCHAR(255),
    "licenseUrl" VARCHAR(500),
    "contactEmail" VARCHAR(255),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedById" VARCHAR(36),

    CONSTRAINT "JournalSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Volume" (
    "id" VARCHAR(36) NOT NULL,
    "number" INTEGER NOT NULL,
    "year" INTEGER NOT NULL,
    "title" VARCHAR(255),
    "status" "VolumeStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Volume_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Issue" (
    "id" VARCHAR(36) NOT NULL,
    "volumeId" VARCHAR(36) NOT NULL,
    "number" INTEGER NOT NULL,
    "title" VARCHAR(255),
    "description" TEXT,
    "plannedReleaseAt" TIMESTAMPTZ,
    "scheduledReleaseAt" TIMESTAMPTZ,
    "releasedAt" TIMESTAMPTZ,
    "releasedById" VARCHAR(36),
    "status" "IssueStatus" NOT NULL DEFAULT 'DRAFT',
    "releaseFailureReason" TEXT,
    "releaseFailedAt" TIMESTAMPTZ,
    "releaseAttempts" INTEGER NOT NULL DEFAULT 0,
    "isSpecialIssue" BOOLEAN NOT NULL DEFAULT false,
    "guestEditors" TEXT,
    "editorialNote" TEXT,
    "coverImageKey" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseEmail" (
    "id" VARCHAR(36) NOT NULL,
    "issueId" VARCHAR(36) NOT NULL,
    "publicationId" VARCHAR(36) NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "status" "ReleaseEmailStatus" NOT NULL DEFAULT 'PENDING',
    "claimedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ,
    "error" TEXT,

    CONSTRAINT "ReleaseEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Volume_number_key" ON "Volume"("number");

-- CreateIndex
CREATE INDEX "Issue_status_scheduledReleaseAt_idx" ON "Issue"("status", "scheduledReleaseAt");

-- CreateIndex
CREATE INDEX "Issue_releasedAt_idx" ON "Issue"("releasedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Issue_volumeId_number_key" ON "Issue"("volumeId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ReleaseEmail_issueId_publicationId_key" ON "ReleaseEmail"("issueId", "publicationId");

-- CreateIndex
CREATE INDEX "Publication_issueId_idx" ON "Publication"("issueId");

-- AddForeignKey
ALTER TABLE "Publication" ADD CONSTRAINT "Publication_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalSettings" ADD CONSTRAINT "JournalSettings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_volumeId_fkey" FOREIGN KEY ("volumeId") REFERENCES "Volume"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseEmail" ADD CONSTRAINT "ReleaseEmail_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseEmail" ADD CONSTRAINT "ReleaseEmail_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "Publication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules Prisma cannot express -------------------------------------------------------------

-- Exactly one settings row.
ALTER TABLE "JournalSettings" ADD CONSTRAINT "chk_journal_settings_singleton" CHECK ("id" = 1);
ALTER TABLE "JournalSettings" ADD CONSTRAINT "chk_journal_settings_issue_hint"
  CHECK ("issuesPerVolumeHint" IS NULL OR "issuesPerVolumeHint" BETWEEN 1 AND 366);

ALTER TABLE "Volume" ADD CONSTRAINT "chk_volume_number" CHECK ("number" > 0);
ALTER TABLE "Volume" ADD CONSTRAINT "chk_volume_year" CHECK ("year" BETWEEN 1800 AND 2999);

ALTER TABLE "Issue" ADD CONSTRAINT "chk_issue_number" CHECK ("number" > 0);
-- "releasedAt" is set exactly for a released issue (which may later be closed).
ALTER TABLE "Issue" ADD CONSTRAINT "chk_issue_released_at" CHECK (
  ("status" = 'RELEASED' AND "releasedAt" IS NOT NULL)
  OR "status" = 'CLOSED'
  OR ("status" IN ('DRAFT', 'OPEN', 'SCHEDULED') AND "releasedAt" IS NULL)
);
ALTER TABLE "Issue" ADD CONSTRAINT "chk_issue_scheduled_has_date"
  CHECK ("status" <> 'SCHEDULED' OR "scheduledReleaseAt" IS NOT NULL);

ALTER TABLE "Publication" ADD CONSTRAINT "chk_publication_order_needs_issue"
  CHECK ("orderInIssue" IS NULL OR ("issueId" IS NOT NULL AND "orderInIssue" > 0));
-- One article per position in an issue. NULLs never collide, so only rows with both values are constrained.
-- A constraint (not a partial index) because only a constraint can be deferred while a reorder swaps positions.
ALTER TABLE "Publication" ADD CONSTRAINT "uq_publication_issue_order"
  UNIQUE ("issueId", "orderInIssue") DEFERRABLE INITIALLY IMMEDIATE;
