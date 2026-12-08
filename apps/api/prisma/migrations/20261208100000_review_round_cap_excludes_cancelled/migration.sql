-- Evaluator continuity, chunk 2, Stage 0 (docs/EVALUATOR_CONTINUITY_DESIGN.md §2.4 amended). Chunk 1's
-- trg_guard_review_round_cap counted every REAL round regardless of status, including CANCELLED ones (a
-- round closed by endReview/directPublish before it produced any review). A cancelled real round never
-- produced reviews, so it must not consume one of the paper's 3 real-round slots. This refines the same
-- function in place (no new trigger) to count only non-CANCELLED real rounds, and is the single definition
-- chunk 2's service-level checks (continueWithPanel, renderDecision, overrideDecision) must also use.
CREATE OR REPLACE FUNCTION fn_guard_review_round_cap() RETURNS TRIGGER AS $$
DECLARE
  real_round_count INTEGER;
  v_target TEXT;
BEGIN
  IF NEW."isEditorOnly" = FALSE THEN
    SELECT "submissionTarget" INTO v_target FROM "Paper" WHERE "id" = NEW."paperId";
    IF v_target = 'JOURNAL' THEN
      SELECT count(*) INTO real_round_count FROM "ReviewRound"
        WHERE "paperId" = NEW."paperId" AND "isEditorOnly" = FALSE AND "status" != 'CANCELLED';
      IF real_round_count >= 3 THEN
        RAISE EXCEPTION 'A journal paper may not open a 4th REAL review round (it already has % real rounds).', real_round_count;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
