-- Conference C3c: batch decision release (docs/CONFERENCE_REVIEW_DESIGN.md §5, amendments d/f).
-- 1. ConferenceDecisionEmail outbox (per decision/recipient, claim-before-send, same shape as ReleaseEmail
--    but with attempts/lastError since a FAILED row here is retried explicitly, never just logged).
-- 2. Immutability trigger on ConferenceDecision: once released, a decision is permanent — no code path in
--    this phase ever needs to change paperId/outcome/decisionLetter/isCurrent/releasedAt or delete the row
--    after release, and the trigger makes that true even for a bug or a raw SQL statement.

-- CreateTable
CREATE TABLE "ConferenceDecisionEmail" (
    "id" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "conferenceDecisionId" VARCHAR(36) NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "recipientName" VARCHAR(255) NOT NULL,
    "status" "ReleaseEmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMPTZ,
    "sentAt" TIMESTAMPTZ,
    "lastError" TEXT,

    CONSTRAINT "ConferenceDecisionEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConferenceDecisionEmail_conferenceId_paperId_key" ON "ConferenceDecisionEmail"("conferenceId", "paperId");

-- CreateIndex
CREATE INDEX "ConferenceDecisionEmail_status_idx" ON "ConferenceDecisionEmail"("status");

-- AddForeignKey
ALTER TABLE "ConferenceDecisionEmail" ADD CONSTRAINT "ConferenceDecisionEmail_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecisionEmail" ADD CONSTRAINT "ConferenceDecisionEmail_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceDecisionEmail" ADD CONSTRAINT "ConferenceDecisionEmail_conferenceDecisionId_fkey" FOREIGN KEY ("conferenceDecisionId") REFERENCES "ConferenceDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Immutability (C3c): once releasedAt is set, a ConferenceDecision is permanent. No existing row is
-- affected (no decision has ever been released before this migration — release does not exist yet).
CREATE OR REPLACE FUNCTION fn_guard_conference_decision_immutable() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."releasedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'A released ConferenceDecision cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."releasedAt" IS NOT NULL AND (
    NEW."paperId" IS DISTINCT FROM OLD."paperId" OR
    NEW."outcome" IS DISTINCT FROM OLD."outcome" OR
    NEW."decisionLetter" IS DISTINCT FROM OLD."decisionLetter" OR
    NEW."isCurrent" IS DISTINCT FROM OLD."isCurrent" OR
    NEW."releasedAt" IS DISTINCT FROM OLD."releasedAt"
  ) THEN
    RAISE EXCEPTION 'A released ConferenceDecision is immutable: paperId, outcome, decisionLetter, isCurrent and releasedAt cannot change once released';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_conference_decision_immutable
  BEFORE UPDATE OR DELETE ON "ConferenceDecision"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_conference_decision_immutable();
