# Evaluator Continuity Design (Requirement 2) — DESIGN ONLY, nothing built

> Status: A/B/C and the "beyond A/B/C" decisions in §12 are **final**, confirmed by the owner (see
> the amendments note at the end of §12). No feature code was written for this document — chunk 1
> (schema + migration + backfill) is the first to build anything, as a separate, later step. Scope:
> **JOURNAL papers only.** Conference review (Program Committee, `ConferenceDecision`, batch release)
> is untouched — proven untouched in §10.

## 0. The requirement, restated precisely

The same two evaluators review a JOURNAL paper in round 1 and in every subsequent revision round
until the paper leaves the review process. Each evaluator gives a final "ready to publish" check.
The admin may decline (reject) or end the paper at any stage. An unavailable evaluator is replaced
by the admin, audited. Double-blind rules are unchanged. Defaults adopted, per the task:

| | Default | Reversible by |
|---|---|---|
| A | **Final:** "Ready to publish" is a recommendation only; the admin still decides; Rule 14 gate unchanged | dropping the highlight in `DecisionStudio.tsx` and the DTO field — no schema change needed to reverse |
| B | **Final:** a continuing or replacement evaluator, for a completed earlier round, sees only the editors' letter and **their own** `commentsForAuthor` (never the peer's comments, never a peer label, never scores, confidential comments or any identity) — plus the latest blinded manuscript. | removing the new `DecisionLetterService.buildForEvaluator` access path; nothing else depends on it |
| C | **Final:** cap of 3 real (`isEditorOnly = false`) review rounds, never counted by `roundNumber`; once a paper has had 3 real rounds, the admin may only ACCEPT or REJECT | raising/removing the constant and the one CHECK/trigger pair in §2.5 |

---

## 1. Current-state inventory

### 1.1 Round lifecycle today (unchanged by this design unless noted)

| Transition | Where | Trigger backstop |
|---|---|---|
| Round created (round 1) | `AssignmentsService.assignEvaluators` (`assignments.service.ts:565-718`), admin picks `evaluatorIds` freely | none — this is the open point this design must close |
| Round created (ad hoc, single slot) | `AssignmentsService.assignSlot` (`:999-1243`) | none |
| PENDING → IN_PROGRESS | `ReviewRoundService.tryStartRound` (`review-round.service.ts:79-129`), once both slots are `COMMITTED_ASSIGNMENT_STATUSES` | `trg_verify_review_round_start` |
| IN_PROGRESS → COMPLETED | `ReviewRoundService.tryCompleteRound` (`:131-187`), once both slots are `SUBMITTED` | none named, but `trg_guard_review`/`trg_guard_review_score` make a submitted review immutable |
| Decision on a completed round | `DecisionsService.renderDecision` (`decisions.service.ts:134-245`); requires `paper.status === DECISION_PENDING` and `round.status === COMPLETED` | — |
| Revision round *without* re-review | `DecisionsService.startEditorOnlyRound` (`:387-456`) — creates a round with `isEditorOnly: true`, `status: COMPLETED` immediately, no assignments | — |
| Revision round *with* re-review | Admin calls `assignEvaluators`/`assignSlot` again on a `REVISION_SUBMITTED` paper — **today, free evaluator choice, no continuity** | — |
| Slot replacement (decline/unavailable, same round) | `AssignmentsService.replaceSlot` (`:723-854`) | — |
| Slot change (any time, with reason if committed) | `AssignmentsService.assignSlot` (`:999-1243`) | — |
| Evaluator deactivated mid-paper | `AdminUsersService.deactivate` (`admin-users.service.ts:167-255`) cancels open assignments, lists vacated slots; admin manually refills via `replaceSlot` | — |
| Paper ends outright | Today: `DESK_REJECTED` (screening only, `screening.service.ts`), the formal `REJECT` decision (requires `DECISION_PENDING`), or author-initiated withdrawal (`paper-withdrawal.service.ts`) confirmed by admin. **There is no admin-initiated "reject right now, mid-round" action** — the gap this design must close (§5). | `trg_guard_conference_paper_status` (conference only) |

### 1.2 Evaluator eligibility/validation (reused unchanged)

`AssignmentsService.loadAndValidateEvaluators` (`:245-355`) — role, active+available, (conference Program-Committee-membership), `ConflictService.evaluate` (declared conflict, is-author, shared e-mail domain, already-assigned/declined-this-round, same-affiliation-overridable), capacity (`maxActiveReviews`, default 3). This is called by `assignEvaluators`, `replaceSlot`, and `assignSlot`; this design's new auto-reassignment reuses it unchanged.

### 1.3 Cross-reviewer and cross-round blindness today

`ReviewsService.getPeerReview` (`reviews.service.ts:501-532`) scopes its peer lookup to `reviewRoundId: assignment.reviewRound.id` — it **already** cannot leak a different round's peer review; this is an accidental but correct precedent this design's own "no earlier-round reports" rule rests on. `ReviewsService.openManuscript`/`PaperVersionsService.downloadManuscript` already restrict an `EVALUATOR` role to `blindedFileKey` only (`paper-versions.service.ts:402`) — rebuttal letters and supplementary files stay admin/author-only; unaffected by this design.

### 1.4 Decision letters — author-only today

`DecisionLetterService.build` (`decision-letter.service.ts:22-82`) is gated entirely by `AuthorFeedbackService.getFeedback(paperId, userId)` (owning author only — `decision-letter.test.ts` "belongs to the owning author alone" proves a 403 for an evaluator). Default B requires a **new** evaluator-facing access path (§6, §9) — this does not loosen the existing author path.

### 1.5 `EditorialDecision.basis` and its CHECK (what the new admin-end action must fit inside)

`chk_editorial_decision_basis` (`20261127090100_direct_publication_guards/migration.sql:4-9`):
```sql
("basis" = 'PEER_REVIEW' AND "reviewRoundId" IS NOT NULL AND "directReason" IS NULL)
OR ("basis" = 'EDITORIAL_DIRECT' AND "reviewRoundId" IS NULL AND "decisionType" = 'ACCEPT'
    AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000
    AND "isOverride" = FALSE)
```
A third branch is needed for admin-end-at-any-stage (§5, §2.5).

### 1.6 The exact precedent for "end the paper, cancel what's open" — `DirectPublishService`

