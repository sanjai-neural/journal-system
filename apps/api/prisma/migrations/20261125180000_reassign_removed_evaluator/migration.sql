-- An evaluator an editor REMOVED (assignment CANCELLED) can be invited again in the same review round; the cancelled row
-- stays untouched as history and the new invitation is a new row.
--
-- The full unique index on (reviewRoundId, evaluatorId) is replaced by a partial one that ignores only CANCELLED rows,
-- so the database still allows at most ONE current record per evaluator per round. DECLINED rows stay inside the index:
-- an evaluator who declined cannot be invited again in that round (a replacement is assigned, business rule 5).
--
-- Schema only: no data is changed. Existing rows already satisfy the new index (the old one was stricter).
-- The slot index (idx_active_assignment_per_slot), the round-start trigger and the review triggers are untouched.

-- created BEFORE the old index is dropped, so there is no moment without protection
CREATE UNIQUE INDEX "idx_current_assignment_per_evaluator"
  ON "ReviewAssignment" ("reviewRoundId", "evaluatorId")
  WHERE "status" <> 'CANCELLED';

DROP INDEX "ReviewAssignment_reviewRoundId_evaluatorId_key";
