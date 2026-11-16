-- ==============================================================================
-- Phases 5-9 — Review workflow extensions (ADDITIVE / RELAXING ONLY; no data loss)
--   * ReviewDraft: persisted in-progress evaluator reviews (Review.recommendation is NOT NULL)
--   * ReviewRound.isEditorOnly: decision rounds without external reviewers (direct post-revision decision)
--   * Paper: desk-screening notes, revision deadline, withdrawal request bookkeeping
--   * InvitationToken.discipline: persisted expertise hint supplied by the inviting editor
--   * Publication: two-step lifecycle (IN_PRODUCTION metadata first, camera-ready + publish later)
--   * Rule 14 publication gate enforced in PostgreSQL (defence in depth behind the service layer)
-- ==============================================================================

-- 1. ReviewDraft ---------------------------------------------------------------
CREATE TABLE "ReviewDraft" (
    "id" VARCHAR(36) NOT NULL,
    "assignmentId" VARCHAR(36) NOT NULL,
    "recommendation" "ReviewRecommendation",
    "commentsForAuthor" TEXT NOT NULL DEFAULT '',
    "confidentialComments" TEXT NOT NULL DEFAULT '',
    "scores" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ReviewDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReviewDraft_assignmentId_key" ON "ReviewDraft"("assignmentId");

ALTER TABLE "ReviewDraft"
  ADD CONSTRAINT "ReviewDraft_assignmentId_fkey"
  FOREIGN KEY ("assignmentId") REFERENCES "ReviewAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. ReviewRound: editor-only rounds ---------------------------------------------
ALTER TABLE "ReviewRound" ADD COLUMN "isEditorOnly" BOOLEAN NOT NULL DEFAULT false;

-- 3. Paper: screening / revision / withdrawal bookkeeping ----------------------------
ALTER TABLE "Paper"
  ADD COLUMN "screeningNotes" TEXT,
  ADD COLUMN "screenedAt" TIMESTAMPTZ,
  ADD COLUMN "revisionDeadline" TIMESTAMPTZ,
  ADD COLUMN "statusBeforeWithdrawal" "PaperStatus",
  ADD COLUMN "withdrawalReason" TEXT,
  ADD COLUMN "withdrawalRequestedAt" TIMESTAMPTZ,
  ADD COLUMN "withdrawnAt" TIMESTAMPTZ;

-- 4. InvitationToken: expertise hint ------------------------------------------------
ALTER TABLE "InvitationToken" ADD COLUMN "discipline" VARCHAR(100);

-- 5. Publication: two-step production -> publish lifecycle -------------------------------
ALTER TABLE "Publication" ALTER COLUMN "cameraReadyFileKey" DROP NOT NULL;
ALTER TABLE "Publication" ALTER COLUMN "publishedAt" DROP NOT NULL;
ALTER TABLE "Publication" ALTER COLUMN "publishedAt" DROP DEFAULT;
ALTER TABLE "Publication" ADD COLUMN "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Publication" ADD COLUMN "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- A publication cannot carry a publication timestamp without its camera-ready file.
ALTER TABLE "Publication"
  ADD CONSTRAINT "chk_publication_published_requires_file"
  CHECK ("publishedAt" IS NULL OR "cameraReadyFileKey" IS NOT NULL);

-- 6. Rule 14 — Publication gate (PostgreSQL enforcement) -------------------------------
-- A paper may enter IN_PRODUCTION only from ACCEPTED, and PUBLISHED only from IN_PRODUCTION.
CREATE OR REPLACE FUNCTION fn_guard_paper_publication_gate()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" = 'IN_PRODUCTION' AND OLD."status" <> 'IN_PRODUCTION' AND OLD."status" <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can enter IN_PRODUCTION only from ACCEPTED (current status: %).', OLD."id", OLD."status";
  END IF;
  IF NEW."status" = 'PUBLISHED' AND OLD."status" <> 'PUBLISHED' AND OLD."status" <> 'IN_PRODUCTION' THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can be PUBLISHED only from IN_PRODUCTION (current status: %).', OLD."id", OLD."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_paper_publication_gate ON "Paper";
CREATE TRIGGER trg_guard_paper_publication_gate
BEFORE UPDATE OF "status" ON "Paper"
FOR EACH ROW EXECUTE FUNCTION fn_guard_paper_publication_gate();

-- A Publication row may only exist for a paper that has been accepted (or is further along),
-- and may only be stamped as published while the paper is IN_PRODUCTION / PUBLISHED.
CREATE OR REPLACE FUNCTION fn_guard_publication_requires_accepted_paper()
RETURNS TRIGGER AS $$
DECLARE
  v_status "PaperStatus";
BEGIN
  SELECT "status" INTO v_status FROM "Paper" WHERE "id" = NEW."paperId";

  IF v_status IS NULL OR v_status NOT IN ('ACCEPTED', 'IN_PRODUCTION', 'PUBLISHED') THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % has status % and has not been accepted for publication.', NEW."paperId", COALESCE(v_status::text, '<missing>');
  END IF;

  IF NEW."publishedAt" IS NOT NULL AND v_status NOT IN ('IN_PRODUCTION', 'PUBLISHED') THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % must be IN_PRODUCTION before it can be published (status: %).', NEW."paperId", v_status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_publication_gate ON "Publication";
CREATE TRIGGER trg_guard_publication_gate
BEFORE INSERT OR UPDATE ON "Publication"
FOR EACH ROW EXECUTE FUNCTION fn_guard_publication_requires_accepted_paper();

-- 7. Supporting indexes ------------------------------------------------------------------
CREATE INDEX "Paper_submittedAt_idx" ON "Paper"("submittedAt");
CREATE INDEX "ReviewAssignment_reviewRoundId_status_idx" ON "ReviewAssignment"("reviewRoundId", "status");
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");
CREATE INDEX "Publication_publishedAt_idx" ON "Publication"("publishedAt");
