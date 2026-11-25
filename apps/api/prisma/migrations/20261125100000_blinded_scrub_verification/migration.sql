-- Records that a blinded manuscript was anonymised AND independently verified (Rule 8: double-blind).
-- Schema only: no data, no credentials. Existing rows are deliberately NOT backfilled: nothing proves that files stored
-- before this column existed passed the (stricter) verification, so they stay NULL and are never served to evaluators
-- until the author uploads the blinded file again.
ALTER TABLE "PaperVersion" ADD COLUMN "blindedScrubVerifiedAt" TIMESTAMPTZ;
