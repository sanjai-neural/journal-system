-- Multi-journal support, chunk 1 (docs/MULTI_JOURNAL_DESIGN.md §10 chunk 1; AGENTS.md §3.6).
-- Schema + backfill only. Additive: no existing column is removed or rewritten, and the existing
-- "Volume_number_key" global-unique index and chk_paper_subject_category_required_for_journal CHECK are left
-- exactly as they are for now. NOT NULL, the narrowed unique, the composite FKs, the CHECKs that depend on the
-- new columns, and the identity-immutability triggers all come in 20261201181500_journal_guards, applied right
-- after this one, once this migration's own backfill has run.

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateTable
CREATE TABLE "Journal" (
    "id" VARCHAR(36) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "shortName" VARCHAR(60) NOT NULL,
    "printIssn" VARCHAR(9),
    "onlineIssn" VARCHAR(9),
    "publisher" VARCHAR(255),
    "doiPrefix" VARCHAR(20),
    "publicationFrequency" "PublicationFrequency",
    "issuesPerVolumeHint" INTEGER,
    "licenseName" VARCHAR(255),
    "licenseUrl" VARCHAR(500),
    "contactEmail" VARCHAR(255),
    "status" "JournalStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" VARCHAR(36),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Journal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalSubjectCategory" (
    "id" VARCHAR(36) NOT NULL,
    "journalId" VARCHAR(36) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "JournalSubjectCategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Journal_slug_key" ON "Journal"("slug");

-- CreateIndex (shortName uniqueness itself comes in the guards migration, after the default journal exists)
CREATE INDEX "Journal_status_idx" ON "Journal"("status");

-- CreateIndex
CREATE UNIQUE INDEX "JournalSubjectCategory_journalId_name_key" ON "JournalSubjectCategory"("journalId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "JournalSubjectCategory_id_journalId_key" ON "JournalSubjectCategory"("id", "journalId");

-- CreateIndex
CREATE INDEX "JournalSubjectCategory_journalId_displayOrder_idx" ON "JournalSubjectCategory"("journalId", "displayOrder");

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalSubjectCategory" ADD CONSTRAINT "JournalSubjectCategory_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable: Volume gains journalId, nullable for now (backfilled below, NOT NULL in the next migration).
ALTER TABLE "Volume" ADD COLUMN "journalId" VARCHAR(36);

-- AlterTable: Issue gains journalId, denormalized from its Volume (amendment b), nullable for now.
ALTER TABLE "Issue" ADD COLUMN "journalId" VARCHAR(36);

-- AlterTable: Paper gains journalId (required for JOURNAL, NULL for CONFERENCE — CHECK in the next migration),
-- requestedIssueId (a requested placement, never a booking) and subjectCategoryId (new structured subject,
-- side by side with the legacy free-text subjectCategory column).
ALTER TABLE "Paper" ADD COLUMN "journalId" VARCHAR(36),
ADD COLUMN "requestedIssueId" VARCHAR(36),
ADD COLUMN "subjectCategoryId" VARCHAR(36);

-- CreateIndex
CREATE INDEX "Volume_journalId_idx" ON "Volume"("journalId");

-- CreateIndex
CREATE INDEX "Issue_journalId_idx" ON "Issue"("journalId");

-- CreateIndex
CREATE INDEX "Paper_journalId_idx" ON "Paper"("journalId");

-- CreateIndex
CREATE INDEX "Paper_requestedIssueId_journalId_idx" ON "Paper"("requestedIssueId", "journalId");

-- CreateIndex
CREATE INDEX "Paper_subjectCategoryId_journalId_idx" ON "Paper"("subjectCategoryId", "journalId");

-- AddForeignKey (simple, single-column: safe on a nullable column before every row is backfilled, same as how
-- Publication_issueId_fkey was added in 20261126090000 ahead of 20261126090100's own backfill; the composite
-- FKs that depend on Volume/Issue's journalId already matching come in the next migration, after this one's
-- backfill has run).
ALTER TABLE "Volume" ADD CONSTRAINT "Volume_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Data: create the default journal (owner decision, design §5/§10 decision 1: shortName forced to 'JRN',
-- slug fixed to 'journal', regardless of what JournalSettings held, so PaperCodeService's existing JRN- codes
-- continue with zero renumbering). Copied field-for-field from the JournalSettings singleton if it exists;
-- falls back to the same literal default the app's own Zod env schema uses (JOURNAL_NAME's default) if the
-- singleton row was never created (SettingsService only creates it lazily, on first admin use).
INSERT INTO "Journal" ("id", "slug", "name", "shortName", "printIssn", "onlineIssn", "publisher", "doiPrefix",
                       "publicationFrequency", "issuesPerVolumeHint", "licenseName", "licenseUrl", "contactEmail",
                       "status", "version", "createdById", "createdAt", "updatedAt")
