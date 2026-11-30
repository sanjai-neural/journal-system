-- Conference C3a: Program Committee schema, and guard widening through DECISION_PENDING (no further yet).

-- CreateEnum
CREATE TYPE "ConferenceCommitteeStatus" AS ENUM ('INVITED', 'ACCEPTED', 'DECLINED');

-- AlterTable: InvitationToken gains an optional link to a committee-invitation row (alongside the existing
-- optional link to a review-assignment invitation).
ALTER TABLE "InvitationToken" ADD COLUMN "committeeMemberId" VARCHAR(36);

-- Widen the purpose CHECK (chk_invitation_token_purpose, from the init migration) to admit the new
-- Program Committee invitation purpose this table's committeeMemberId column now supports.
ALTER TABLE "InvitationToken" DROP CONSTRAINT "chk_invitation_token_purpose";
ALTER TABLE "InvitationToken" ADD CONSTRAINT "chk_invitation_token_purpose"
CHECK ("purpose" IN ('EVALUATOR_REGISTRATION', 'REVIEW_INVITATION', 'CONFERENCE_PC_INVITATION'));

-- CreateTable
CREATE TABLE "ConferenceCommitteeMember" (
    "id" VARCHAR(36) NOT NULL,
    "conferenceId" VARCHAR(36) NOT NULL,
    "evaluatorId" VARCHAR(36) NOT NULL,
    "status" "ConferenceCommitteeStatus" NOT NULL DEFAULT 'INVITED',
    "trackInterests" TEXT[],
    "invitedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMPTZ,
    "declineReason" TEXT,
    "cancelledAt" TIMESTAMPTZ,

    CONSTRAINT "ConferenceCommitteeMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConferenceCommitteeMember_evaluatorId_idx" ON "ConferenceCommitteeMember"("evaluatorId");

-- CreateIndex
CREATE UNIQUE INDEX "ConferenceCommitteeMember_conferenceId_evaluatorId_key" ON "ConferenceCommitteeMember"("conferenceId", "evaluatorId");

-- CreateIndex
CREATE INDEX "InvitationToken_committeeMemberId_idx" ON "InvitationToken"("committeeMemberId");

-- AddForeignKey
ALTER TABLE "InvitationToken" ADD CONSTRAINT "InvitationToken_committeeMemberId_fkey" FOREIGN KEY ("committeeMemberId") REFERENCES "ConferenceCommitteeMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceCommitteeMember" ADD CONSTRAINT "ConferenceCommitteeMember_conferenceId_fkey" FOREIGN KEY ("conferenceId") REFERENCES "Conference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConferenceCommitteeMember" ADD CONSTRAINT "ConferenceCommitteeMember_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard widening (layer 3, docs/CONFERENCE_REVIEW_DESIGN.md §3/§8, amendment b): a conference paper may now
-- also reach UNDER_REVIEW, REVIEWS_COMPLETED and DECISION_PENDING (review assignment and the automatic
-- round-start/round-complete transitions). ACCEPTED/REJECTED remain refused until C3b, which also adds the
-- released-decision condition. No existing row is affected: every current status is already in the wider set.
CREATE OR REPLACE FUNCTION fn_guard_conference_paper_status() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."submissionTarget" = 'CONFERENCE' AND NEW."status" NOT IN (
    'DRAFT', 'SUBMITTED', 'ADMIN_SCREENING', 'DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT',
    'UNDER_REVIEW', 'REVIEWS_COMPLETED', 'DECISION_PENDING',
    'WITHDRAWAL_REQUESTED', 'WITHDRAWN'
  ) THEN
    RAISE EXCEPTION 'Conference papers cannot move past DECISION_PENDING in this phase (got %)', NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
