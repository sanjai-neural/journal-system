-- Multi-journal support, chunk 1 (continued): constraints added only after 20261201180700's backfill is
-- confirmed complete. Raw SQL with comments, matching this project's existing guard-migration style
-- (20261126090200_archive_guards, 20261128180700_conference_guards).

-- 1. Volume.journalId and Issue.journalId are now required: every row was backfilled by the previous
--    migration, and its own read-only check already proved zero rows remain unbackfilled.
ALTER TABLE "Volume" ALTER COLUMN "journalId" SET NOT NULL;
ALTER TABLE "Issue" ALTER COLUMN "journalId" SET NOT NULL;

-- 2. Volume.number's uniqueness narrows from global to per-journal (was: a single global sequence).
DROP INDEX "Volume_number_key";
CREATE UNIQUE INDEX "Volume_journalId_number_key" ON "Volume"("journalId", "number");

-- 3. Composite FK targets, so a third table (Paper) can take a true composite foreign key into Volume/Issue
--    (same pattern ConferenceTrack already uses for Paper.trackId + conferenceId).
CREATE UNIQUE INDEX "Volume_id_journalId_key" ON "Volume"("id", "journalId");
CREATE UNIQUE INDEX "Issue_id_journalId_key" ON "Issue"("id", "journalId");

-- 4. Issue.volume becomes a composite FK (volumeId, journalId) -> Volume(id, journalId): Postgres itself now
--    refuses an Issue whose journalId does not match its own Volume's, structurally, not only by convention.
ALTER TABLE "Issue" DROP CONSTRAINT "Issue_volumeId_fkey";
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_volumeId_journalId_fkey" FOREIGN KEY ("volumeId", "journalId") REFERENCES "Volume"("id", "journalId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. The requested-placement backstop (amendment b): Paper.requestedIssueId + journalId -> Issue(id, journalId).
--    Refuses, at the database, a requested issue belonging to a different journal than the paper's own —
--    defence in depth behind the service-layer checks at draft-save and submit (design §4.5), not a
--    replacement for them.
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_requestedIssueId_journalId_fkey" FOREIGN KEY ("requestedIssueId", "journalId") REFERENCES "Issue"("id", "journalId") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Structured subject category, same composite shape.
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_subjectCategoryId_journalId_fkey" FOREIGN KEY ("subjectCategoryId", "journalId") REFERENCES "JournalSubjectCategory"("id", "journalId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. A paper's submissionTarget agrees with whether it has a journal (symmetric to chk_paper_conference_target,
--    which this does not replace, only runs alongside).
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_journal_target" CHECK (
  ("submissionTarget" = 'JOURNAL' AND "journalId" IS NOT NULL)
  OR
  ("submissionTarget" = 'CONFERENCE' AND "journalId" IS NULL)
);

-- 8. A requested issue only ever makes sense for a JOURNAL paper.
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_requested_issue_journal_only" CHECK (
  "requestedIssueId" IS NULL OR "submissionTarget" = 'JOURNAL'
);

-- 9. Loosen (not drop outright the rule, only the column it names) chk_paper_subject_category_required_for_journal:
--    a JOURNAL paper must have one of subjectCategory (legacy free text) or subjectCategoryId (new, structured),
--    never neither. Historical rows keep their free text untouched; new submissions are steered to the new
--    column entirely at the application layer, but nothing here requires both.
ALTER TABLE "Paper" DROP CONSTRAINT "chk_paper_subject_category_required_for_journal";
ALTER TABLE "Paper" ADD CONSTRAINT "chk_paper_subject_required_for_journal" CHECK (
  "submissionTarget" <> 'JOURNAL' OR "subjectCategory" IS NOT NULL OR "subjectCategoryId" IS NOT NULL
);

-- 10. Journal.shortName uniqueness (amendment c): load-bearing for the paper-code prefix, so two journals must
--     never be able to produce identical-looking codes for two unrelated papers. Deferred to here, after the
--     default journal (the only row so far) already exists, purely to keep this migration's "constraints only"
--     framing consistent — there was never a backfill risk for a brand-new table with one row.
CREATE UNIQUE INDEX "Journal_shortName_key" ON "Journal"("shortName");

-- 11. A Volume's journal is immutable once it has issues (same shape as trg_guard_conference_identity,
--     20261128180700_conference_guards/migration.sql, quoted there as the template).
CREATE OR REPLACE FUNCTION fn_guard_volume_journal_immutable() RETURNS TRIGGER AS $$
DECLARE has_issue BOOLEAN;
BEGIN
  SELECT EXISTS (SELECT 1 FROM "Issue" WHERE "volumeId" = OLD."id") INTO has_issue;
  IF has_issue AND NEW."journalId" IS DISTINCT FROM OLD."journalId" THEN
    RAISE EXCEPTION 'A volume''s journal cannot change once it has issues';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_volume_journal_immutable ON "Volume";
CREATE TRIGGER trg_guard_volume_journal_immutable
BEFORE UPDATE OF "journalId" ON "Volume"
FOR EACH ROW EXECUTE FUNCTION fn_guard_volume_journal_immutable();

-- 12. A Journal's slug and shortName are both immutable once any Volume or Paper references it (amendment c
--     extends the slug rule to cover shortName too, one trigger covering both columns).
CREATE OR REPLACE FUNCTION fn_guard_journal_identity() RETURNS TRIGGER AS $$
DECLARE is_referenced BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM "Volume" WHERE "journalId" = OLD."id"
    UNION ALL
    SELECT 1 FROM "Paper" WHERE "journalId" = OLD."id"
  ) INTO is_referenced;

  IF is_referenced THEN
    IF NEW."slug" IS DISTINCT FROM OLD."slug" THEN
      RAISE EXCEPTION 'Journal slug cannot change once a volume or paper references this journal';
    END IF;
    IF NEW."shortName" IS DISTINCT FROM OLD."shortName" THEN
      RAISE EXCEPTION 'Journal shortName cannot change once a volume or paper references this journal';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_journal_identity ON "Journal";
CREATE TRIGGER trg_guard_journal_identity
BEFORE UPDATE OF "slug", "shortName" ON "Journal"
FOR EACH ROW EXECUTE FUNCTION fn_guard_journal_identity();
