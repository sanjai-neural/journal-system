-- Database enforcement of the archive rules (defence in depth behind the service layer). Created after the backfill.

-- A released issue never goes back, keeps its release date and its citation identity, and is never deleted.
CREATE OR REPLACE FUNCTION fn_guard_issue_lifecycle()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."releasedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Archive rule violation: released issue % cannot be deleted.', OLD."id";
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."releasedAt" IS NOT NULL THEN
    IF NEW."releasedAt" IS DISTINCT FROM OLD."releasedAt" THEN
      RAISE EXCEPTION 'Archive rule violation: the release date of issue % cannot change.', OLD."id";
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'RELEASED' AND NEW."status" = 'CLOSED') THEN
      RAISE EXCEPTION 'Archive rule violation: released issue % cannot return from % to %.', OLD."id", OLD."status", NEW."status";
    END IF;
    IF NEW."volumeId" <> OLD."volumeId" OR NEW."number" <> OLD."number" THEN
      RAISE EXCEPTION 'Archive rule violation: the volume and number of released issue % are part of its citations and cannot change.', OLD."id";
    END IF;
  ELSE
    IF OLD."status" = 'CLOSED' AND (NEW."status" <> 'CLOSED' OR NEW."releasedAt" IS NOT NULL) THEN
      RAISE EXCEPTION 'Archive rule violation: issue % was closed before release and cannot be reopened or released.', OLD."id";
    END IF;
    IF NEW."releasedAt" IS NOT NULL AND NEW."status" <> 'RELEASED' THEN
      RAISE EXCEPTION 'Archive rule violation: issue % can only receive a release date by being released.', OLD."id";
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_issue_lifecycle
BEFORE UPDATE OR DELETE ON "Issue"
FOR EACH ROW EXECUTE FUNCTION fn_guard_issue_lifecycle();

-- The contents of a released issue are fixed. There is no way to move an article in or out of it or to reorder it;
-- retraction keeps the article's slot.
CREATE OR REPLACE FUNCTION fn_guard_released_issue_contents()
RETURNS TRIGGER AS $$
DECLARE
  v_released TIMESTAMPTZ;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."issueId" IS NOT NULL THEN
    IF TG_OP = 'DELETE'
       OR NEW."issueId" IS DISTINCT FROM OLD."issueId"
       OR NEW."orderInIssue" IS DISTINCT FROM OLD."orderInIssue" THEN
      SELECT "releasedAt" INTO v_released FROM "Issue" WHERE "id" = OLD."issueId";
      IF v_released IS NOT NULL THEN
        RAISE EXCEPTION 'Archive rule violation: publication % belongs to a released issue; its place cannot change.', OLD."id";
      END IF;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."issueId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."issueId" IS DISTINCT FROM OLD."issueId") THEN
    SELECT "releasedAt" INTO v_released FROM "Issue" WHERE "id" = NEW."issueId";
    IF v_released IS NOT NULL THEN
      RAISE EXCEPTION 'Archive rule violation: issue % is released; no article can be added to it.', NEW."issueId";
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_released_issue_contents
BEFORE INSERT OR UPDATE OR DELETE ON "Publication"
FOR EACH ROW EXECUTE FUNCTION fn_guard_released_issue_contents();

-- A volume's number and year are part of the citations of its released issues.
CREATE OR REPLACE FUNCTION fn_guard_volume_identity()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW."number" <> OLD."number" OR NEW."year" <> OLD."year")
     AND EXISTS (SELECT 1 FROM "Issue" WHERE "volumeId" = OLD."id" AND "releasedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'Archive rule violation: volume % has released issues; its number and year cannot change.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_volume_identity
BEFORE UPDATE ON "Volume"
FOR EACH ROW EXECUTE FUNCTION fn_guard_volume_identity();
