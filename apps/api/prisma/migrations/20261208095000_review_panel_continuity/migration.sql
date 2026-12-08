-- Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §2, chunk 1). Schema and migration only: no
-- application behaviour changes in this chunk. Depends on the previous migration having already added
-- DecisionBasis.ADMIN_TERMINATED (committed, so it is usable here).

-- CreateTable
CREATE TABLE "ReviewPanelMember" (
    "id" VARCHAR(36) NOT NULL,
    "paperId" VARCHAR(36) NOT NULL,
    "slotNumber" SMALLINT NOT NULL,
    "evaluatorId" VARCHAR(36) NOT NULL,
    "assignedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "establishedInRoundId" VARCHAR(36) NOT NULL,
    "replacedAt" TIMESTAMPTZ,
    "replacedById" VARCHAR(36),
    "replaceReason" TEXT,

    CONSTRAINT "ReviewPanelMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReviewPanelMember_paperId_idx" ON "ReviewPanelMember"("paperId");

-- CreateIndex
CREATE INDEX "ReviewPanelMember_evaluatorId_idx" ON "ReviewPanelMember"("evaluatorId");

-- CreateIndex
CREATE INDEX "ReviewPanelMember_establishedInRoundId_idx" ON "ReviewPanelMember"("establishedInRoundId");

-- CreateIndex: at most one ACTIVE panel row per paper+slot (design §2.1). Written in SQL because Prisma
-- cannot express a partial unique index, exactly like idx_current_assignment_per_evaluator already does.
CREATE UNIQUE INDEX "idx_current_panel_member_per_slot" ON "ReviewPanelMember"("paperId", "slotNumber")
  WHERE "replacedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "ReviewPanelMember_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "Paper"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "ReviewPanelMember_evaluatorId_fkey" FOREIGN KEY ("evaluatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "ReviewPanelMember_establishedInRoundId_fkey" FOREIGN KEY ("establishedInRoundId") REFERENCES "ReviewRound"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "ReviewPanelMember_replacedById_fkey" FOREIGN KEY ("replacedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK: slotNumber is 1 or 2, mirroring ReviewAssignment (design §2.1, item 5).
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "chk_panel_slot_number" CHECK ("slotNumber" IN (1, 2));

-- CHECK: replacedAt and replaceReason are set together, or neither (design §2.1, item 5). replacedById is
-- deliberately NOT part of this CHECK: it stays NULL even in the closed state when the predecessor simply
-- declined or was cancelled rather than being actively replaced (design §3.4).
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "chk_panel_replace_consistent" CHECK (
  ("replacedAt" IS NULL AND "replaceReason" IS NULL)
  OR ("replacedAt" IS NOT NULL AND "replaceReason" IS NOT NULL)
);

-- Guard (layer 3, same doctrine as fn_prevent_locked_review_mutation / trg_guard_review): ReviewPanelMember
-- rows are permanent history (design §2.1, item 5). No DELETE, ever. An UPDATE is permitted exactly once,
-- only to close an active row (replacedAt NULL -> NOT NULL); it may never touch evaluatorId, paperId,
-- slotNumber, assignedAt or establishedInRoundId, and it may never be applied to an already-closed row.
CREATE OR REPLACE FUNCTION fn_guard_review_panel_member() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Immutable violation: ReviewPanelMember % is permanent history and cannot be deleted.', OLD.id;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."replacedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Immutable violation: ReviewPanelMember % is already closed and cannot be changed again.', OLD.id;
    END IF;
    IF NEW."replacedAt" IS NULL THEN
      RAISE EXCEPTION 'An UPDATE on an active ReviewPanelMember must close it (set replacedAt); it may not leave it active.';
    END IF;
    IF NEW."evaluatorId" IS DISTINCT FROM OLD."evaluatorId"
       OR NEW."paperId" IS DISTINCT FROM OLD."paperId"
       OR NEW."slotNumber" IS DISTINCT FROM OLD."slotNumber"
       OR NEW."assignedAt" IS DISTINCT FROM OLD."assignedAt"
       OR NEW."establishedInRoundId" IS DISTINCT FROM OLD."establishedInRoundId" THEN
      RAISE EXCEPTION 'Only replacedAt, replacedById and replaceReason may change when closing ReviewPanelMember %.', OLD.id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review_panel_member
BEFORE UPDATE OR DELETE ON "ReviewPanelMember"
FOR EACH ROW EXECUTE FUNCTION fn_guard_review_panel_member();

-- AlterTable: the evaluator's final "ready to publish" check (design §4). Nullable, no default, no
-- backfill: a review submitted before this existed genuinely was never asked the question.
ALTER TABLE "Review" ADD COLUMN "readyToPublish" BOOLEAN;

-- Widen chk_editorial_decision_basis (from the direct-publication migration) to admit the new
-- ADMIN_TERMINATED branch (design §2.3): an admin-ended decision is always a REJECT, with a reason in the
-- same 25-2000 character bounds as the direct-publication reason, and reviewRoundId left unconstrained
-- either way (a round may or may not exist yet when the admin ends the paper).
ALTER TABLE "EditorialDecision" DROP CONSTRAINT "chk_editorial_decision_basis";
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "chk_editorial_decision_basis" CHECK (
  ("basis" = 'PEER_REVIEW' AND "reviewRoundId" IS NOT NULL AND "directReason" IS NULL)
  OR ("basis" = 'EDITORIAL_DIRECT' AND "reviewRoundId" IS NULL AND "decisionType" = 'ACCEPT'
      AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000
      AND "isOverride" = FALSE)
  OR ("basis" = 'ADMIN_TERMINATED' AND "decisionType" = 'REJECT'
      AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000)
);

-- Guard (layer 3, design §2.4): a JOURNAL paper may not open a 4th REAL review round. Counts REAL rounds
-- (isEditorOnly = FALSE) by querying existing rows, never the incoming row's own roundNumber — an
-- editor-only round anywhere in the paper's history must not count against, or be counted as, the cap.
CREATE OR REPLACE FUNCTION fn_guard_review_round_cap() RETURNS TRIGGER AS $$
DECLARE
  real_round_count INTEGER;
  v_target TEXT;
BEGIN
  IF NEW."isEditorOnly" = FALSE THEN
    SELECT "submissionTarget" INTO v_target FROM "Paper" WHERE "id" = NEW."paperId";
    IF v_target = 'JOURNAL' THEN
      SELECT count(*) INTO real_round_count FROM "ReviewRound"
        WHERE "paperId" = NEW."paperId" AND "isEditorOnly" = FALSE;
      IF real_round_count >= 3 THEN
        RAISE EXCEPTION 'A journal paper may not open a 4th REAL review round (it already has % real rounds).', real_round_count;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review_round_cap
BEFORE INSERT ON "ReviewRound"
FOR EACH ROW EXECUTE FUNCTION fn_guard_review_round_cap();
