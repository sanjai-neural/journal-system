-- CreateEnum
CREATE TYPE "SubmissionTarget" AS ENUM ('JOURNAL', 'CONFERENCE');

-- CreateEnum
CREATE TYPE "ConferenceStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SUBMISSIONS_CLOSED', 'IN_REVIEW', 'DECISIONS_RELEASED', 'CAMERA_READY', 'CONFERENCE_HELD', 'PROCEEDINGS_PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ConferenceFileKind" AS ENUM ('CALL_FOR_PAPERS', 'GUIDELINES', 'TEMPLATE', 'OTHER');

-- CreateEnum
CREATE TYPE "AttendanceMode" AS ENUM ('IN_PERSON', 'VIRTUAL', 'HYBRID');

-- AlterTable
ALTER TABLE "Paper" ADD COLUMN     "conferenceId" VARCHAR(36),
ADD COLUMN     "conferenceSequence" INTEGER,
ADD COLUMN     "submissionTarget" "SubmissionTarget" NOT NULL DEFAULT 'JOURNAL',
ADD COLUMN     "trackId" VARCHAR(36),
ALTER COLUMN "subjectCategory" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Conference" (
    "id" VARCHAR(36) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "acronym" VARCHAR(20) NOT NULL,
    "editionYear" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "venue" TEXT,
    "attendanceMode" "AttendanceMode" NOT NULL DEFAULT 'IN_PERSON',
    "city" VARCHAR(100),
    "country" VARCHAR(100),
    "website" VARCHAR(500),
    "contactEmail" VARCHAR(255) NOT NULL,
    "timezone" VARCHAR(50) NOT NULL,
    "startDate" TIMESTAMPTZ,
    "endDate" TIMESTAMPTZ,
    "submissionDeadline" TIMESTAMPTZ NOT NULL,
    "reviewDeadline" TIMESTAMPTZ,
    "notificationDate" TIMESTAMPTZ,
    "cameraReadyDeadline" TIMESTAMPTZ,
    "registrationDeadline" TIMESTAMPTZ,
    "status" "ConferenceStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" VARCHAR(36) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Conference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConferenceTrack" (
    "id" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "topics" TEXT[],
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ConferenceTrack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConferenceFile" (
    "id" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "kind" "ConferenceFileKind" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "fileKey" VARCHAR(500) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "uploadedById" VARCHAR(36) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConferenceFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConferenceDeadlineExtension" (
    "id" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "authorUserId" VARCHAR(36),
    "newSubmissionDeadline" TIMESTAMPTZ NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "revokedAt" TIMESTAMPTZ,
    "revokedById" VARCHAR(36),
    "revokedReason" TEXT,
    "createdById" VARCHAR(36) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConferenceDeadlineExtension_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Conference_slug_key" ON "Conference"("slug");

-- CreateIndex
CREATE INDEX "Conference_status_idx" ON "Conference"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Conference_acronym_editionYear_key" ON "Conference"("acronym", "editionYear");

-- CreateIndex
CREATE INDEX "ConferenceTrack_conferenceId_displayOrder_idx" ON "ConferenceTrack"("conferenceId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ConferenceTrack_conferenceId_name_key" ON "ConferenceTrack"("conferenceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ConferenceTrack_id_conferenceId_key" ON "ConferenceTrack"("id", "conferenceId");

-- CreateIndex
CREATE INDEX "ConferenceFile_conferenceId_kind_idx" ON "ConferenceFile"("conferenceId", "kind");

-- CreateIndex
CREATE INDEX "ConferenceDeadlineExtension_conferenceId_authorUserId_idx" ON "ConferenceDeadlineExtension"("conferenceId", "authorUserId");

-- CreateIndex
CREATE INDEX "Paper_submissionTarget_idx" ON "Paper"("submissionTarget");

-- CreateIndex
CREATE INDEX "Paper_conferenceId_idx" ON "Paper"("conferenceId");

-- CreateIndex
CREATE INDEX "Paper_trackId_conferenceId_idx" ON "Paper"("trackId", "conferenceId");

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_trackId_conferenceId_fkey" FOREIGN KEY ("trackId", "conferenceId") REFERENCES "ConferenceTrack"("id", "conferenceId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conference" ADD CONSTRAINT "Conference_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceTrack" ADD CONSTRAINT "ConferenceTrack_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceFile" ADD CONSTRAINT "ConferenceFile_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceFile" ADD CONSTRAINT "ConferenceFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDeadlineExtension" ADD CONSTRAINT "ConferenceDeadlineExtension_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDeadlineExtension" ADD CONSTRAINT "ConferenceDeadlineExtension_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDeadlineExtension" ADD CONSTRAINT "ConferenceDeadlineExtension_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDeadlineExtension" ADD CONSTRAINT "ConferenceDeadlineExtension_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

