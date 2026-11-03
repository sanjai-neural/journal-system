-- ==============================================================================
-- Phase 2B.1 — Database Hardening, Conflict-of-Interest & Integrity Triggers
-- ==============================================================================

-- 1. Review evaluator identity normalization: Drop redundant evaluatorId from Review
ALTER TABLE "Review" DROP CONSTRAINT IF EXISTS "Review_evaluatorId_fkey";
DROP INDEX IF EXISTS "Review_evaluatorId_idx";
ALTER TABLE "Review" DROP COLUMN IF EXISTS "evaluatorId";

-- 2. Conflict of interest: Composite unique key on PaperAuthor and composite foreign key
CREATE UNIQUE INDEX IF NOT EXISTS "PaperAuthor_id_paperId_key" ON "PaperAuthor"("id", "paperId");

CREATE INDEX IF NOT EXISTS "ConflictOfInterest_paperAuthorId_idx" ON "ConflictOfInterest"("paperAuthorId");

-- Check constraint: If paperAuthorId is specified, paperId must also be specified
ALTER TABLE "ConflictOfInterest" 
ADD CONSTRAINT "chk_coi_paper_author_consistency" 
CHECK ("paperAuthorId" IS NULL OR "paperId" IS NOT NULL);

-- Composite foreign key: Ensure paperAuthorId belongs to the same paperId
ALTER TABLE "ConflictOfInterest" 
ADD CONSTRAINT "fk_coi_paper_author_composite" 
FOREIGN KEY ("paperAuthorId", "paperId") 
REFERENCES "PaperAuthor"("id", "paperId") 
ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Review score completeness trigger: Review cannot become submitted / locked until all 6 criteria exist
CREATE OR REPLACE FUNCTION fn_verify_review_score_completeness()
RETURNS TRIGGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF NEW."isLocked" = TRUE AND (OLD."isLocked" = FALSE) THEN
    SELECT count(DISTINCT "criterion") INTO v_count 
    FROM "ReviewScore" 
    WHERE "reviewId" = NEW.id;

    IF v_count <> 6 THEN
      RAISE EXCEPTION 'Review completeness violation: A review cannot be locked or submitted until all 6 criteria are scored. Current count: %.', v_count;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_verify_review_completeness ON "Review";

CREATE TRIGGER trg_verify_review_completeness
BEFORE UPDATE ON "Review"
FOR EACH ROW EXECUTE FUNCTION fn_verify_review_score_completeness();

-- 4. Review round start condition trigger: Cannot transition to IN_PROGRESS until both Slot 1 and Slot 2 are accepted
CREATE OR REPLACE FUNCTION fn_verify_review_round_start()
RETURNS TRIGGER AS $$
DECLARE
  v_slot1_accepted INTEGER;
  v_slot2_accepted INTEGER;
BEGIN
  IF NEW.status = 'IN_PROGRESS' AND OLD.status <> 'IN_PROGRESS' THEN
    SELECT count(*) INTO v_slot1_accepted
    FROM "ReviewAssignment"
    WHERE "reviewRoundId" = NEW.id
      AND "slotNumber" = 1
      AND status IN ('ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

    SELECT count(*) INTO v_slot2_accepted
    FROM "ReviewAssignment"
    WHERE "reviewRoundId" = NEW.id
      AND "slotNumber" = 2
      AND status IN ('ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

    IF v_slot1_accepted = 0 OR v_slot2_accepted = 0 THEN
      RAISE EXCEPTION 'Review round start violation: ReviewRound % cannot transition to IN_PROGRESS until both Slot 1 and Slot 2 have accepted assignments. Slot 1 valid: %, Slot 2 valid: %.', NEW.id, v_slot1_accepted, v_slot2_accepted;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_verify_review_round_start ON "ReviewRound";

CREATE TRIGGER trg_verify_review_round_start
BEFORE UPDATE ON "ReviewRound"
FOR EACH ROW EXECUTE FUNCTION fn_verify_review_round_start();

