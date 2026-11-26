-- Database enforcement of Rule 14 and of the editorial direct path (defence in depth behind the service layer).

-- 1. A peer-review decision belongs to a round; a direct decision belongs to none, is an ACCEPT and carries a reason.
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "chk_editorial_decision_basis" CHECK (
  ("basis" = 'PEER_REVIEW' AND "reviewRoundId" IS NOT NULL AND "directReason" IS NULL)
  OR ("basis" = 'EDITORIAL_DIRECT' AND "reviewRoundId" IS NULL AND "decisionType" = 'ACCEPT'
      AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000
      AND "isOverride" = FALSE)
);

-- One current direct decision per paper (the per-round index does not cover rows without a round).
CREATE UNIQUE INDEX "idx_current_direct_decision_per_paper" ON "EditorialDecision" ("paperId")
  WHERE "isCurrent" = TRUE AND "basis" = 'EDITORIAL_DIRECT';

-- 2. Decision history stays immutable, now including the new columns and a missing round id.
CREATE OR REPLACE FUNCTION fn_guard_editorial_decision_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Immutable violation: EditorialDecision % cannot be deleted.', OLD.id;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (OLD."isCurrent" = TRUE AND NEW."isCurrent" = FALSE) AND
       OLD.id = NEW.id AND
       OLD."paperId" = NEW."paperId" AND
       OLD."reviewRoundId" IS NOT DISTINCT FROM NEW."reviewRoundId" AND
       OLD."editorId" = NEW."editorId" AND
       OLD."decisionType" = NEW."decisionType" AND
       OLD."decisionLetter" = NEW."decisionLetter" AND
       OLD."basis" = NEW."basis" AND
       OLD."directReason" IS NOT DISTINCT FROM NEW."directReason" THEN
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Immutable violation: EditorialDecision % is permanent and cannot be modified.', OLD.id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- 3. "reviewPath" drives the public "not externally peer reviewed" label, so it can only be set once, forwards, before
--    production, and only when the direct decision exists. It can never be removed.
CREATE OR REPLACE FUNCTION fn_guard_paper_review_path()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."reviewPath" <> 'PEER_REVIEWED' THEN
      RAISE EXCEPTION 'Review path violation: a paper cannot be created on the editorial direct path.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."reviewPath" = OLD."reviewPath" THEN
    RETURN NEW;
  END IF;
  IF OLD."reviewPath" <> 'PEER_REVIEWED' THEN
    RAISE EXCEPTION 'Review path violation: paper % was published on the editorial direct path; that cannot be changed.', OLD."id";
  END IF;
  IF OLD."status" IN ('IN_PRODUCTION', 'PUBLISHED') THEN
    RAISE EXCEPTION 'Review path violation: the review path of paper % cannot change in production or after publication.', OLD."id";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "EditorialDecision" d
                 WHERE d."paperId" = OLD."id" AND d."isCurrent" AND d."basis" = 'EDITORIAL_DIRECT') THEN
    RAISE EXCEPTION 'Review path violation: paper % has no editorial-direct decision.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_guard_paper_review_path"
BEFORE INSERT OR UPDATE OF "reviewPath" ON "Paper"
FOR EACH ROW EXECUTE FUNCTION fn_guard_paper_review_path();

-- 4. Rule 14 in the database: besides the status order, entering production or publication needs the evidence of the
--    paper's path. The same rule as modules/publications/publication-evidence.ts.
CREATE OR REPLACE FUNCTION fn_publication_evidence_ok(p_paper_id TEXT, p_path "ReviewPath")
RETURNS BOOLEAN AS $$
DECLARE
  v_type "EditorialDecisionType";
  v_basis "DecisionBasis";
BEGIN
  -- the latest decision that is current (each review round keeps its own)
  SELECT "decisionType", "basis" INTO v_type, v_basis FROM "EditorialDecision"
  WHERE "paperId" = p_paper_id AND "isCurrent"
  ORDER BY "renderedAt" DESC, "id" DESC LIMIT 1;

  IF v_type IS DISTINCT FROM 'ACCEPT' THEN
    RETURN FALSE;
  END IF;
  IF p_path = 'EDITORIAL_DIRECT' THEN
    RETURN v_basis = 'EDITORIAL_DIRECT';
  END IF;
  RETURN v_basis = 'PEER_REVIEW' AND EXISTS (
    SELECT 1 FROM "ReviewRound" r
    WHERE r."paperId" = p_paper_id AND r."status" = 'COMPLETED'
      AND (SELECT count(*) FROM "ReviewAssignment" a
           JOIN "Review" v ON v."assignmentId" = a."id" AND v."isLocked"
           WHERE a."reviewRoundId" = r."id" AND a."status" = 'SUBMITTED') >= 2
  );
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION fn_guard_paper_publication_gate()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" = 'IN_PRODUCTION' AND OLD."status" <> 'IN_PRODUCTION' AND OLD."status" <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can enter IN_PRODUCTION only from ACCEPTED (current status: %).', OLD."id", OLD."status";
  END IF;
  IF NEW."status" = 'PUBLISHED' AND OLD."status" <> 'PUBLISHED' AND OLD."status" <> 'IN_PRODUCTION' THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % can be PUBLISHED only from IN_PRODUCTION (current status: %).', OLD."id", OLD."status";
  END IF;
  IF NEW."status" IN ('IN_PRODUCTION', 'PUBLISHED') AND NEW."status" <> OLD."status"
     AND NOT fn_publication_evidence_ok(NEW."id", NEW."reviewPath") THEN
    RAISE EXCEPTION 'Publication gate violation: Paper % lacks the acceptance evidence its review path (%) requires.', OLD."id", NEW."reviewPath";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
