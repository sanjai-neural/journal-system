-- Admin-only quality rating of a submitted review. Schema only: no data, no credentials.
-- Stored in its own table so that no existing author/evaluator/public query can ever select it.

-- CreateTable
CREATE TABLE "ReviewQualityRating" (
    "id" VARCHAR(36) NOT NULL,
    "assignmentId" VARCHAR(36) NOT NULL,
    "ratedById" VARCHAR(36) NOT NULL,
    "rating" SMALLINT NOT NULL,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ReviewQualityRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReviewQualityRating_assignmentId_key" ON "ReviewQualityRating"("assignmentId");
CREATE INDEX "ReviewQualityRating_ratedById_idx" ON "ReviewQualityRating"("ratedById");

-- AddForeignKey (RESTRICT: a rating can never silently vanish with a review or an administrator account)
ALTER TABLE "ReviewQualityRating" ADD CONSTRAINT "ReviewQualityRating_assignmentId_fkey"
  FOREIGN KEY ("assignmentId") REFERENCES "ReviewAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReviewQualityRating" ADD CONSTRAINT "ReviewQualityRating_ratedById_fkey"
  FOREIGN KEY ("ratedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity rules enforced by the database itself (defence in depth behind the API validation)
ALTER TABLE "ReviewQualityRating" ADD CONSTRAINT "chk_quality_rating_range" CHECK ("rating" BETWEEN 1 AND 5);

-- Only an ADMINISTRATOR can rate, and only a review that has actually been SUBMITTED; a rating cannot be moved
-- to another review.
CREATE OR REPLACE FUNCTION fn_guard_review_quality_rating() RETURNS trigger AS $$
DECLARE
  assignment_status "AssignmentStatus";
  rater_role "UserRole";
BEGIN
  SELECT "status" INTO assignment_status FROM "ReviewAssignment" WHERE "id" = NEW."assignmentId";
  IF assignment_status IS DISTINCT FROM 'SUBMITTED' THEN
    RAISE EXCEPTION 'Integrity error: only a submitted review can be given a quality rating.';
  END IF;
  SELECT "role" INTO rater_role FROM "User" WHERE "id" = NEW."ratedById";
  IF rater_role IS DISTINCT FROM 'ADMIN' THEN
    RAISE EXCEPTION 'Integrity error: only an administrator can rate the quality of a review.';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."assignmentId" IS DISTINCT FROM OLD."assignmentId" THEN
    RAISE EXCEPTION 'Integrity error: a quality rating cannot be moved to another review.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review_quality_rating
  BEFORE INSERT OR UPDATE ON "ReviewQualityRating"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_review_quality_rating();
