-- Conference guards (raw SQL, schema-only): CHECK constraints + defence-in-depth triggers.
-- No data is written here; all constraints and triggers below hold on the current data (verified before deploy).

-- 1. A paper's submissionTarget agrees with whether it has a conference/track.
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_conference_target" CHECK (
  ("submissionTarget" = 'CONFERENCE' AND "conferenceId" IS NOT NULL AND "trackId" IS NOT NULL)
  OR
  ("submissionTarget" = 'JOURNAL' AND "conferenceId" IS NULL AND "trackId" IS NULL)
);

-- 2. subjectCategory stays mandatory for a JOURNAL paper; optional for CONFERENCE (the track is used instead).
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_subject_category_required_for_journal" CHECK (
  "submissionTarget" <> 'JOURNAL' OR "subjectCategory" IS NOT NULL
);

-- 3. Conference acronym format: 2-12 uppercase letters.
ALTER TABLE "Conference" ADD CONSTRAINT "chk_conference_acronym_format" CHECK ("acronym" ~ '^[A-Z]{2,12}$');

-- 4. Full pairwise date ordering (not adjacent-only), so a gap in the optional dates cannot hide an
--    inconsistency between the dates on either side of it. endDate >= startDate is one of these 15 pairs.
ALTER TABLE "Conference" ADD CONSTRAINT "chk_conference_deadline_order" CHECK (
  ("submissionDeadline" IS NULL OR "reviewDeadline" IS NULL OR "submissionDeadline" <= "reviewDeadline") AND
  ("submissionDeadline" IS NULL OR "notificationDate" IS NULL OR "submissionDeadline" <= "notificationDate") AND
  ("submissionDeadline" IS NULL OR "cameraReadyDeadline" IS NULL OR "submissionDeadline" <= "cameraReadyDeadline") AND
  ("submissionDeadline" IS NULL OR "startDate" IS NULL OR "submissionDeadline" <= "startDate") AND
  ("submissionDeadline" IS NULL OR "endDate" IS NULL OR "submissionDeadline" <= "endDate") AND
  ("reviewDeadline" IS NULL OR "notificationDate" IS NULL OR "reviewDeadline" <= "notificationDate") AND
  ("reviewDeadline" IS NULL OR "cameraReadyDeadline" IS NULL OR "reviewDeadline" <= "cameraReadyDeadline") AND
  ("reviewDeadline" IS NULL OR "startDate" IS NULL OR "reviewDeadline" <= "startDate") AND
  ("reviewDeadline" IS NULL OR "endDate" IS NULL OR "reviewDeadline" <= "endDate") AND
  ("notificationDate" IS NULL OR "cameraReadyDeadline" IS NULL OR "notificationDate" <= "cameraReadyDeadline") AND
  ("notificationDate" IS NULL OR "startDate" IS NULL OR "notificationDate" <= "startDate") AND
  ("notificationDate" IS NULL OR "endDate" IS NULL OR "notificationDate" <= "endDate") AND
  ("cameraReadyDeadline" IS NULL OR "startDate" IS NULL OR "cameraReadyDeadline" <= "startDate") AND
  ("cameraReadyDeadline" IS NULL OR "endDate" IS NULL OR "cameraReadyDeadline" <= "endDate") AND
  ("startDate" IS NULL OR "endDate" IS NULL OR "startDate" <= "endDate")
);

-- 5. Extension reason must be a real explanation.
ALTER TABLE "ConferenceDeadlineExtension" ADD CONSTRAINT "chk_conference_extension_reason" CHECK (
  length("reason") >= 25
);

-- 6. acronym/editionYear/slug immutability once a paper exists; slug also immutable once the conference has
--    ever left DRAFT (the status machine never returns to DRAFT, so "has been published" = "status <> DRAFT").
CREATE OR REPLACE FUNCTION fn_guard_conference_identity() RETURNS TRIGGER AS $$
DECLARE
  has_paper BOOLEAN;
BEGIN
  SELECT EXISTS (SELECT 1 FROM "Paper" WHERE "conferenceId" = OLD.id) INTO has_paper;

  IF has_paper THEN
    IF NEW."acronym" IS DISTINCT FROM OLD."acronym" THEN
      RAISE EXCEPTION 'Conference acronym cannot change once a paper has been submitted to it';
    END IF;
    IF NEW."editionYear" IS DISTINCT FROM OLD."editionYear" THEN
      RAISE EXCEPTION 'Conference edition year cannot change once a paper has been submitted to it';
    END IF;
    IF NEW."slug" IS DISTINCT FROM OLD."slug" THEN
      RAISE EXCEPTION 'Conference slug cannot change once a paper has been submitted to it';
    END IF;
  END IF;

  IF OLD."status" <> 'DRAFT' AND NEW."slug" IS DISTINCT FROM OLD."slug" THEN
    RAISE EXCEPTION 'Conference slug cannot change once the conference has left DRAFT';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_conference_identity ON "Conference";
CREATE TRIGGER trg_guard_conference_identity
BEFORE UPDATE OF "acronym", "editionYear", "slug" ON "Conference"
FOR EACH ROW EXECUTE FUNCTION fn_guard_conference_identity();

-- 7. Defence in depth (layer 3): a CONFERENCE paper's status can never leave the allowed set, even through a
--    bug that skips the service-layer guards. Journal papers are untouched (no submissionTarget filter needed
--    there; the EXCEPTION only fires for CONFERENCE rows).
CREATE OR REPLACE FUNCTION fn_guard_conference_paper_status() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."submissionTarget" = 'CONFERENCE' AND NEW."status" NOT IN (
    'DRAFT', 'SUBMITTED', 'ADMIN_SCREENING', 'DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT',
    'WITHDRAWAL_REQUESTED', 'WITHDRAWN'
  ) THEN
    RAISE EXCEPTION 'Conference papers cannot move past AWAITING_REVIEWER_ASSIGNMENT in this phase (got %)', NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_conference_paper_status ON "Paper";
CREATE TRIGGER trg_guard_conference_paper_status
BEFORE UPDATE OF "status" ON "Paper"
FOR EACH ROW EXECUTE FUNCTION fn_guard_conference_paper_status();
