-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('AUTHOR', 'EVALUATOR', 'ADMIN');

-- CreateEnum
CREATE TYPE "PaperStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'ADMIN_SCREENING', 'DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT', 'UNDER_REVIEW', 'REVIEWS_COMPLETED', 'DECISION_PENDING', 'REVISION_REQUIRED', 'REVISION_SUBMITTED', 'ACCEPTED', 'REJECTED', 'IN_PRODUCTION', 'PUBLISHED', 'WITHDRAWAL_REQUESTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('INVITED', 'ACCEPTED', 'DECLINED', 'IN_PROGRESS', 'SUBMITTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReviewRecommendation" AS ENUM ('ACCEPT', 'MINOR_REVISION', 'MAJOR_REVISION', 'REJECT');

-- CreateEnum
CREATE TYPE "EditorialDecisionType" AS ENUM ('ACCEPT', 'MINOR_REVISION', 'MAJOR_REVISION', 'REJECT');

-- CreateEnum
CREATE TYPE "ScoreCriterion" AS ENUM ('RESEARCH_ORIGINALITY', 'TECHNICAL_QUALITY', 'METHODOLOGY', 'RESULTS_ANALYSIS', 'WRITING_PRESENTATION', 'REFERENCES_CITATIONS');

-- CreateEnum
CREATE TYPE "RoundStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('PAPER_SUBMITTED', 'DESK_SCREENING_UPDATE', 'REVIEW_INVITATION', 'REVIEW_SUBMITTED', 'REVISION_REQUESTED', 'REVISION_SUBMITTED', 'EDITORIAL_DECISION', 'PAPER_PUBLISHED', 'ASSIGNMENT_REMINDER');

