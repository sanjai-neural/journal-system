-- Conference C3b: ConferenceDecision schema, and the trigger's released-decision condition (amendment d).
-- No code change in this phase reaches ACCEPTED/REJECTED yet (release is C3c); this migration only makes
-- the guard capable of admitting the two statuses once a matching, released decision exists.

-- CreateEnum
CREATE TYPE "ConferenceDecisionOutcome" AS ENUM ('ACCEPT', 'REJECT');

-- CreateTable
CREATE TABLE "ConferenceDecision" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "reviewRoundId" VARCHAR(36) NOT NULL,
    "decidedById" VARCHAR(36) NOT NULL,
    "outcome" "ConferenceDecisionOutcome" NOT NULL,
    "decisionLetter" TEXT NOT NULL,
    "decidedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "isOverride" BOOLEAN NOT NULL DEFAULT false,
    "previousDecisionId" VARCHAR(36),
    "overrideReason" TEXT,
    "releasedAt" TIMESTAMPTZ,

    CONSTRAINT "ConferenceDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConferenceDecision_previousDecisionId_key" ON "ConferenceDecision"("previousDecisionId");

-- CreateIndex
CREATE INDEX "ConferenceDecision_paperId_idx" ON "ConferenceDecision"("paperId");

-- CreateIndex
CREATE INDEX "ConferenceDecision_conferenceId_idx" ON "ConferenceDecision"("conferenceId");

-- CreateIndex
CREATE INDEX "ConferenceDecision_reviewRoundId_idx" ON "ConferenceDecision"("reviewRoundId");

-- CreateIndex
CREATE INDEX "ConferenceDecision_decidedById_idx" ON "ConferenceDecision"("decidedById");

-- AddForeignKey
ALTER TABLE "ConferenceDecision" ADD CONSTRAINT "ConferenceDecision_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecision" ADD CONSTRAINT "ConferenceDecision_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecision" ADD CONSTRAINT "ConferenceDecision_reviewRoundId_fkey" FOREIGN KEY ("reviewRoundId") REFERENCES "ReviewRound"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecision" ADD CONSTRAINT "ConferenceDecision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecision" ADD CONSTRAINT "ConferenceDecision_previousDecisionId_fkey" FOREIGN KEY ("previousDecisionId") REFERENCES "ConferenceDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one CURRENT decision per paper (design §8), same style as idx_current_assignment_per_evaluator.
CREATE UNIQUE INDEX "idx_current_conference_decision_per_paper"
  ON "ConferenceDecision" ("paperId")
  WHERE "isCurrent" = true;

-- Guard widening (layer 3, amendment b carry-over + amendment d, docs/CONFERENCE_REVIEW_DESIGN.md §3/§8):
-- a conference paper may now also reach ACCEPTED/REJECTED, but ONLY with a matching, released decision
-- already on record — the decision itself is part of the guard, not merely the status value. This is the
-- backstop for the entire secrecy mechanism: even a code path that skipped every service-layer check could
-- not move a paper to a decided status without this row already existing. No existing row is affected:
-- no conference paper has ever reached ACCEPTED/REJECTED before this migration.
CREATE OR REPLACE FUNCTION fn_guard_conference_paper_status() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."submissionTarget" = 'CONFERENCE' AND NEW."status" NOT IN (
    'DRAFT', 'SUBMITTED', 'ADMIN_SCREENING', 'DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT',
    'UNDER_REVIEW', 'REVIEWS_COMPLETED', 'DECISION_PENDING',
    'ACCEPTED', 'REJECTED',
    'WITHDRAWAL_REQUESTED', 'WITHDRAWN'
  ) THEN
    RAISE EXCEPTION 'Conference papers cannot move past DECISION_PENDING, ACCEPTED or REJECTED in this phase (got %)', NEW."status";
  END IF;

  IF NEW."submissionTarget" = 'CONFERENCE' AND NEW."status" IN ('ACCEPTED', 'REJECTED') THEN
    IF NOT EXISTS (
      SELECT 1 FROM "ConferenceDecision"
      WHERE "paperId" = NEW."id"
        AND "isCurrent"
        AND "releasedAt" IS NOT NULL
        AND "outcome" = (CASE NEW."status" WHEN 'ACCEPTED' THEN 'ACCEPT' WHEN 'REJECTED' THEN 'REJECT' END)::"ConferenceDecisionOutcome"
    ) THEN
      RAISE EXCEPTION 'A conference paper cannot enter % without a matching, released ConferenceDecision on record', NEW."status";
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
