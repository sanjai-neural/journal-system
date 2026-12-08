# Evaluator Continuity (Requirement 2) — progress log

Append-only; one section per stage, newest at the bottom. Nothing in this project has been pushed.

## Stage 1 — design amendments (done)

Commit `566b422` (original design) amended by commit `cbdd867` — "docs: evaluator continuity design — amendments".

Six corrections applied, all in `docs/EVALUATOR_CONTINUITY_DESIGN.md`, before any code was written:

1. **Decision-letter leak fixed.** The first draft would have let `DecisionLetterService.buildForEvaluator` reuse `renderDecisionLetter`/`AuthorFeedbackService`'s existing both-reviewers projection — that would have handed a continuing or replacement evaluator their peer's `commentsForAuthor`. Replaced with a dedicated query (own assignment only, never the peer's) and a new `perspective: 'AUTHOR' | 'EVALUATOR'` parameter on `renderDecisionLetter` (§6.2). New mutation (m).
2. **Round cap now counts real rounds**, never `roundNumber`. A paper with an editor-only round between two real rounds still gets its full 3 real rounds. Fixed everywhere the cap is mentioned: §2.4 (trigger), §3.3 step 4 (`continueWithPanel`), §5 (`renderDecision`/`overrideDecision`), the §3.1 state diagram. New test row (editor-only round + 3rd real round still allowed) and new mutation (n).
3. **Migration split in two.** Postgres cannot use a newly-added enum value (`DecisionBasis.ADMIN_TERMINATED`) inside the same transaction that added it, so §2.5 now specifies Migration A (`ALTER TYPE ... ADD VALUE` alone) and Migration B (table, column, CHECK, trigger — everything that uses the new value).
4. **`replacedById`'s exact source specified.** At panel-replacement time, read the `AuditLog` row `{entityType: 'ReviewAssignment', entityId: <accepted assignment id>, action: 'REVIEW_ASSIGNMENT_CREATED'}`'s `userId` — written once, at creation, by `createInvitedAssignment`. `NULL` only in a case that cannot occur today (no system-created assignment exists) — stated for completeness (§3.4).
5. **`ReviewPanelMember` DB guards added**, matching this codebase's immutable-table doctrine: `chk_panel_slot_number` (`slotNumber IN (1,2)`), `chk_panel_replace_consistent` (`replacedAt`/`replaceReason` set together or neither), and `trg_guard_review_panel_member` (no DELETE ever; an UPDATE is permitted exactly once, only to close an active row, never to touch `evaluatorId`/`paperId`/`slotNumber`/`assignedAt`/`establishedInRoundId`) (§2.1).
6. Removed the phrase "per the Antigravity protocol" from §11.

Owner decisions A, B (as corrected), C, and "`assignEvaluators` refused once a panel exists" are now recorded as **final** in §0 and §12; nothing from them is still open. The one remaining open question (whether 3 is the right cap number) does not block chunk 1 — it only affects a constant chunk 2 will read.

**Stage gate (internal consistency):** `grep -n "roundNumber.*3\|3.*roundNumber\|> 3\|>= 3"` and a full read of every place "Forbidden"/the decision-letter table appear confirm no contradiction remains between the corrected cap logic and the corrected letter logic anywhere in the document. Doc is 512 lines, `prettier --check` clean.