-- CreateTable
CREATE TABLE "User" (
    "id" VARCHAR(36) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'AUTHOR',
    "isEmailVerified" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthorProfile" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "salutation" VARCHAR(20),
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "affiliation" VARCHAR(255) NOT NULL,
    "department" VARCHAR(255),
    "country" VARCHAR(100) NOT NULL,
    "orcid" VARCHAR(19),
    "biography" TEXT,

    CONSTRAINT "AuthorProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvaluatorExpertise" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "discipline" VARCHAR(100) NOT NULL,
    "specializations" TEXT[],
    "maxActiveReviews" INTEGER NOT NULL DEFAULT 3,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "EvaluatorExpertise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "refreshTokenHash" VARCHAR(255) NOT NULL,
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(500),
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvitationToken" (
    "id" VARCHAR(36) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "tokenHash" VARCHAR(255) NOT NULL,
    "purpose" VARCHAR(50) NOT NULL,
    "assignmentId" VARCHAR(36),
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvitationToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Paper" (
    "id" VARCHAR(36) NOT NULL,
    "paperNumber" SERIAL NOT NULL,
    "paperCode" VARCHAR(20) NOT NULL,
    "submittingUserId" VARCHAR(36) NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "abstract" TEXT NOT NULL,
    "subjectCategory" VARCHAR(100) NOT NULL,
    "keywords" TEXT[],
    "status" "PaperStatus" NOT NULL DEFAULT 'DRAFT',
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Paper_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperAuthor" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36),
    "authorOrder" INTEGER NOT NULL,
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "affiliation" VARCHAR(255) NOT NULL,
    "country" VARCHAR(100) NOT NULL,
    "orcid" VARCHAR(19),
    "isCorresponding" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PaperAuthor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperVersion" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "manuscriptFileKey" VARCHAR(500) NOT NULL,
    "blindedFileKey" VARCHAR(500) NOT NULL,
    "rebuttalFileKey" VARCHAR(500),
    "changeSummary" TEXT,
    "fileSizeBytes" BIGINT NOT NULL,
    "fileChecksum" VARCHAR(64) NOT NULL,
    "isLocked" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaperVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewRound" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "paperVersionId" VARCHAR(36) NOT NULL,
    "roundNumber" INTEGER NOT NULL DEFAULT 1,
    "status" "RoundStatus" NOT NULL DEFAULT 'PENDING',
    "targetDeadline" TIMESTAMPTZ NOT NULL,
    "startedAt" TIMESTAMPTZ,
    "completedAt" TIMESTAMPTZ,

    CONSTRAINT "ReviewRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewAssignment" (
    "id" VARCHAR(36) NOT NULL,
    "reviewRoundId" VARCHAR(36) NOT NULL,
    "evaluatorId" VARCHAR(36) NOT NULL,
    "slotNumber" SMALLINT NOT NULL,
    "status" "AssignmentStatus" NOT NULL DEFAULT 'INVITED',
    "invitedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMPTZ,
    "deadlineAt" TIMESTAMPTZ NOT NULL,
    "declineReason" TEXT,
    "cancelledAt" TIMESTAMPTZ,

    CONSTRAINT "ReviewAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" VARCHAR(36) NOT NULL,
    "assignmentId" VARCHAR(36) NOT NULL,
    "evaluatorId" VARCHAR(36) NOT NULL,
    "recommendation" "ReviewRecommendation" NOT NULL,
    "commentsForAuthor" TEXT NOT NULL,
    "confidentialComments" TEXT,
    "submittedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isLocked" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewScore" (
    "id" VARCHAR(36) NOT NULL,
    "reviewId" VARCHAR(36) NOT NULL,
    "criterion" "ScoreCriterion" NOT NULL,
    "score" SMALLINT NOT NULL,
    "remarks" VARCHAR(500),

    CONSTRAINT "ReviewScore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorialDecision" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "reviewRoundId" VARCHAR(36) NOT NULL,
    "editorId" VARCHAR(36) NOT NULL,
    "decisionType" "EditorialDecisionType" NOT NULL,
    "decisionLetter" TEXT NOT NULL,
    "revisionDeadline" TIMESTAMPTZ,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "isOverride" BOOLEAN NOT NULL DEFAULT false,
    "previousDecisionId" VARCHAR(36),
    "overrideReason" TEXT,
    "renderedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditorialDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Publication" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "doi" VARCHAR(100),
    "volume" INTEGER NOT NULL,
    "issue" INTEGER NOT NULL,
    "articleNumber" VARCHAR(50),
    "startPage" INTEGER,
    "endPage" INTEGER,
    "cameraReadyFileKey" VARCHAR(500) NOT NULL,
    "publishedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isUnpublished" BOOLEAN NOT NULL DEFAULT false,
    "unpublishReason" TEXT,
    "unpublishedAt" TIMESTAMPTZ,

    CONSTRAINT "Publication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConflictOfInterest" (
    "id" VARCHAR(36) NOT NULL,
    "evaluatorId" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36),
    "authorId" VARCHAR(36),
    "paperAuthorId" VARCHAR(36),
    "reason" VARCHAR(255) NOT NULL,
    "declaredAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConflictOfInterest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "message" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "actionUrl" VARCHAR(500),
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36),
    "userRole" VARCHAR(50) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "entityType" VARCHAR(100) NOT NULL,
    "entityId" VARCHAR(36) NOT NULL,
    "details" JSONB NOT NULL,
    "ipAddress" VARCHAR(45),
    "userAgent" VARCHAR(500),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE UNIQUE INDEX "AuthorProfile_userId_key" ON "AuthorProfile"("userId");

-- CreateIndex
CREATE INDEX "AuthorProfile_affiliation_idx" ON "AuthorProfile"("affiliation");

-- CreateIndex
CREATE UNIQUE INDEX "EvaluatorExpertise_userId_key" ON "EvaluatorExpertise"("userId");

-- CreateIndex
CREATE INDEX "EvaluatorExpertise_discipline_idx" ON "EvaluatorExpertise"("discipline");

-- CreateIndex
CREATE INDEX "UserSession_userId_isRevoked_idx" ON "UserSession"("userId", "isRevoked");

-- CreateIndex
CREATE INDEX "UserSession_refreshTokenHash_idx" ON "UserSession"("refreshTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "InvitationToken_tokenHash_key" ON "InvitationToken"("tokenHash");

-- CreateIndex
CREATE INDEX "InvitationToken_email_idx" ON "InvitationToken"("email");

-- CreateIndex
CREATE INDEX "InvitationToken_assignmentId_idx" ON "InvitationToken"("assignmentId");

-- CreateIndex
CREATE UNIQUE INDEX "Paper_paperNumber_key" ON "Paper"("paperNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Paper_paperCode_key" ON "Paper"("paperCode");

-- CreateIndex
CREATE INDEX "Paper_submittingUserId_idx" ON "Paper"("submittingUserId");

-- CreateIndex
CREATE INDEX "Paper_status_idx" ON "Paper"("status");

-- CreateIndex
CREATE INDEX "Paper_subjectCategory_idx" ON "Paper"("subjectCategory");

-- CreateIndex
CREATE INDEX "PaperAuthor_email_idx" ON "PaperAuthor"("email");

-- CreateIndex
CREATE INDEX "PaperAuthor_userId_idx" ON "PaperAuthor"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PaperAuthor_paperId_authorOrder_key" ON "PaperAuthor"("paperId", "authorOrder");

-- CreateIndex
CREATE INDEX "PaperVersion_paperId_idx" ON "PaperVersion"("paperId");

-- CreateIndex
CREATE UNIQUE INDEX "PaperVersion_paperId_versionNumber_key" ON "PaperVersion"("paperId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PaperVersion_id_paperId_key" ON "PaperVersion"("id", "paperId");

-- CreateIndex
CREATE INDEX "ReviewRound_paperVersionId_idx" ON "ReviewRound"("paperVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRound_paperId_roundNumber_key" ON "ReviewRound"("paperId", "roundNumber");

-- CreateIndex
CREATE INDEX "ReviewAssignment_evaluatorId_idx" ON "ReviewAssignment"("evaluatorId");

-- CreateIndex
CREATE INDEX "ReviewAssignment_status_idx" ON "ReviewAssignment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewAssignment_reviewRoundId_evaluatorId_key" ON "ReviewAssignment"("reviewRoundId", "evaluatorId");

-- CreateIndex
CREATE UNIQUE INDEX "Review_assignmentId_key" ON "Review"("assignmentId");

-- CreateIndex
CREATE INDEX "Review_evaluatorId_idx" ON "Review"("evaluatorId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewScore_reviewId_criterion_key" ON "ReviewScore"("reviewId", "criterion");

-- CreateIndex
CREATE UNIQUE INDEX "EditorialDecision_previousDecisionId_key" ON "EditorialDecision"("previousDecisionId");

-- CreateIndex
CREATE INDEX "EditorialDecision_paperId_idx" ON "EditorialDecision"("paperId");

-- CreateIndex
CREATE INDEX "EditorialDecision_editorId_idx" ON "EditorialDecision"("editorId");

-- CreateIndex
CREATE INDEX "EditorialDecision_reviewRoundId_idx" ON "EditorialDecision"("reviewRoundId");

-- CreateIndex
CREATE UNIQUE INDEX "Publication_paperId_key" ON "Publication"("paperId");

-- CreateIndex
CREATE UNIQUE INDEX "Publication_doi_key" ON "Publication"("doi");

-- CreateIndex
CREATE INDEX "Publication_volume_issue_idx" ON "Publication"("volume", "issue");

-- CreateIndex
CREATE INDEX "ConflictOfInterest_evaluatorId_idx" ON "ConflictOfInterest"("evaluatorId");

-- CreateIndex
CREATE INDEX "ConflictOfInterest_paperId_idx" ON "ConflictOfInterest"("paperId");

-- CreateIndex
CREATE INDEX "Notification_userId_isRead_createdAt_idx" ON "Notification"("userId", "isRead", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_userId_idx" ON "AuditLog"("userId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt" DESC);

-- AddForeignKey
ALTER TABLE "AuthorProfile" ADD CONSTRAINT "AuthorProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluatorExpertise" ADD CONSTRAINT "EvaluatorExpertise_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvitationToken" ADD CONSTRAINT "InvitationToken_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "ReviewAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_submittingUserId_fkey" FOREIGN KEY ("submittingUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperAuthor" ADD CONSTRAINT "PaperAuthor_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperAuthor" ADD CONSTRAINT "PaperAuthor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperVersion" ADD CONSTRAINT "PaperVersion_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRound" ADD CONSTRAINT "ReviewRound_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (Composite foreign key ensuring ReviewRound.paperVersionId strictly belongs to ReviewRound.paperId)
ALTER TABLE "ReviewRound" ADD CONSTRAINT "fk_review_round_paper_version" FOREIGN KEY ("paperVersionId", "paperId") REFERENCES "PaperVersion"("id", "paperId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAssignment" ADD CONSTRAINT "ReviewAssignment_reviewRoundId_fkey" FOREIGN KEY ("reviewRoundId") REFERENCES "ReviewRound"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAssignment" ADD CONSTRAINT "ReviewAssignment_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "ReviewAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewScore" ADD CONSTRAINT "ReviewScore_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "EditorialDecision_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "EditorialDecision_reviewRoundId_fkey" FOREIGN KEY ("reviewRoundId") REFERENCES "ReviewRound"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "EditorialDecision_editorId_fkey" FOREIGN KEY ("editorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "EditorialDecision_previousDecisionId_fkey" FOREIGN KEY ("previousDecisionId") REFERENCES "EditorialDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Publication" ADD CONSTRAINT "Publication_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConflictOfInterest" ADD CONSTRAINT "ConflictOfInterest_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConflictOfInterest" ADD CONSTRAINT "ConflictOfInterest_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConflictOfInterest" ADD CONSTRAINT "ConflictOfInterest_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConflictOfInterest" ADD CONSTRAINT "ConflictOfInterest_paperAuthorId_fkey" FOREIGN KEY ("paperAuthorId") REFERENCES "PaperAuthor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ==============================================================================
-- CUSTOM POSTGRESQL EXTENSIONS: CONSTRAINTS, PARTIAL INDEXES & TRIGGERS (Phase 2B)
-- ==============================================================================

-- 1. Reviewer slot constraints & partial unique active assignment index
ALTER TABLE "ReviewAssignment" 
ADD CONSTRAINT "chk_review_assignment_slot" 
CHECK ("slotNumber" IN (1, 2));

CREATE UNIQUE INDEX "idx_active_assignment_per_slot" 
ON "ReviewAssignment" ("reviewRoundId", "slotNumber") 
WHERE status IN ('INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

-- 2. Single corresponding author partial unique index
CREATE UNIQUE INDEX "idx_one_corresponding_author_per_paper" 
ON "PaperAuthor" ("paperId") 
WHERE "isCorresponding" = TRUE;

-- 3. Invitation token purpose CHECK constraint
ALTER TABLE "InvitationToken" 
ADD CONSTRAINT "chk_invitation_token_purpose" 
CHECK ("purpose" IN ('EVALUATOR_REGISTRATION', 'REVIEW_INVITATION'));

-- 4. ReviewScore range 1 to 5 CHECK constraint
ALTER TABLE "ReviewScore" 
ADD CONSTRAINT "chk_review_score_range" 
CHECK ("score" >= 1 AND "score" <= 5);

-- 5. Single current decision per review round partial unique index
CREATE UNIQUE INDEX "idx_current_decision_per_round" 
ON "EditorialDecision" ("reviewRoundId") 
WHERE "isCurrent" = TRUE;

-- 6. Editorial decision override consistency CHECK constraint
ALTER TABLE "EditorialDecision" 
ADD CONSTRAINT "chk_editorial_decision_override" 
CHECK (
  ("isOverride" = FALSE AND "overrideReason" IS NULL AND "previousDecisionId" IS NULL) OR 
  ("isOverride" = TRUE AND "overrideReason" IS NOT NULL AND length(trim("overrideReason")) >= 20 AND "previousDecisionId" IS NOT NULL)
);

-- 7. Publication retraction / unpublish consistency CHECK constraint
ALTER TABLE "Publication" 
ADD CONSTRAINT "chk_publication_unpublish" 
CHECK (
  ("isUnpublished" = FALSE AND "unpublishReason" IS NULL AND "unpublishedAt" IS NULL) OR 
  ("isUnpublished" = TRUE AND "unpublishReason" IS NOT NULL AND length(trim("unpublishReason")) >= 20 AND "unpublishedAt" IS NOT NULL)
);

-- 8. Conflict of interest partial unique index (unique per evaluator & paper)
CREATE UNIQUE INDEX "idx_coi_evaluator_paper" 
ON "ConflictOfInterest" ("evaluatorId", "paperId") 
WHERE "paperId" IS NOT NULL;

-- ==============================================================================
-- POSTGRESQL IMMUTABILITY TRIGGERS
-- ==============================================================================

-- Trigger 1: Guard locked PaperVersion from update or deletion
CREATE OR REPLACE FUNCTION fn_prevent_locked_paper_version_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."isLocked" = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: PaperVersion % is locked and cannot be deleted.', OLD.id;
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."isLocked" = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: PaperVersion % is locked and cannot be updated.', OLD.id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_paper_version
BEFORE UPDATE OR DELETE ON "PaperVersion"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_locked_paper_version_mutation();

-- Trigger 2: Guard submitted Review from modification or deletion
CREATE OR REPLACE FUNCTION fn_prevent_locked_review_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."isLocked" = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: Review % is locked and cannot be deleted.', OLD.id;
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."isLocked" = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: Review % is locked and cannot be updated.', OLD.id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review
BEFORE UPDATE OR DELETE ON "Review"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_locked_review_mutation();

-- Trigger 3: Guard ReviewScore records belonging to locked reviews
CREATE OR REPLACE FUNCTION fn_prevent_locked_review_score_mutation()
RETURNS TRIGGER AS $$
DECLARE
  v_locked BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT "isLocked" INTO v_locked FROM "Review" WHERE "id" = OLD."reviewId";
    IF v_locked = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: Cannot delete ReviewScore % because parent Review % is locked.', OLD.id, OLD."reviewId";
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    SELECT "isLocked" INTO v_locked FROM "Review" WHERE "id" = OLD."reviewId";
    IF v_locked = TRUE THEN
      RAISE EXCEPTION 'Immutable violation: Cannot update ReviewScore % because parent Review % is locked.', OLD.id, OLD."reviewId";
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review_score
BEFORE UPDATE OR DELETE ON "ReviewScore"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_locked_review_score_mutation();

-- Trigger 4: Guard EditorialDecision history (only isCurrent: true -> false allowed during override)
CREATE OR REPLACE FUNCTION fn_guard_editorial_decision_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Immutable violation: EditorialDecision % cannot be deleted.', OLD.id;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (OLD."isCurrent" = TRUE AND NEW."isCurrent" = FALSE) AND
       OLD.id = NEW.id AND
       OLD."paperId" = NEW."paperId" AND
       OLD."reviewRoundId" = NEW."reviewRoundId" AND
       OLD."editorId" = NEW."editorId" AND
       OLD."decisionType" = NEW."decisionType" AND
       OLD."decisionLetter" = NEW."decisionLetter" THEN
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Immutable violation: EditorialDecision % is permanent and cannot be modified.', OLD.id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_editorial_decision
BEFORE UPDATE OR DELETE ON "EditorialDecision"
FOR EACH ROW EXECUTE FUNCTION fn_guard_editorial_decision_mutation();

-- Trigger 5: Guard AuditLog write-only / append-only forensic event log
CREATE OR REPLACE FUNCTION fn_audit_log_append_only()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Security error: AuditLog table is append-only. UPDATE and DELETE operations are strictly forbidden.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_log_write_only
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION fn_audit_log_append_only();