`DirectPublishService.publishDirectly` (`direct-publish.service.ts:63-170`) already does, for the *opposite* outcome (force-ACCEPT instead of force-REJECT): locks the paper, computes `open` assignments, requires `confirmCancelOpenReviews` when any exist (`direct-publish.rules.ts`'s `directPublishState`), cancels each via `AssignmentsService.cancelInTransaction`, closes open rounds to `RoundStatus.CANCELLED` with a `REVIEW_ROUND_CANCELLED` audit entry, then writes the `EditorialDecision` and transitions status. §5's new action is this same shape with the opposite `EditorialDecisionType`.

### 1.7 Out of scope, confirmed by reading

`evaluator-applications/*` (how someone *becomes* an evaluator) and all of `conferences`/`conference-*` review code are untouched by this design; §10 proves the conference side stays untouched.

### 1.8 Lock-order rule (design §11 of `MULTI_JOURNAL_DESIGN.md`)

"Lock the children before the parent." Every new read/write this design adds happens **inside a transaction that already locks the `Paper` row first** (`PaperStatusService.lock`), in the same functions that do so today. `ReviewPanelMember`'s only parent is `Paper` itself (already locked); no new code path locks a `Journal` row together with `Paper` rows, so the rule is not newly implicated — confirmed, not assumed, in §7.

---

## 2. Data model

### 2.1 `ReviewPanelMember` (new table)

```prisma
model ReviewPanelMember {
  id            String    @id @default(uuid()) @db.VarChar(36)
  paperId       String    @db.VarChar(36)
  paper         Paper     @relation(fields: [paperId], references: [id], onDelete: Restrict)
  slotNumber    Int       @db.SmallInt                // 1 or 2, mirrors ReviewAssignment
  evaluatorId   String    @db.VarChar(36)
  evaluator     User      @relation("PanelMember", fields: [evaluatorId], references: [id], onDelete: Restrict)
  assignedAt    DateTime  @default(now()) @db.Timestamptz
  /// The round whose BOTH-ACCEPTED moment put this evaluator on the panel for this slot (bootstrap or replacement).
  establishedInRoundId String @db.VarChar(36)
  establishedInRound   ReviewRound @relation(fields: [establishedInRoundId], references: [id], onDelete: Restrict)
  replacedAt    DateTime? @db.Timestamptz
  replacedById  String?   @db.VarChar(36)              // admin who replaced them; NULL while active
  replacedBy    User?     @relation("PanelReplacedBy", fields: [replacedById], references: [id], onDelete: Restrict)
  replaceReason String?   @db.Text

  @@index([paperId])
  @@index([evaluatorId])
}
```
Plus a partial unique index (written in SQL, as `idx_current_assignment_per_evaluator` already is):
```sql
CREATE UNIQUE INDEX "idx_current_panel_member_per_slot" ON "ReviewPanelMember" ("paperId", "slotNumber")
  WHERE "replacedAt" IS NULL;
```
At most one **active** panel row per paper+slot; nothing is ever deleted (mirrors Rule 5's treatment of `ReviewAssignment` — history preserved). "Current panel" = `WHERE paperId = X AND replacedAt IS NULL` (0, 1, or 2 rows; 2 once bootstrapped).

**Why a table and not two columns on `Paper`:** replacement history needs an audit trail (who, when, why) exactly like `ReviewAssignment` already does for the *round-local* record; a `Paper.panelEvaluator1Id`/`panelEvaluator2Id` pair would overwrite history on every replacement, violating the same principle Rule 5 already protects.

**DB guards (new — same doctrine as every other immutable/append-only table in this codebase):**
```sql
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "chk_panel_slot_number" CHECK ("slotNumber" IN (1, 2));
ALTER TABLE "ReviewPanelMember" ADD CONSTRAINT "chk_panel_replace_consistent" CHECK (
  ("replacedAt" IS NULL AND "replaceReason" IS NULL)
  OR ("replacedAt" IS NOT NULL AND "replaceReason" IS NOT NULL)
);
-- replacedById is intentionally NOT part of this CHECK: it is NULL even in the closed state when the
-- predecessor simply declined/was cancelled rather than being replaced by an admin action (§3.4).

CREATE OR REPLACE FUNCTION trg_guard_review_panel_member() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ReviewPanelMember rows are never deleted (history is permanent).';
  END IF;
  -- TG_OP = 'UPDATE' from here on
  IF OLD."replacedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'A closed ReviewPanelMember row cannot be changed again.';
  END IF;
  IF NEW."replacedAt" IS NULL THEN
    RAISE EXCEPTION 'An UPDATE on an active ReviewPanelMember row must close it (set replacedAt); it may not leave it active.';
  END IF;
  IF NEW."evaluatorId" IS DISTINCT FROM OLD."evaluatorId"
     OR NEW."paperId" IS DISTINCT FROM OLD."paperId"
     OR NEW."slotNumber" IS DISTINCT FROM OLD."slotNumber"
     OR NEW."assignedAt" IS DISTINCT FROM OLD."assignedAt"
     OR NEW."establishedInRoundId" IS DISTINCT FROM OLD."establishedInRoundId" THEN
    RAISE EXCEPTION 'Only replacedAt/replacedById/replaceReason may change when closing a panel row.';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_guard_review_panel_member
  BEFORE UPDATE OR DELETE ON "ReviewPanelMember"
  FOR EACH ROW EXECUTE FUNCTION trg_guard_review_panel_member();
```
An UPDATE is permitted exactly once per row, and only to close it (`NULL → replacedAt` set); a second UPDATE on an already-closed row, a DELETE, or an UPDATE that touches any identity column is rejected at the database level regardless of what the service layer does — the same two-layer doctrine as everywhere else in this codebase.

### 2.2 `Review.readyToPublish` (new column, nullable)

```prisma
readyToPublish Boolean?   // NULL = never asked (every review submitted before this shipped); else the evaluator's answer
```
Nullable, not backfilled: a pre-existing submitted `Review` genuinely was never asked this question, and a default of `false` would misrepresent that as a negative answer. The API makes it a **required** field in the submit-review request body going forward (Zod `.boolean()`, no `.optional()`) — nullability exists only to describe historical rows honestly, not to make it optional for new submissions.

### 2.3 `DecisionBasis.ADMIN_TERMINATED` (new enum value) + amended CHECK

```prisma
enum DecisionBasis {
  PEER_REVIEW
  EDITORIAL_DIRECT
  ADMIN_TERMINATED   // new: §5's "end the paper at any stage"
}
```
```sql
ALTER TABLE "EditorialDecision" DROP CONSTRAINT "chk_editorial_decision_basis";
ALTER TABLE "EditorialDecision" ADD CONSTRAINT "chk_editorial_decision_basis" CHECK (
  ("basis" = 'PEER_REVIEW' AND "reviewRoundId" IS NOT NULL AND "directReason" IS NULL)
  OR ("basis" = 'EDITORIAL_DIRECT' AND "reviewRoundId" IS NULL AND "decisionType" = 'ACCEPT'
      AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000
      AND "isOverride" = FALSE)
  OR ("basis" = 'ADMIN_TERMINATED' AND "decisionType" = 'REJECT'
      AND "directReason" IS NOT NULL AND length(trim("directReason")) >= 25 AND length("directReason") <= 2000)
);
```
`reviewRoundId` is left unconstrained for `ADMIN_TERMINATED` (nullable either way): a round may or may not exist yet when the admin ends the paper. `directReason`'s column comment ("ADMIN-ONLY. Why the paper was accepted without review.") is updated to also cover "or ended outright" — reused, not duplicated.

### 2.4 Round cap (constant, not a column) + its DB backstop

**Correction from the first draft:** the cap counts **REAL rounds** (`isEditorOnly = false`), never `roundNumber`. A paper that reaches an editor-only round (`startEditorOnlyRound`, unchanged) between two real rounds still gets its full 3 real rounds — `roundNumber` and "how many real rounds has this paper had" are different numbers the moment one editor-only round exists, and the cap is about the latter.

**Correction from chunk 2, Stage 0:** a real round also does not count toward the cap while it is `CANCELLED`. A cancelled round (closed by `endReview`/`DirectPublishService.publishDirectly` before it produced any review, per §1.6) was opened but never evaluated — counting it would let a paper that never actually got a 3rd round of reviews permanently lose its 3rd chance because an earlier round happened to be cut short. "Real, non-cancelled round count" is therefore the one definition used everywhere the cap is checked: this trigger, `continueWithPanel` (§3.3 step 4), and `renderDecision`/`overrideDecision` (§5).

`MAX_REAL_REVIEW_ROUNDS = 3` in `review-round.service.ts`, next to `STANDARD_SLOTS`. No per-paper override column: the task gives one number for all journal papers, and the owner can raise the constant if that changes (§12 flags this exact trade-off as a question).

Backstop trigger (mirrors `trg_verify_review_round_start`'s style exactly — note it counts rows, not reads the incoming row's own `roundNumber`; migration `20261208100000_review_round_cap_excludes_cancelled` refines chunk 1's function in place to add the `status != 'CANCELLED'` clause):
```sql
CREATE OR REPLACE FUNCTION fn_guard_review_round_cap() RETURNS trigger AS $$
DECLARE real_round_count integer;
BEGIN
  IF NEW."isEditorOnly" = FALSE
     AND (SELECT "submissionTarget" FROM "Paper" WHERE id = NEW."paperId") = 'JOURNAL' THEN
    SELECT count(*) INTO real_round_count FROM "ReviewRound"
      WHERE "paperId" = NEW."paperId" AND "isEditorOnly" = FALSE AND "status" != 'CANCELLED';
    IF real_round_count >= 3 THEN
      RAISE EXCEPTION 'A journal paper may not open a 4th REAL review round (it already has % real rounds).', real_round_count;
    END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER trg_guard_review_round_cap BEFORE INSERT ON "ReviewRound"
  FOR EACH ROW EXECUTE FUNCTION trg_guard_review_round_cap();
```
The service-level 409 (§5) is the clean layer; this is the backstop, following this codebase's established two/three-layer doctrine (§1.8's lock-order section cites the same doctrine's conference analogue). A new test row proves the distinction directly: a paper with one editor-only round and two real rounds still opens its 3rd real round successfully (trigger does not fire — real-round count is 2, not 3); mutation (n), §10.2, proves the trigger would wrongly block it if it counted `roundNumber` instead. A further test row (chunk 2, Stage 0) proves a paper with one CANCELLED real round and two COMPLETED real rounds still opens its 3rd real (non-cancelled) round.

### 2.5 Migration plan — **two migration files**, plus one data-backfill script (see §11)

**Correction from the first draft:** Postgres cannot use a newly-added enum value inside the same transaction that added it (`ALTER TYPE ... ADD VALUE` takes effect only after that transaction commits — each Prisma migration runs in its own transaction, so a CHECK constraint referencing `'ADMIN_TERMINATED'` in the *same* migration file as the `ADD VALUE` would fail to apply). This forces exactly two migration files, in order:

**Migration A — enum value alone:**
```sql
ALTER TYPE "DecisionBasis" ADD VALUE 'ADMIN_TERMINATED';
```
Nothing else in this file. Reversibility: cannot be cleanly reversed in Postgres — documented as a one-way step, consistent with how every other enum addition in this codebase has been treated (none has ever been reversed).

**Migration B — everything that uses the new value, plus the rest of §2's schema changes:**

| Step | What | Reversibility |
|---|---|---|
| 1 | `CREATE TABLE "ReviewPanelMember"` + FKs + partial unique index + the two CHECKs and the no-delete/limited-update trigger (§2.1 amended) | drop table (cascades the trigger/index) |
| 2 | `ALTER TABLE "Review" ADD COLUMN "readyToPublish" BOOLEAN` (nullable, additive) | drop column |
| 3 | Drop + recreate `chk_editorial_decision_basis` with the `ADMIN_TERMINATED` branch (now valid — Migration A already committed) | drop + recreate the old version |
| 4 | Create `trg_guard_review_round_cap` (real-round count, §2.4 amended) | drop trigger + function |

**Backfill (not DDL, not either migration file):** for every JOURNAL paper with at least one `ReviewRound` that has a committed (`ACCEPTED`/`IN_PROGRESS`/`SUBMITTED`) assignment, take its **latest such round**, and for each of its slots 1 and 2 with a committed assignment, insert one active `ReviewPanelMember` row (`establishedInRoundId` = that round's id, `assignedAt` = that assignment's `respondedAt`, `replacedById`/`replacedAt`/`replaceReason` all `NULL`). A paper with only one committed slot gets one panel row; the vacant slot is filled the ordinary way (`replaceSlot`) the next time the admin acts on it. A paper with zero rounds or zero committed assignments gets no panel row — it bootstraps itself the first time round 1 actually starts, after this ships, via §3.2. A CONFERENCE paper is skipped unconditionally (continuity is JOURNAL-only). Fully re-runnable (idempotent: skip a paper that already has an active panel row for a slot).

This is a script, not a migration, because it is derived data with judgement calls (which round is "latest", what if a paper has two committed slots whose rounds differ) that belong in a reviewed, re-runnable TypeScript script (`apps/api/scripts/backfill-review-panel.ts`, following the existing precedent of `archive-backfill`'s approach cited in `MULTI_JOURNAL_PROGRESS.md`), not in SQL a future `migrate deploy` would silently re-execute.

---

## 3. Lifecycle

### 3.1 State diagram (continuity layer only; `PaperStatus` itself is unchanged)

```
                      ┌─────────────────────────────┐
                      │  round 1: admin picks 2      │   (assignEvaluators — free choice,
                      │  evaluators, as today        │    ONLY place free choice is allowed)
                      └──────────────┬───────────────┘
                                     │ both ACCEPT (tryStartRound)
                                     ▼
                      ┌─────────────────────────────┐
                      │  PANEL BOOTSTRAPPED          │ ← §3.2, inside tryStartRound's existing transaction
                      │  (2 active ReviewPanelMember)│
                      └──────────────┬───────────────┘
                                     │ round completes, decision = MINOR/MAJOR_REVISION
                                     ▼
                      ┌─────────────────────────────┐
         ┌───────────▶│  REVISION_SUBMITTED          │
         │            └──────────────┬───────────────┘
         │                           │ admin chooses:
         │              ┌────────────┴────────────┐
         │              ▼                         ▼
         │   continueWithPanel()          startEditorOnlyRound()
         │   (NEW, §3.3) — same           (unchanged — admin decides
         │   2 evaluators auto-invited     directly, no re-review)
         │              │                         │
         │              │ round N ≤ 3             │
         │              ▼                         ▼
         │        UNDER_REVIEW ──────────▶ DECISION_PENDING
         │              │ both submit
         │              ▼
         │        DECISION_PENDING
         │              │
         └──────────────┤ decision = MINOR/MAJOR_REVISION AND real-round count < 3 ──┘ (loop)
                         │ decision = ACCEPT/REJECT, OR real-round count == 3 (cap: only ACCEPT/REJECT allowed)
                         ▼
                 ACCEPTED / REJECTED
```
("real-round count" = rounds with `isEditorOnly = false`, never `roundNumber` — an editor-only round does not advance it; §2.4.)
`endReview()` (§5, NEW) is reachable as a side-exit from **every** box above except `ACCEPTED`/`REJECTED`/`PUBLISHED`/`DESK_REJECTED`/`WITHDRAWN` — not drawn, to keep the diagram readable; its exact source-status set is in §5's table.

### 3.2 Panel bootstrap — one choke point, not two

Bootstrapping happens **inside `ReviewRoundService.tryStartRound`** (`review-round.service.ts:79-129`), immediately after the `PENDING → IN_PROGRESS` update, **only when `round.roundNumber === 1` and the paper is `submissionTarget === JOURNAL`**: read the round's two committed assignments and insert the two `ReviewPanelMember` rows (`establishedInRoundId: round.id`). This is deliberately **not** done in `assignEvaluators` at invitation time, because an INVITED slot is provisional — it can still be declined and replaced before round 1 ever starts; the panel must reflect who actually *did* round 1, which is only knowable at the same moment the round itself is allowed to start. One function, no duplication, already runs inside the paper lock, already the system's existing "both committed" choke point.

### 3.3 `AssignmentsService.continueWithPanel` (NEW)

```ts
public static async continueWithPanel(
  paperId: string, admin: Actor,
  body: { reviewDeadlineDays?: number }, meta: RequestMeta = {},
): Promise<ContinuityRoundResultDTO>
```
Inside one transaction, under `PaperStatusService.lock`:
1. `assertJournalWorkflow(paper)` (conference papers never reach this — reuse the existing guard).
2. Assert `paper.status === REVISION_SUBMITTED` (the only status this is called from — mirrors `assignEvaluators`'s own allowed-status check).
3. Load the active panel (`ReviewPanelMember` where `replacedAt IS NULL`); if fewer than 1 row exists, throw `CONTINUITY_PANEL_NOT_FOUND` (409) — this paper never had round 1 start under continuity rules (e.g., it is mid-flight from before this shipped and the backfill script has not run yet, or it is an editorial-direct paper that skipped review).
4. Count this paper's existing **real, non-cancelled** rounds (`isEditorOnly: false`, `status != CANCELLED`); if `>= 3`, throw `REVIEW_ROUND_CAP_REACHED` (409) — the admin must use `renderDecision`/`startEditorOnlyRound` with ACCEPT or REJECT instead. (Not `roundNumber > 3`: an editor-only round in this paper's history must not count against the cap — §2.4. Not a `CANCELLED` real round either, chunk 2 Stage 0: a round closed before producing any review never used up one of the paper's 3 chances.)
5. Open-or-reuse the round exactly as `assignEvaluators` does today (same abandoned-PENDING-round logic — extracted into a shared private `openOrReuseRound` helper so this is not duplicated code).
6. For each active panel slot, call `loadAndValidateEvaluators` (unchanged) for that one evaluator. A slot that fails (now inactive, at capacity, or — extremely unlikely but checked anyway — now conflicted) is **skipped, not fatal**: the round opens with whichever slots passed, and the response lists the vacant slot(s) with the reason, exactly like `vacatedSlotsFor` already reports today.
7. `createInvitedAssignment` (unchanged, reused) for each slot that passed.
8. Audit `REVIEW_ROUND_CREATED` with `details.continuityPanel: true`; if any slot was skipped, an additional `REVIEW_PANEL_SLOT_VACANT_ON_CONTINUATION` audit entry per vacant slot.

`assignEvaluators`'s free-choice body is **refused** once an active panel exists for a paper (new check at the top: if `ReviewPanelMember` rows exist for this `paperId`, throw 409 `CONTINUITY_PANEL_EXISTS` directing the caller to `continueWithPanel` or `replaceSlot`) — this is the one behaviour change to an existing endpoint, and it is the literal reading of "the SAME two evaluators... until the end" (§12 flags this as a decision taken beyond A/B/C, since the task did not say explicitly whether free re-assignment should be blocked).

### 3.4 Replacement updates the panel at ACCEPT time, not INVITE time

Hooked into `AssignmentResponseService.applyResponse`'s accept branch (`assignment-response.service.ts:184-195`), inside the existing transaction, existing paper lock: when an assignment is accepted, and the paper has an active panel, and the accepted `evaluatorId` differs from that slot's current active panel member, close the old panel row and insert the new active one (`establishedInRoundId` = the round the acceptance belongs to).

**Exact source of `replacedById` (item 4):** `applyResponse` already has `assignmentId` (the assignment just accepted) in scope. Query the one `AuditLog` row with `entityType: 'ReviewAssignment', entityId: assignmentId, action: 'REVIEW_ASSIGNMENT_CREATED'` — written exactly once, at creation time, by `createInvitedAssignment` (`assignments.service.ts:490-505`), whose `userId` is always the admin who called `replaceSlot`/`assignSlot`/`assignEvaluators`/`continueWithPanel`. That row's `userId` becomes `replacedById`; `replaceReason` is set to that same admin action's context (`'Replaced by the editorial office'` or the admin's own reason string from `replaceSlot`/`assignSlot`, read from the same audit row's `details.reason` where present). `replacedById` is `NULL` only when no such admin-created-assignment audit row exists for this accepted assignment — which today never happens (every assignment-creation path passes a real admin actor); stated for completeness, not because a system-initiated assignment exists yet. Same hook covers both causes of replacement — decline-then-`replaceSlot`, and `assignSlot`'s direct swap — because both ultimately produce a fresh `INVITED` assignment, created by an admin action and audited as such, that is later accepted through this one function. Nothing updates the panel at **invite** time, so a replacement that itself gets declined again never contaminates the panel with a provisional name.

---

## 4. "Ready to publish"

- New required field in the submit-review request (`reviews.validation.ts`'s submit schema): `readyToPublish: z.boolean()`. Captured every round, stored on `Review.readyToPublish` (§2.2), immutable the moment the review locks — exactly like `recommendation`.
- Purely informational (default A): `DecisionsService.getReviewsForDecision`'s `AdminReviewDTO` gains `readyToPublish: boolean` (always non-null for a decision rendered on a round decided after this ships). `DecisionStudio.tsx` shows a one-line banner — "Both evaluators marked this ready to publish" — computed client-side from the two reviews already in the payload; no new server-computed field, no new endpoint.
- No interaction with Rule 14's publication gate: `assertPublicationEvidence` and `statusForDecision` are untouched. An ACCEPT decision is valid with `readyToPublish: false` from both evaluators (the admin overrides, as always) and a REJECT is valid with `readyToPublish: true` from both (the admin disagrees) — the field never blocks or forces a decision type.
- Not shown to the author (never part of `AuthorFeedbackService`'s projection — it is an internal editorial signal, same visibility class as `qualityRating`, just not editor-authored).

---

## 5. Admin end/decline at any stage (NEW capability)

No such action exists today beyond `DESK_REJECTED` (screening-only, pre-review) and the ordinary `REJECT` decision (post-round-completion only, via `renderDecision`). This design adds one new action, shaped exactly like `DirectPublishService.publishDirectly` but reaching the opposite status:

```ts
// DecisionsService.endReview (NEW)
public static async endReview(
  paperId: string, admin: Actor,
  body: { reason: string; expectedUpdatedAt: string; confirmCancelOpenReviews?: boolean },
  meta: RequestMeta = {},
): Promise<DecisionResultDTO>
```

| Step | Detail |
|---|---|
| Source statuses | `AWAITING_REVIEWER_ASSIGNMENT`, `UNDER_REVIEW`, `REVIEWS_COMPLETED`, `DECISION_PENDING`, `REVISION_REQUIRED`, `REVISION_SUBMITTED` — i.e. every stage of the continuity loop, never `DRAFT`/`SUBMITTED`/`ADMIN_SCREENING` (those already have `DESK_REJECTED`) and never a terminal/post-acceptance status |
| New `TransitionOptions.adminEnd` flag | mirrors `directPublish` in `paper-status.machine.ts`: `canTransition` gains `if (options.adminEnd) return to === 'REJECTED' && ADMIN_END_SOURCE_STATUSES.includes(from);` |
| Conflict-of-interest | `ConflictService.assertAdminNoConflict(tx, paperId, admin.id, 'end review of this paper')` — reused unchanged |
| Optimistic concurrency | `expectedUpdatedAt`, same pattern as `assignSlot`'s `expectedAssignmentId`/`DirectPublishService`'s own `expectedUpdatedAt` |
| Open assignments | same `WORKLOAD_ASSIGNMENT_STATUSES` query `DirectPublishService` uses; `confirmCancelOpenReviews` required when any exist (same `OPEN_REVIEWS_NOT_CONFIRMED`-shaped 409, reused error code) |
| Cancellation | `AssignmentsService.cancelInTransaction` per open assignment (reused, unchanged) |
| Round closure | every `OPEN_ROUND_STATUSES` round → `CANCELLED`, `REVIEW_ROUND_CANCELLED` audit (reused, unchanged) |
| Decision record | `EditorialDecision` with `basis: ADMIN_TERMINATED`, `decisionType: REJECT`, `directReason: body.reason` (25–2000 chars, same bounds as direct publication's reason), `reviewRoundId`: the latest round's id if one exists, else `null` |
| Status transition | `PaperStatusService.transition(tx, paperId, 'REJECTED', { adminEnd: true, ... })` |
| Notification | author: `EDITORIAL_DECISION` type, same as any REJECT — the wording is the *existing* rejection wording, so nothing new leaks; evaluators whose assignment was open get the existing "assignment withdrawn" notice, unchanged |
| Decision letter | the author's existing `GET /papers/:id/decision-letter` already renders any `EditorialDecision` row regardless of `basis` (it reads `feedback.rounds[...].decision`, not `basis`) — **no change needed**, confirmed by reading `AuthorFeedbackService`/`decision-letter.service.ts` — the letter for an `ADMIN_TERMINATED` decision reads exactly like an ordinary rejection letter, by construction |
| Audit | `EDITORIAL_DECISION_RENDERED` (reused action name) with `details.basis: 'ADMIN_TERMINATED'` |
| Step-up | required (`requireRecentStepUp()`) — same sensitivity class as `overrideDecision`/`directPublish` |

Round cap interaction: `renderDecision` and `overrideDecision` both gain one new check — count this paper's **real, non-cancelled** rounds (`isEditorOnly: false`, `status != CANCELLED`) that are completed-or-current as of this decision; if that count is `>= 3`, `MINOR_REVISION`/`MAJOR_REVISION` are refused with `REVIEW_ROUND_CAP_REACHED` (409), forcing ACCEPT or REJECT. Not `roundNumber >= 3` — the round being decided might be, say, round 4 by number but only its 3rd real round if an editor-only round sits earlier in its history, and the cap must still permit that one. Not a `CANCELLED` real round either (chunk 2 Stage 0, §2.4): the same "never produced a review" reasoning applies at decision time as at round-open time, and both checks must use the one shared definition. This is the literal, decision-level enforcement of default C; §2.4's trigger is the backstop for the case where a bug would otherwise let a 4th real round be *opened* at all.

---

## 6. Security and blind-review analysis

| Artefact | Author | Current panel member (continuing) | Current panel member (replacement, mid-paper) | Admin | A removed/replaced evaluator (after replacement) | Public |
|---|---|---|---|---|---|---|
| Latest blinded manuscript | — (never sees it; sees only their own original) | **Allowed** (existing `openManuscript`, unchanged) | **Allowed**, same path | Allowed (existing) | **Revoked immediately** — `assertStillActive` rejects on the very next request (§6.1) | Never |
| Own earlier-round review | n/a | Allowed (existing `EvaluatorHistoryPage`, unchanged) | n/a (has none yet for this paper) | Allowed (existing) | Allowed for rounds already submitted before removal (history is never erased) | Never |
| **Peer's** earlier-round review | Never | **Forbidden** — `getPeerReview` is scoped `reviewRoundId: assignment.reviewRound.id`; a round-2 assignment can never query round-1's peer review (confirmed by reading, §1.3) | **Forbidden**, same reason | Allowed (existing decision-studio view) | Forbidden | Never |
| Peer identity, any round | Never | Never (existing blinding, unchanged) | Never | Allowed (existing) | Never | Never |
| Confidential editor comments | Never | Never | Never | Allowed (existing) | Never | Never |
| Decision letter, completed earlier round — editors' letter + **own** comments only | Allowed, full (existing, owner only — both reviewers' comments) | **NEW, Allowed, own comments only** — §6.2 | **NEW, Allowed, own comments only** — §6.2 | Allowed (existing) | Forbidden once removed | Never |
| Decision letter — **peer's** comments, any round | Allowed (it's the author's own letter today — unchanged) | **Forbidden** — §6.2's dedicated query never loads the peer's assignment | **Forbidden**, same reason | Allowed (existing decision-studio view) | Forbidden | Never |
| `readyToPublish` (own) | Never (not in author projection) | Allowed (it is their own submitted answer) | n/a | Allowed (existing decision studio, new field) | Allowed for rounds already submitted | Never |
| `readyToPublish` (peer's) | Never | Forbidden (same scoping as peer review) | Forbidden | Allowed | Forbidden | Never |
| Rebuttal letter / supplementary files | Allowed (existing, author) | Never (unchanged — `paper-versions.service.ts:402` restricts EVALUATOR to blinded only) | Never | Allowed (existing) | Never | Never |
| Panel membership itself (who is on it) | Never shown to the author (blind review) | n/a — an evaluator is never told who the OTHER slot's occupant is, continuity or not | n/a | Allowed (admin screen, existing pattern for current assignments) | n/a | Never |

### 6.1 Why revocation is already immediate, with nothing new to build

`ReviewsService.load` + `assertStillActive` (`reviews.service.ts:138-142`) reject any request against a `CANCELLED`/`DECLINED` assignment on every call — there is no cached grant, no long-lived download token, no client-side copy of the file (streamed per-request through `downloadManuscript`). A replaced evaluator's *account* stays active (they may still be an evaluator for other papers); only their standing *on this paper* is revoked, and that check is already synchronous. Nothing new is needed here; this section exists to show that was verified, not assumed.

### 6.2 The one genuinely new access grant: evaluator-facing decision letters

**Correction from the first draft:** `renderDecisionLetter` (`decision-letter.pdf.ts:36-121`) embeds **both** reviewers' anonymised `commentsForAuthor` into one PDF — reusing it unchanged for an evaluator, as the first draft said, would hand a continuing or replacement evaluator their peer's comments. That is a real leak, not a hypothetical one: fixed below, before any code is written.

New method `DecisionLetterService.buildForEvaluator(paperId, evaluatorId, round, meta)`, with its own query — it does **not** call `AuthorFeedbackService.getFeedback` (which returns every reviewer's comments) or reuse its DTO. It loads the one completed, decided `ReviewRound` at `roundNumber = round` for this paper, finds **only the `ReviewAssignment` belonging to this `evaluatorId`** in that round (`where: { reviewRoundId, evaluatorId }`), and reads **that row's own** `review.commentsForAuthor` — never queries the peer's assignment at all, so there is no second row in scope to leak even by a future bug in a filter condition.

`renderDecisionLetter`'s `DecisionLetterData` gains one new field, `perspective: 'AUTHOR' | 'EVALUATOR'` (default behaviour for `'AUTHOR'` is byte-for-byte unchanged — existing author-letter tests are not touched):
- `reviews` is built as a **single-entry array** (`[{ label: 'Your comments', comments: <this evaluator's own commentsForAuthor> }]`), or **empty** if this evaluator had no submitted review in that round (true for a replacement who joined after that round — e.g. they were not yet on the panel) or if that round was `isEditorOnly` (no reviewers at all).
- The empty-reviews message in `decision-letter.pdf.ts:102-104` is perspective-aware: `'AUTHOR'` keeps today's wording ("This round was decided by the editors without external reviewers."); `'EVALUATOR'` with zero own-reviews reads "You did not review this round." — the two cases (no reviewers existed vs. this reader was not one of them) must not be confused, so they get different text.
- The footer (`:117`), today hard-coded to "Confidential: for the corresponding author", becomes perspective-aware too: unchanged for `'AUTHOR'`, and "Confidential: for the reviewing evaluator" for `'EVALUATOR'` — so a misdirected evaluator PDF cannot be mistaken for an author's own letter if it ever left the system.

Access check (new, separate from the author path — the author path is untouched): the caller must be the evaluator of an **active** `ReviewPanelMember` row for this paper, and `round` must be strictly less than the round number of their current assignment (never the in-progress round, never a future one). New audit action reuses `DECISION_LETTER_DOWNLOADED` with `userRole: 'EVALUATOR'`.

**Residual risk, out of scope:** an editor's own free-text decision letter (`EditorialDecision.decisionLetter`, written by the admin) could itself quote or paraphrase a reviewer's comments. Nothing in this design can detect or prevent that — it is the same editorial-responsibility boundary this codebase already draws everywhere else an admin writes free text (e.g. the direct-publication `directReason`, never scanned for leaked content either). Noted here so it is not mistaken for an oversight.

---

## 7. Concurrency and lock order

No new lock-order risk is introduced: every read/write this design adds (panel bootstrap, panel replacement, `continueWithPanel`, `endReview`) happens inside a transaction that already calls `PaperStatusService.lock(tx, paperId)` **first**, in the same functions (`tryStartRound`, `applyResponse`, and the new functions mirror `assignEvaluators`/`DirectPublishService` exactly). `ReviewPanelMember`'s only parent is `Paper`, already locked; no transaction here ever also locks a `Journal` or `Conference` row, so §1.8/design-doc-§11's rule is not newly implicated.

| Race | Guard | Test |
|---|---|---|
| `continueWithPanel` vs. a second admin's `replaceSlot` on the same (about-to-be-superseded) round | Both lock `Paper` first; second caller sees the already-updated round/status and gets its own existing clean conflict (`REVIEW_ROUND_NOT_FOUND` or `SLOT_OCCUPIED`) | `review-continuity-concurrency.test.ts`, deterministic two-transaction + `pg_stat_activity` poll, mirrors `journal-submission-concurrency.test.ts`'s shape |
| `continueWithPanel` vs. `endReview` on the same paper | Same Paper-row serialization; whichever commits first wins, the other's status check fails cleanly (`PAPER_STATUS_CONFLICT`) | same test file, second case |
| Two admins both calling `endReview` | Same serialization; second sees `REJECTED` already and its own status/`expectedUpdatedAt` check refuses | same test file, third case |
| Panel bootstrap racing itself (both slots "simultaneously" accepted) | Cannot race: `applyResponse` locks `Paper` first, so the second accept's transaction blocks until the first (which may itself call `tryStartRound`) commits | existing `tryStartRound` test coverage already exercises this; one new assertion confirms exactly one bootstrap, never two |
| Replacement-at-accept-time racing a round completing | The accept that triggers the panel update is itself inside the same transaction that may call `tryCompleteRound`/`tryStartRound` — ordering is already enforced by the existing single-transaction shape | covered by existing round-lifecycle tests, extended to also assert the panel row |

---

## 8. Notifications and e-mail

No new `NotificationType` value: reuse `ASSIGNMENT_UPDATE` for "you have been automatically re-invited to review the revised manuscript" (continuity re-invitation) — same notification shape `createInvitedAssignment` already sends for `REVIEW_INVITATION`, actually reused as-is (a continuity re-invitation IS a `REVIEW_INVITATION` notification; nothing distinguishes it in the inbox, which is correct — the evaluator does not need to know it was automatic rather than hand-picked). `endReview`'s notifications reuse the existing REJECT notification and the existing "assignment withdrawn" notice verbatim (§5). All e-mail goes through the existing `notificationEmails`/outbox patterns already used by `assignEvaluators` (invitation e-mail) and `DirectPublishService` (cancellation e-mail) — no inline-send regression, no new outbox table.

---

## 9. API and web

### 9.1 New/changed routes

| Method & path | Role | Step-up | Request (exact keys) | Response (exact keys) | New error codes |
|---|---|---|---|---|---|
| `POST /admin/papers/:paperId/assignments/continue` | ADMIN | no (same class as existing `assign`/`assignSlot`) | `{ reviewDeadlineDays?: number }` | `{ reviewRoundNumber, assignments: [{assignmentId, slotNumber, evaluatorId, status}], vacantSlots: [{slotNumber, evaluatorId, reason}], message }` | `CONTINUITY_PANEL_NOT_FOUND`, `CONTINUITY_PANEL_EXISTS` (on the now-refused `assign` call instead), `REVIEW_ROUND_CAP_REACHED` |
| `POST /admin/papers/:paperId/decisions/end` | ADMIN | **yes** (`requireRecentStepUp()`) | `{ reason: string; expectedUpdatedAt: string; confirmCancelOpenReviews?: boolean }` | same shape as `DecisionResultDTO` (existing) | `OPEN_REVIEWS_NOT_CONFIRMED` (reused), `STALE_VERSION` (reused) |
| `GET /evaluator/assignments/:assignmentId/decision-letter?round=N` | EVALUATOR | no | — (query `round`) | PDF stream, same `Content-Type`/`Content-Disposition` shape as the author route | `NOT_FOUND`, `FORBIDDEN` (not an active panel member, or round ≥ their current round) |
| `PUT /evaluator/assignments/:assignmentId/submit` (existing route, body extended) | EVALUATOR | no (unchanged) | adds required `readyToPublish: boolean` | unchanged | `VALIDATION_ERROR` if missing (reused) |
| `GET /admin/papers/:paperId/review-panel` | ADMIN | no | — | `{ members: [{slotNumber, evaluatorId, evaluatorName, assignedAt, establishedInRound}] }` — admin screen only, mirrors `vacatedSlotsFor`'s shape | — |

`GET /admin/papers/:paperId/reviews` (existing, `ReviewsForDecisionDTO`) gains `readyToPublish: boolean` on each `AdminReviewDTO` entry — additive, no new route.

### 9.2 Web screens changed

| Screen | Change |
|---|---|
| `EvaluatorReviewPage.tsx` | adds a required "I believe this manuscript is ready to publish" checkbox next to the recommendation selector before submit |
| `DecisionStudio.tsx` | one-line banner when both current-round reviews have `readyToPublish: true`; no change to the decision form itself |
| `AssignEvaluatorsModal.tsx` | unchanged for round 1; for a `REVISION_SUBMITTED` paper that already has a panel, this modal is replaced by a new, much simpler "Continue with the same panel" confirmation (calls §9.1's `continue` route) with a secondary "Replace a slot instead" link into the existing `SlotChangeDialog.tsx` |
| `SlotChangeDialog.tsx` | unchanged mechanically; now also fires for panel-aware papers, and its success toast notes "the panel is updated for future rounds too" |
| `EvaluatorsCell.tsx` / `SlotRow.tsx` | admin papers table gains a small "panel" indicator (e.g. a chain-link icon) on a paper whose current round came from `continueWithPanel`, reusing the existing badge-row layout pattern already used for `DirectBadge` |
| `EvaluatorHistoryPage.tsx` / evaluator assignment detail | adds a "Decision letter (round N)" download link for each strictly-earlier completed round, visible only while the evaluator is an active panel member |
| `AdminPapersPage.tsx` (paper detail) | new "End review" action (any non-terminal stage), step-up-gated, reusing the existing confirm-dialog pattern `DirectPublishService`'s UI counterpart already has |

---

## 10. Test plan

### 10.1 New/extended test files (names follow this repo's existing convention)

`review-continuity.test.ts` (bootstrap, auto-reassignment, cap counted by real rounds — including the "one editor-only round still gets a 3rd real round" case — panel replacement at accept-time) · `review-continuity-concurrency.test.ts` (§7's three races, deterministic, `pg_stat_activity`, no sleeps) · `review-continuity-leak-tests.test.ts` (§6's table, exact-key DTO assertions, second-paper seeding, the evaluator decision letter containing only its own comments) · `review-panel-migration.test.ts` (backfill script: in-flight papers with 2/1/0 committed slots, idempotent re-run) · `admin-end-review.test.ts` (§5, every source status, step-up, confirm-needed, CHECK constraint) · extend `decision-letter.test.ts` (evaluator access path, round-boundary refusal, own-comments-only projection) · extend `reviews.test.ts` (`readyToPublish` required, immutable) · extend `assignments.test.ts`/`slot-assignment.test.ts` (free-choice `assign` refused once a panel exists) · a conference-side proof, §10.3.

### 10.2 Mutation-check table (≥10 rows, per this codebase's established discipline: break it, see the test fail, `git checkout --`, confirm clean)

| # | Mutation | Test that must catch it |
|---|---|---|
| a | Remove the panel-bootstrap call from `tryStartRound` | `review-continuity.test.ts` — round 2's `continueWithPanel` finds no panel, 409 |
| b | Remove the "panel exists → refuse free `assign`" check | `assignments.test.ts` extension — round 2 via `assign` with arbitrary evaluators succeeds when it must not |
| c | Remove the real-round-count `>= 3` check in `continueWithPanel` | `review-continuity.test.ts` — a 4th real round opens when it must not |
| d | Remove the round-cap check in `renderDecision`/`overrideDecision` | same file — `MINOR_REVISION` on a paper already at 3 real rounds succeeds when it must 409 |
| e | Remove the CHECK's `ADMIN_TERMINATED` branch (or drop the trigger) | `admin-end-review.test.ts` — a direct-insert mutation test proves the DB still refuses an invalid row even if the service check is bypassed |
| f | Remove the `getPeerReview` round-scoping (`reviewRoundId: assignment.reviewRound.id`) | `review-continuity-leak-tests.test.ts` — a round-2 evaluator's peer-review call returns round-1 data when it must 403/empty |
| g | Remove the evaluator-decision-letter round-boundary check (`round < currentRound`) | `decision-letter.test.ts` extension — an evaluator fetches the in-progress round's own letter (which does not exist yet, or worse, a future one) |
| h | Remove `assertStillActive` from `ReviewsService.load` | existing + extended test — a replaced evaluator still downloads the manuscript after removal |
| i | Remove the panel-replacement hook from `applyResponse`'s accept branch | `review-continuity.test.ts` — round 3 reassigns the ORIGINAL (already-replaced) evaluator instead of their replacement |
| j | Remove `ConflictService.assertAdminNoConflict` from `endReview` | `admin-end-review.test.ts` — an admin who is a co-author ends their own paper |
| k | Remove the `confirmCancelOpenReviews` gate from `endReview` | same file — ending a paper with live assignments silently cancels them without the confirmation step |
| l | Remove the partial unique index on `ReviewPanelMember` | direct-insert test — two simultaneously-active rows for the same paper+slot are allowed when they must not be |
| m | `buildForEvaluator` reuses the author's full `reviews` array (both reviewers) instead of its own single-evaluator query | `review-continuity-leak-tests.test.ts` — an evaluator's own decision-letter PDF contains the peer's `commentsForAuthor` text when it must contain only their own |
| n | The round cap (trigger and/or the `renderDecision`/`continueWithPanel` service checks) counts `roundNumber` instead of the real-round count, **or** counts a CANCELLED real round | `review-panel-migration.test.ts`/`review-continuity.test.ts` — a paper with one editor-only round and two real rounds is wrongly refused a 3rd real round (false positive), or a paper is wrongly allowed a 4th real round because an editor-only round inflated what should have been compared (false negative); and separately, a paper with one CANCELLED real round and two COMPLETED real rounds is wrongly refused its 3rd (non-cancelled) real round — the test asserts all three directions |

### 10.3 Proving the conference side is untouched

Static: `git grep -L 'conference' apps/api/src/modules/assignments/*.ts` unchanged file list, plus a dedicated static test (same shape as `journal-settings-table-unused.test.ts`'s grep pattern) asserting no `ReviewPanelMember`/`continueWithPanel`/`endReview` reference exists anywhere under `conferences`/`conference-*` modules. Behavioural: re-run the **existing** `conference-review-assignment.test.ts`, `conference-decisions.test.ts`, `conference-release-concurrency.test.ts` unmodified after this design ships — same exact counts, proving no shared code path regressed.

### 10.4 Playwright journeys (new, targeted; full-suite run at the end of each chunk per existing practice)

Round-1 assign → decline → replace → round 1 starts → panel visible on admin screen → round 1 completes with both marking `readyToPublish` → `MINOR_REVISION` → author resubmits → admin clicks "Continue with the same panel" → same two evaluators' inboxes get the invitation (no picker shown) → one evaluator's capacity is maxed out meanwhile → continuation shows one vacant slot → admin replaces it → round 2 proceeds → round 3 reached → cap banner shown, no "revision" option offered → admin ends the paper mid-round-3 with step-up → author sees an ordinary rejection, nothing more.

---

## 11. Build plan — 3 independently committable chunks

| Chunk | Scope | Gates |
|---|---|---|
| 1. Schema + migration + backfill | §2 in full (table, column, enum, CHECK, trigger); `apps/api/scripts/backfill-review-panel.ts`; `review-panel-migration.test.ts`; migration-order guard stays green | typecheck, lint, API tests, migration applied + verified on dev/test/e2e-test DBs, backfill run against a copy of real data first if any exists |
| 2. Backend rules + API | §3 (bootstrap, `continueWithPanel`, panel-replacement hook, free-`assign` refusal), §4 (`readyToPublish`), §5 (`endReview`), §6.2 (evaluator decision-letter access), §9.1 routes, §10.2's full mutation table | typecheck, lint, prettier, full API suite + exact counts, mutation table a–n all shown failing then restored, conference-untouched proof (§10.3) green |
| 3. UI + e2e | §9.2 screens, §10.4 journeys | typecheck, lint, prettier, web unit tests, full Playwright on a fresh DB twice (same discipline as the multi-journal chunks: name any flake, rerun once individually, never mask a real failure) |

Each chunk gets its own commit(s) and its own gate report — this document does not build any of them.

---

## 12. Risks, decisions, and the owner-confirm list

### Decisions taken beyond A/B/C (flagged, not silently resolved)

1. **Free-choice `assignEvaluators` is refused once a panel exists** (§3.3) — the literal reading of "the SAME two... until the end." If the owner instead wants the admin to retain an unrestricted override at any time (not just through `replaceSlot`'s reasoned path), §3.3's refusal is removed and `continueWithPanel` becomes an opt-in convenience button instead of the only path.
2. **B generalised**: every *current* panel member (not only a replacement) gets the new decision-letter access (§6.2) — a continuing evaluator benefits from the same context a replacement needs, and restricting it to replacements only would need a second, pointless access-check branch.
3. **Round cap enforced at the decision level** (§5), with the trigger (§2.4) as backstop only — chosen over enforcing it solely at round-creation time, because the task's wording ("the admin may only accept or reject") is about decisions, not rounds.
4. **Panel bootstrap timing** (§3.2: at both-accepted, not at invite) — not dictated by the task; chosen because it is the system's one existing "this is real now" moment and avoids a second special case.
5. **No per-paper override of the round-3 cap** — one global constant. Flagged as risk #2 below.

### Risks

| # | Risk | Mitigation |
|---|---|---|
| 1 | Backfill judgement calls (§2.5 step 6) could pick the "wrong" round for an in-flight paper with unusual history (e.g. a cancelled round after a committed one) | script is idempotent and reviewed before running against real data (dev DB first, diffed against a hand query, per this codebase's established migration practice) |
| 2 | A fixed cap of 3 may be wrong for some subject areas; no per-paper escape hatch exists except `endReview`/direct ACCEPT/REJECT | constant is isolated in one file; raising it is a one-line change — flagged to the owner, not solved silently |
| 3 | Automatic re-invitation (`continueWithPanel`) could re-invite an evaluator who has grown unresponsive without formally declining | unchanged from today's behaviour for a *manually* re-picked evaluator — the existing reminder (`remindAssignment`) and deadline/overdue machinery apply identically; not a new risk introduced by continuity |
| 4 | Enum addition (`ADMIN_TERMINATED`) is one-way in Postgres | accepted, consistent with how this codebase has already treated every other enum addition |

### Owner decisions — FINAL (received before Stage 2 build begins)

- **A** confirmed as written.
- **B** confirmed, exactly as corrected in §6.2: continuing evaluators *and* replacements see only the editors' letter plus their **own** comments for a completed earlier round — never the peer's comments. (This is stricter than the first draft's "author-facing decision letters" framing, which would have leaked the peer's comments too; §6.2 and §10.2 mutation (m) now reflect the corrected behaviour.)
- **C** confirmed: cap = 3 **real** rounds, never counted by `roundNumber` (§2.4, §3.3, §5 all corrected).
- Decision #1 confirmed: free-choice `assignEvaluators` **is** refused once a panel exists.
- Evaluators are told nothing extra when a paper is ended via `endReview` — the existing "assignment withdrawn" wording stands, unchanged.

Still open, not blocking chunk 1 (schema has no opinion on either):

- Is 3 the right cap, and should it ever differ by subject area or article type (risk #2)? The constant stays isolated in one file either way.
- None of chunk 1's schema, migrations or backfill depend on the answer to the above — it only affects the `MAX_REAL_REVIEW_ROUNDS` constant read by chunk 2's service code, not the DB-level cap-counting logic itself (which counts real rounds regardless of what the limit number is).

### Amendments made to this document after the owner's review (this section, added without renumbering anything above)

Six corrections, made before any chunk was built: (1) the evaluator decision letter is now a dedicated own-comments-only projection, never the author's full both-reviewers PDF (§6.2, §6 table, §12's B note, mutation (m)); (2) the round cap counts real rounds (`isEditorOnly = false`), never `roundNumber`, everywhere it appears (§2.4, §3.3 step 4, §5, the state diagram, mutation (n)); (3) the enum addition and everything that depends on it are now two separate migration files (§2.5), because Postgres cannot use a new enum value inside the transaction that added it; (4) `replacedById`'s exact source is now specified precisely — the `REVIEW_ASSIGNMENT_CREATED` audit row for the newly-accepted assignment (§3.4); (5) `ReviewPanelMember` gained the same DB-level guard doctrine as every other immutable table in this codebase: a slot-number CHECK, a replace-consistency CHECK, and a trigger forbidding DELETE and all but one UPDATE (the single close) (§2.1); (6) the phrase "per the Antigravity protocol" is removed from §11.

### Chunk 2, Stage 0 amendment

**Decided:** a `CANCELLED` real round does not count toward the 3-real-round cap, in the trigger (`fn_guard_review_round_cap`, migration `20261208100000_review_round_cap_excludes_cancelled`) **and** in the decision-level checks in `renderDecision`/`overrideDecision`/`continueWithPanel` that chunk 2 adds — one shared definition ("real, non-cancelled round count"), not two. Reason: chunk 1's trigger counted every real round regardless of status, which would have let a round `endReview`/`publishDirectly` cancelled before it produced any review permanently consume one of the paper's 3 chances. Updated: §2.4 (trigger + prose), §3.3 step 4, §5's cap-interaction paragraph, mutation (n). Not blocking anything already built in chunk 1 — this refines chunk 1's own trigger function in place via a new migration, with no change to the `ReviewPanelMember`/`readyToPublish`/`ADMIN_TERMINATED` schema chunk 1 already shipped.