SELECT
  gen_random_uuid()::text,
  'journal',
  COALESCE((SELECT "journalName" FROM "JournalSettings" WHERE "id" = 1), 'Journal of Advanced Academic Research'),
  'JRN',
  (SELECT "printIssn" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "onlineIssn" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "publisher" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "doiPrefix" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "publicationFrequency" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "issuesPerVolumeHint" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "licenseName" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "licenseUrl" FROM "JournalSettings" WHERE "id" = 1),
  (SELECT "contactEmail" FROM "JournalSettings" WHERE "id" = 1),
  'ACTIVE',
  1,
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Journal" WHERE "slug" = 'journal');

-- Backfill: every existing Volume belongs to the default journal.
UPDATE "Volume" SET "journalId" = (SELECT "id" FROM "Journal" WHERE "slug" = 'journal')
WHERE "journalId" IS NULL;

-- Backfill: every Issue's journalId is denormalized from its own Volume's, now that every Volume has one.
UPDATE "Issue" i SET "journalId" = v."journalId"
FROM "Volume" v
WHERE v."id" = i."volumeId" AND i."journalId" IS NULL;

-- Backfill: every existing JOURNAL paper belongs to the default journal; CONFERENCE papers stay NULL
-- (already NULL-compatible with chk_paper_journal_target, added in the next migration).
UPDATE "Paper" SET "journalId" = (SELECT "id" FROM "Journal" WHERE "slug" = 'journal')
WHERE "journalId" IS NULL AND "submissionTarget" = 'JOURNAL';

-- Read-only check: zero rows left unbackfilled. Raised as a real migration failure, not a silent gap, so a
-- partially-applied backfill (e.g. an Issue whose Volume itself was somehow never backfilled) is caught here
-- rather than surfacing later as a NOT NULL violation in the next migration.
DO $$
DECLARE unbackfilled_volumes INT;
DECLARE unbackfilled_issues INT;
DECLARE unbackfilled_journal_papers INT;
BEGIN
  SELECT COUNT(*) INTO unbackfilled_volumes FROM "Volume" WHERE "journalId" IS NULL;
  SELECT COUNT(*) INTO unbackfilled_issues FROM "Issue" WHERE "journalId" IS NULL;
  SELECT COUNT(*) INTO unbackfilled_journal_papers FROM "Paper" WHERE "journalId" IS NULL AND "submissionTarget" = 'JOURNAL';

  IF unbackfilled_volumes > 0 THEN
    RAISE EXCEPTION 'Journal migration: % volume(s) left without a journalId after backfill', unbackfilled_volumes;
  END IF;
  IF unbackfilled_issues > 0 THEN
    RAISE EXCEPTION 'Journal migration: % issue(s) left without a journalId after backfill', unbackfilled_issues;
  END IF;
  IF unbackfilled_journal_papers > 0 THEN
    RAISE EXCEPTION 'Journal migration: % JOURNAL paper(s) left without a journalId after backfill', unbackfilled_journal_papers;
  END IF;
END $$;
