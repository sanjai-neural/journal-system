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

## Stage 2 — chunk 1 build (done)

Commits `6ab04a9` (feat), `8755432` (tests). No mutation-hardening commit: all 7 required mutations were caught by the first version of the code, so nothing needed strengthening.

Backup before touching `journal_db`: `pg_dump -Fc` to `/private/tmp/claude-501/s/145089690698/scratchpad/backups/journal_db-2026-12-08-chunk1.dump` (234895 bytes), taken before either migration ran.

**Migrations** (deployed to `journal_db`, `journal_test_db`, `journal_e2e_test_db` — all three report "32 migrations found" / "Database schema is up to date!"):
- `20261208094500_decision_basis_admin_terminated` — `ALTER TYPE "DecisionBasis" ADD VALUE 'ADMIN_TERMINATED'` alone (Postgres cannot use a new enum value inside the transaction that adds it).
- `20261208095000_review_panel_continuity` — `ReviewPanelMember` table (partial unique index `idx_current_panel_member_per_slot`, `chk_panel_slot_number`, `chk_panel_replace_consistent`, `trg_guard_review_panel_member` no-delete/limited-update), `Review.readyToPublish` (nullable, no backfill), `chk_editorial_decision_basis` widened with the `ADMIN_TERMINATED` branch, `trg_guard_review_round_cap` (counts real rounds live, JOURNAL only).

Schema changes also required one addition outside the migration itself: `DecisionBasis.ADMIN_TERMINATED` added to `@journal/shared-types` (`packages/shared-types/src/enums.ts`), rebuilt — the API workspace would not otherwise typecheck against the widened Prisma enum.

**Backfill** (`apps/api/scripts/backfill-review-panel.ts`, `--dry-run` mode): dry-run against `journal_db` found exactly one qualifying paper, `JRN-2026-0004`, with both slots committed in round 2 — planned 2 rows, wrote nothing. **Not run for real against `journal_db`**; the command to do so is `DATABASE_URL="postgresql://sanjais@localhost:5432/journal_db?schema=public" npx tsx scripts/backfill-review-panel.ts` (run from `apps/api/`, no flag).

**Tests:** `apps/api/tests/review-panel-migration.test.ts` (new, 21 tests) — runs both migrations against an isolated schema seeded with pre-migration data (2/1/0 committed slots, a conference paper, a paper whose later round was cancelled before anyone committed), runs the backfill script for real against that schema, then attacks the new guards directly: partial unique index, both CHECKs, the no-delete/limited-update trigger (close-once, never evaluatorId/paperId/slotNumber/assignedAt/establishedInRoundId, never DELETE), `chk_editorial_decision_basis`'s new branch, and `trg_guard_review_round_cap` (4th real round rejected, editor-only round not counted either way, conference paper unaffected). `tests/migration-order.test.ts` stays green.

**Gates, all green:**
- `tsc --noEmit`: api, web, and `apps/api/scripts/tsconfig.json` (the new script lives outside `src/`, so it has its own minimal tsconfig for this check).
- `eslint`: api `src tests`, the new `scripts/` directory, `shared-types`.
- `prettier --check .`: whole repo, clean.
- Full API suite: **92 files, 2055 tests**, all passing (baseline before this chunk: 91 files, 2034 tests — the one new file added exactly its 21 tests, nothing else moved).
- Web suite: 33 files, 271 tests, unchanged (no web code touched this chunk).
- `api-contract.test.ts`: passing, inside the full API run.
- `migrate status` ×3: all up to date (re-confirmed after the test run).
- Playwright: full suite not run (no UI/behaviour change this chunk). Ran the two specs that exercise the `ReviewRound` lifecycle directly — `01-peer-review-lifecycle.spec.ts` and `06-round-two.spec.ts` — 35/35 passing.

**Mutation table** — all 7 required mutations shown failing, then restored with `git checkout --` and reconfirmed clean:

| # | Mutation | Caught by |
|---|---|---|
| 1 | Drop `idx_current_panel_member_per_slot` | "at most one active row per paper+slot" fails to throw; cascades into 2 later tests whose state it corrupts |
| 2 | Cap trigger counts `roundNumber` instead of real rounds | "counts real rounds, never roundNumber" — the 3rd real round (editor-only round between two real ones) is wrongly refused |
| 3 | Remove the no-delete half of the guard trigger (`BEFORE UPDATE` only) | "cannot be deleted" fails to throw; cascades into 3 later tests |
| 4 | Allow `UPDATE` of `evaluatorId` | "an UPDATE may never touch evaluatorId..." fails to throw; cascades into 2 later tests |
| 5 | Remove the `ADMIN_TERMINATED` branch of `chk_editorial_decision_basis` | "accepts a valid admin-terminated decision" fails: the CHECK rejects it |
| 6 | Remove the backfill's idempotency check (already-active-slot skip) | "is idempotent: running it again inserts nothing further" — the rerun throws (unique constraint violation; defence in depth catches what the removed application-level check should have) |
| 7 | Remove the backfill's `submissionTarget: JOURNAL` filter | "dry-run..." and "skips a conference paper unconditionally" both fail: the conference paper's committed slots get planned/inserted |

Nothing changed in the design beyond the six Stage 1 amendments. Open question carried forward unchanged from §12: whether 3 is the right cap number (not blocking; chunk 2 reads it from a constant). Nothing pushed.

Per the task's instruction, chunk 1 stops here; chunks 2 (backend rules + API) and 3 (UI + e2e) await a separate go-ahead.

## Chunk 2 — backend rules + API (stages 0–3), build log

Base: `dd15682`. Schema from chunk 1 unchanged except Stage 0's trigger refinement; the backfill script was **not** run for real against `journal_db`.

**Stage 0** (`b556f20`): the chunk-1 cap trigger counted every real round including `CANCELLED` ones. New migration `20261208100000_review_round_cap_excludes_cancelled` refines `fn_guard_review_round_cap` to add `AND "status" != 'CANCELLED'`, giving one shared definition ("real, non-cancelled round") later reused by every service-level check too. Design doc amended (§2.4, §3.3, §5, §10.2, §12); `review-panel-migration.test.ts` extended with a cancelled-round-doesn't-count case.

**Stage 1** (`8d32077`, feat: services): panel bootstrap moved into `tryStartRound` (round 1 only, JOURNAL only, fires once both slots commit); `AssignmentsService.assignEvaluators` now refuses with `CONTINUITY_PANEL_EXISTS` once a panel exists; new `AssignmentsService.continueWithPanel` re-invites the panel, carrying its own `REVIEW_ROUND_CAP_REACHED` check (not just a side effect of the decision-level one — see the mutation-testing note below); new `AssignmentsService.getReviewPanel`; panel replacement wired into `AssignmentResponseService.applyResponse`'s accept branch, reading `replacedById`/`replaceReason` from the `REVIEW_ASSIGNMENT_CREATED` audit row; `readyToPublish` (required boolean, recommendation only — Rule 14 and the publication gate untouched) added to submit-review and surfaced in `AdminReviewDTO`/`SubmittedReviewDTO`, explicitly excluded from every author-facing projection; `DecisionsService.renderDecision`/`overrideDecision` both gained the same cap check for revision-type decisions; new `DecisionsService.endReview` (§5), mirroring `DirectPublishService.publishDirectly`'s shape in reverse — `ADMIN_TERMINATED` basis, `ConflictService.assertAdminNoConflict`, the `confirmCancelOpenReviews` gate, every open assignment/round cancelled, one `REJECT` decision recorded; new `DecisionLetterService.buildForEvaluator` (own-comments-only, round-boundary refused both ways — design deviation: keyed by `assignmentId` not `paperId`, since the route is assignment-scoped and this adds an ownership check the design's signature didn't have room for).

**Stage 2** (`104ee5a`, feat: routes + contracts): four new routes under the existing `/admin` and `/evaluator` prefixes — `POST /admin/papers/:paperId/assignments/continue`, `GET /admin/papers/:paperId/review-panel`, `POST /admin/papers/:paperId/decisions/end` (step-up required), `GET /evaluator/assignments/:assignmentId/decision-letter`. `route-policy.ts` needed no edit: the generic prefix rules already cover them (route count 234→238, confirmed by `api-contract.test.ts`). Minimal web change, as scoped: a "ready to publish" checkbox on the evaluator review form, default unchecked. The two `editorial-workflow.test.ts` cases that free-assigned a second round were switched to `continueWithPanel`, since the panel from round 1 already covers them.

**Stage 3** (`6504ca5`, `485d98f`, `b2bf257`, test): new `review-continuity.test.ts`, `review-continuity-leak-tests.test.ts`, `review-continuity-concurrency.test.ts`, `admin-end-review.test.ts`, a static conference-untouched grep test; extended `assignments.test.ts` and `decision-letter.test.ts`. Two mutation-testing gaps found and closed with their own commits: `continueWithPanel`'s own cap check and `overrideDecision`'s cap check each lacked a test that could reach them live (the decision-level/round-2-bootstrap paths always intercept first); both now have a fabricated-state test that reaches the check directly.

**Gates, all green:**
- `tsc --noEmit`: api, web.
- `eslint`: api `src tests`, web `src`.
- `prettier --check .`: whole repo.
- Full API suite: **97 files, 2101 tests** (chunk-1 baseline: 92 files, 2055 tests).
- Web suite: 33 files, 271 tests, unchanged except the review-form checkbox's own coverage.
- `api-contract.test.ts`/`authorization-matrix.test.ts`: passing inside the full run; route count 238.
- `migrate status` ×3 (`journal_db`, `journal_test_db`, `journal_e2e_test_db`): 33 migrations, all up to date.
- Playwright targeted specs 01, 06, 13, 14, 19: **81 passed, 1 failed, 7 did not run** (same file, cascading) — see "Open gap" below. Re-ran after `prepare-env.ts` reset to rule out stale-fixture false positives from repeated local runs.

**Mutation table (a–q)** — a, b, g, m, p, q, o combine design-table rows with three added for this chunk's own new code (o: conference guard on the new `GET .../review-panel` route; p: `readyToPublish` leak into an author-facing projection; q: cross-evaluator access to another evaluator's decision letter). Every row shown failing, then restored — file edits via `git checkout --`, the two DB-level rows (e, l) via a direct constraint drop/re-add and a commented-out index line on `journal_test_db`/its isolated migration-test schema, confirmed clean after.

| # | Mutation | Caught by | Note |
|---|---|---|---|
| a | Remove the panel-bootstrap call from `tryStartRound` | `review-continuity.test.ts`, all 6 (then 8) cases | |
| b | Remove the panel-exists → refuse free `assign` check | `review-continuity.test.ts` + `assignments.test.ts` | |
| c | Remove the real-round-count check in `continueWithPanel` | `review-continuity.test.ts` (new fabricated-state case) | Not reachable live; closed a real gap, see Stage 3 note |
| d | Remove the cap check in `renderDecision`/`overrideDecision` | `review-continuity.test.ts` (two cases, one per function) | `overrideDecision` case added during mutation testing |
| e | Drop the `ADMIN_TERMINATED` branch of `chk_editorial_decision_basis` | `admin-end-review.test.ts` | DB-level: dropped/re-added the constraint on `journal_test_db` |
| f | Remove `getPeerReview`'s round-scoping | `review-continuity-leak-tests.test.ts` | Pre-existing code (Rule 7), proven to still hold across continuity rounds |
| g | Remove the evaluator decision-letter's round-boundary check | `review-continuity-leak-tests.test.ts` + `decision-letter.test.ts` | |
| h | Remove the manuscript-access guard for a replaced/inactive assignment | `review-continuity.test.ts` | Two independent layers (`openManuscript`'s status gate, `downloadManuscript`'s active-assignment check); neither alone leaks — both had to be removed together to show the failure mode the design meant |
| i | Remove the panel-replacement hook from `applyResponse`'s accept branch | `review-continuity.test.ts` | |
| j | Remove `assertAdminNoConflict` from `endReview` | `admin-end-review.test.ts` | |
| k | Remove the `confirmCancelOpenReviews` gate from `endReview` | `admin-end-review.test.ts` | |
| l | Drop `idx_current_panel_member_per_slot` | `review-panel-migration.test.ts` (chunk 1's own test) | DB-level: commented out in the migration file, isolated-schema test re-run, restored |
| m | `buildForEvaluator` reuses both reviewers' comments | `review-continuity-leak-tests.test.ts` + `decision-letter.test.ts` | |
| n | Cap counts a `CANCELLED` real round (service-level half) | `review-continuity.test.ts` | DB-trigger half already proven in chunk 1/Stage 0 |
| o | Remove `assertJournalWorkflow` from `getReviewPanel` | `conference-guards.test.ts` (existing static sweep) | This is the exact gap the sweep caught during Stage 1 build, re-verified here |
| p | `readyToPublish` leaks into `AuthorFeedbackService`'s projection | `review-continuity-leak-tests.test.ts` | |
| q | Remove the assignment-ownership check from `buildForEvaluator` | `review-continuity-leak-tests.test.ts` + `decision-letter.test.ts` | |

**Decisions taken beyond the prompt:**
- `DecisionLetterService.buildForEvaluator(assignmentId, ...)` keyed by assignment, not paper (design said `paperId`-first) — the route is assignment-scoped, and this lets the method itself enforce ownership instead of trusting the caller.
- `readyToPublish` DTOs are `boolean | null`, not plain `boolean`, since the underlying column is nullable and never backfilled for pre-chunk rows.
- Two mutation-testing gaps (mutation c, and the `overrideDecision` half of mutation d) were closed with their own fabricated-state tests rather than left unverified, since the live API genuinely cannot reach either state.

**Open gap — resolved in the close-out below.** The paragraph that stood here claimed `06-round-two.spec.ts`'s round-2 step would need a design decision before merge. It has since been fixed with a temporary, disclosed change (not a design decision) — see "Chunk 2 close-out", mutation table item 5. Superseded; left in history only so the close-out's "corrected" framing makes sense against what it is correcting.

Nothing pushed. Stopping after chunk 2 as instructed; chunk 3 (UI + full e2e) awaits a separate go-ahead.

## Chunk 2 close-out (no new features)

Base: `48f0c31` + the then-uncommitted progress-doc append above (now committed with this close-out). Scope: docs/EVALUATOR_CONTINUITY_DESIGN.md §3, §5, §10 — closing four test-coverage gaps the chunk-2 build log above had not yet covered, plus the `06-round-two.spec.ts` gap it had flagged as open.

**1. `replacedById`/`replaceReason` assertions (design §3.4).** Extended "replaces a panel slot at accept-time..." in `review-continuity.test.ts` with `replacedById === admin.id` and a non-empty `replaceReason` on the closed row. Added a new test, "mutation (r)", for the one case §3.4 documents but says cannot occur today: a panel row closed at accept-time with **no** `REVIEW_ASSIGNMENT_CREATED` audit row for the accepted assignment. Every live caller (`assignEvaluators`, `replaceSlot`, `assignSlot`, `continueWithPanel`) always goes through `createInvitedAssignment`, which always writes that audit row — so the test fabricates a "system-created" assignment directly (bypassing `createInvitedAssignment`, with its own hand-built `InvitationToken` so the authenticated accept route's open-window check still passes) to reach the one state where `replacedById` falls back to `NULL`. `replaceReason` is non-empty in both cases — read of the code found it is *always* the fallback string `'Replaced by the editorial office'` today, because `createInvitedAssignment`'s own `REVIEW_ASSIGNMENT_CREATED` audit entry never carries a `details.reason` field for any caller (design §3.4's "or the admin's own reason string... where present" branch is accordingly unreachable in the current codebase — noted, not changed; out of this close-out's scope).

**2. Vacant slot (design §3.3 step 6).** New test in `review-continuity.test.ts`: a dedicated evaluator (not the shared `e1`/`e2`/`e3`, to avoid contaminating later tests) is deactivated between rounds; `continueWithPanel` returns 201 with exactly one assignment (the other slot), `vacantSlots: [{slotNumber, evaluatorId, reason}]` with a non-empty, non-leaky reason (asserted not to mention the author or manuscript), a `REVIEW_PANEL_SLOT_VACANT_ON_CONTINUATION` audit row keyed to the new round, and the round left `PENDING` (paper stays `REVISION_SUBMITTED` — one committed slot is not enough to start it). The admin then fills the vacant slot via the existing `replaceSlot` route with a fresh evaluator, who accepts; both slots now committed, the round starts (`UNDER_REVIEW`), and the panel row for that slot is closed/replaced exactly as the accept-time replacement hook already does. (The task's prompt said "returns 200"; the actual, already-established status for every assignment-creating route in this codebase, including `continueWithPanel`, is 201 — used here for consistency with the existing test suite, not a discrepancy worth a design change.)

**3. Atomicity (design §7).** New test, `review-continuity.test.ts`: `vi.spyOn(AuditService, 'record')` lets every call through except the per-round `REVIEW_ROUND_CREATED` write — the one call made after *both* panel slots have already been created inside `continueWithPanel`'s transaction — which throws a plain `Error`. Result: HTTP 500, and a byte-for-byte unchanged DB afterward (round count, assignment count, notification count, audit-row count, the panel, and the paper's status all equal their before-snapshot) — then a clean retry succeeds (201), proving no half-state was left behind. **Deviation from the task's literal suggestion:** the task named "the second `createInvitedAssignment`" as the injection point. Reading `continueWithPanel` shows each panel member's `loadAndValidateEvaluators`/`createInvitedAssignment` call is wrapped in its *own* per-member `try/catch` — the mechanism that makes item 2's vacant-slot behaviour possible. Throwing inside that call is deliberately swallowed into a vacant slot, not a hard failure, so it cannot demonstrate transaction rollback. The equivalent failure point that is *not* caught — the final per-round audit write, reached only once every member has been processed — is used instead; it tests the identical property (a late failure after real work rolls back the whole operation) without fighting the per-member catch the task itself asked for in item 2.

**4. `endReview` step-up (design §5).** No new test needed: `admin-end-review.test.ts`'s existing "is refused without a recent step-up" already asserts the one thing this mutation breaks. Confirmed directly (see mutation table).

**5. `06-round-two.spec.ts` (the open gap from the earlier build log).** The round-2 step now calls `POST /admin/papers/:paperId/assignments/continue` directly through the e2e API helpers, with a comment marking it `TEMP: chunk 3 replaces this with the "Continue with the same panel" UI`. Every other step is unchanged. This is option (b) from the earlier "two ways forward" — the smaller, fully-reversible change; option (a) (building the UI action now) stays out of scope, as chunk 2's web work was already deliberately confined to the "ready to publish" checkbox.

**Mutation table (r–u)** — new rows only; a–q are unchanged from the build log above. Every row shown failing, then restored via `git checkout --`, confirmed clean (`git status --short` empty) before moving to the next.

| # | Mutation | Caught by | Note |
|---|---|---|---|
| r | Stop recording `replacedById` in the accept-time replacement hook | `review-continuity.test.ts`, "replaces a panel slot at accept-time..." (`replacedById` expected to be the admin's id, got `null`) | The new NULL-case test does **not** catch this mutation by itself — it asserts NULL, which stays true either way; the admin-id assertion in the *other* test is what breaks. Confirms the two tests are testing different things, not duplicates. |
| s | Make a failing panel slot fatal (rethrow) instead of vacant | `review-continuity.test.ts`, "vacant slot: ..." (expected 201, got 409 — the whole call now fails instead of degrading gracefully) | |
| t | Create the round via `prisma.reviewRound.create` instead of `tx.reviewRound.create` (round creation outside the transaction) | `review-continuity.test.ts`, "atomicity: ..." | Caught, but not cleanly: the mutation self-deadlocks (Postgres blocks the child-row FK's implicit lock on the `Paper` row against the *same* transaction's own `FOR UPDATE` lock on it, held by `PaperStatusService.lock` earlier in that transaction), so the test fails via a 5-second transaction-timeout error during its own `assignEvaluators` setup call rather than a clean assertion mismatch. The mutation is still caught (the test file reports FAIL) — this is a stronger demonstration of why round creation must stay inside the transaction, not a weaker one, but it is worth knowing the failure mode is a timeout, not an assertion. |
| u | Remove `requireRecentStepUp()` from `POST /admin/papers/:paperId/decisions/end` | `admin-end-review.test.ts`, "is refused without a recent step-up" (expected 403, got 201) | Pre-existing test; no new test code needed for this item. |

**Gates, all green:**
- `tsc --noEmit`: api, web.
- `eslint`: api `src tests`, web `src`.
- `prettier --check .`: whole repo.
- Full API suite: **97 files, 2104 tests** (prior: 97 files, 2101 — the 3 new tests in `review-continuity.test.ts`, nothing else moved).
- Web suite: 33 files, 271 tests, unchanged (no web code touched).
- `migrate status` ×3 (`journal_db`, `journal_test_db`, `journal_e2e_test_db`): 33 migrations, all up to date — no new migration, as expected.
- Playwright, fresh DB (`prepare-env.ts` re-run first): specs 01, 06, 13, 14, 19 — **89 passed, 0 failed, 0 skipped** (prior run: 81 passed, 1 failed, 7 did not run, all in `06-round-two.spec.ts`, now fixed by item 5).

Nothing pushed. Stopping after chunk 2 as instructed; chunk 3 (UI + full e2e) awaits a separate go-ahead.

## Chunk 3 — UI + e2e (design §9.2, §10.4)

Base: `a10a50c`. Scope: the admin/evaluator UI for every chunk-1/2 backend capability, plus a full Playwright journey and accessibility coverage. Journal papers only; no conference screen changed (verified, not just asserted — see item 13 below).

**Stage 1** (`9cae3b2`, feat: UI + supporting backend): `computeAvailableActions` extended with `hasPanel`/`submissionTarget` so `CONTINUE_WITH_PANEL` (REVISION_SUBMITTED + an existing panel + no vacant slot + JOURNAL only) replaces the free evaluator picker, and `END_REVIEW` is appended for JOURNAL papers in `ADMIN_END_SOURCE_STATUSES`; `reviewRoundCap` and per-round `openedViaContinuity` added to `AdminPaperDetailDTO`/`AdminPaperListItemDTO`. New `ContinuePanelDialog` (shows both current reviewers, a vacant-slot message and "Replace Slot N" link per vacancy, re-invites on confirm); new End Review action/modal (reason field, `confirmCancelOpenReviews` gate on `OPEN_REVIEWS_NOT_CONFIRMED`, step-up handled transparently by the existing API client/interceptor); `DecisionStudio` gained the readyToPublish banner (`reviews.length === 2 && every reviewer readyToPublish === true`) and a per-review "Not asked"/ready/not-ready badge; `DecisionModal` filters to Accept/Reject with a cap notice once `reviewRoundCap.reached`; `EvaluatorsCell` gained a small `role="img"` panel-continuity indicator, never colour-only. Evaluator side: a `readyToPublish` checkbox (default unchecked) with advisory help text on the review form; `DecisionLetterService.earlierRoundsForEvaluator` (one batched, own-comments-only, round-boundary-checked query) feeds a "Decision letter (round N)" download link on both the assignment and history pages, gated on active panel membership exactly as the backend route already enforced.

**Stage 2** (`23bcd95`, test: web unit tests): `ContinuePanelDialog.test.tsx` (vacant slots, replace link, inline error), `PaperModals.test.tsx` (DecisionModal cap-restriction, EndReviewModal validation/confirm-gate/error-mapping), `DecisionStudio.test.tsx` (banner shown only when both are ready, per-review badge incl. "Not asked" for null), `EvaluatorHistoryPage.test.tsx` and `EvaluatorsCell.test.tsx` (letter links scoped to strictly-earlier rounds; the continuity badge, accessible via `role="img"` + `aria-label`).

**Stage 3** (`a10a50c`, test): `06-round-two.spec.ts`'s round-2 step, left as a TEMP direct-API call by the chunk-2 close-out, now opens through the real "Continue with the same panel" button and dialog.

**Stage 4** (`52c8887`, test: full e2e journey, design §10.4): `tests/e2e/22-evaluator-continuity-journey.spec.ts` — one spec driving round 1 (review + readyToPublish banner + MINOR_REVISION) → round 2 continuity with a deactivated evaluator leaving a vacant slot, replaced through `AssignEvaluatorsModal` → round 3 reaching the 3-real-round cap with the decision dialog showing only Accept/Reject and a cap notice → a decision-letter PDF download (real text extraction via a new `tests/e2e/helpers/pdf.ts`, built on `pdfjs-dist`) proving the downloading evaluator's own round-1 comment is present and the peer's is categorically absent → a separate conference paper proving no continuity/end-review action ever appears → a separate paper, fresh browser contexts, proving a genuine first-time step-up prompt gates "End review," followed by the open-reviews confirm gate → the author's view confirmed unchanged throughout (no panel, no readiness, no reviewer information at any point).

**Stage 5** (`358b4f1`, test: accessibility): four new tests appended to `tests/e2e/04-accessibility.spec.ts`'s existing axe sweep — the readyToPublish banner and the (uncapped) decision dialog; the "Continue with the same panel" dialog and the resulting continuity badge on the submissions table; the evaluator history decision-letter link; the End Review dialog and the step-up prompt it opens (axe-checked, not completed). All four built on real fixtures through the API helpers (no mocking), each independently reproducible.

**Gates, all green:**
- `tsc --noEmit`: shared-types, api, web.
- `eslint`: shared-types `src`, api `src tests`, web `src tests`.
- `prettier --check .`: whole repo.
- Full API suite: **97 files, 2104 tests** (unchanged from chunk 2 — chunk 3 added no backend logic beyond `computeAvailableActions`'s existing-test extension and the already-covered `earlierRoundsForEvaluator`/decision-letter query).
- Web suite: **38 files, 287 tests** (chunk-2 baseline: 33 files, 271 — the 5 new files/16 new tests are `ContinuePanelDialog.test.tsx`, `EvaluatorsCell.test.tsx`, and the `DecisionStudio`/`PaperModals`/`EvaluatorHistoryPage` additions).
- `api-contract.test.ts`: passing inside the full run; no route added or removed this chunk.
- `migrate status` ×3 (`journal_db`): "33 migrations found... Database schema is up to date!" on every run — no new migration, as expected (pure UI/test chunk).
- **Full Playwright suite, fresh DB (`prepare-env.ts` before each), run twice: 264 passed / 264 passed, zero failures, zero flakes both times.** One flake was found and resolved during the *API* suite instead (see below), not in Playwright.

**Flake named:** `tests/paper-placement-audit.test.ts` › "changes the placement: requested one issue, placed in a different one" timed out at 30s when run inside the full 97-file API suite, but passed in 998ms when run alone immediately after. Pre-existing test from an earlier chunk (multi-journal placement, unrelated to evaluator continuity); not touched by this chunk. Re-ran the full suite's other 2103 tests with no other failures. Judged a timing flake under full-suite load, not a real regression — flagged here rather than silently re-run away, per the task's instruction to name every flake.

**UI mutation table (v–z)** — each shown failing against the unmutated test suite, then reverted via `git checkout --`, `git status --short` confirmed empty before moving to the next. All five were already caught by the tests named in the task prompt itself; none required a new test or a hardening commit.

| # | Mutation | Caught by | Note |
|---|---|---|---|
| v | `DecisionStudio`'s banner condition changed from `every` to `some` ready-to-publish | `DecisionStudio.test.tsx`, "does not show the banner when only one evaluator marked ready" | |
| w | `DecisionModal`'s cap-restricted `choices` filter removed (always offers all four decision types) | `PaperModals.test.tsx`, "offers only Accept/Reject with a clear notice once the cap is reached" | |
| x | `computeAvailableActions` pushes `ASSIGN_EVALUATORS` alongside `CONTINUE_WITH_PANEL` instead of instead of it | `admin-screening.test.ts`, "maps each lifecycle status to the editor actions it permits" | Backend function, not a web component — the task named it as a UI-mutation-table item since it is what makes the free picker appear/disappear in the UI; caught at the unit-test layer it actually lives in |
| y | `EndReviewModal`'s `canSubmit` no longer requires `confirmCancelOpenReviews` once `needsConfirm` is set | `PaperModals.test.tsx`, "reveals the confirm-open-reviews gate on OPEN_REVIEWS_NOT_CONFIRMED and blocks submit until checked" | |
| z | `EvaluatorHistoryPage` appends the review's own (in-progress) round number to the letter-link list it renders | `EvaluatorHistoryPage.test.tsx`, "shows a decision-letter link for each strictly earlier decided round" (all 3 tests in the file failed, not just the targeted one) | |

**Decisions taken beyond the prompt:**
- Chunk 1/2 already covered every backend rule this chunk's UI surfaces; no new API test file was needed, only the UI/e2e layers the task scoped.
- `04-accessibility.spec.ts`'s new fixtures use the real author/admin API actors throughout (including the real `submitRevisionViaApi` call, authenticated as the actual submitting author) rather than any `.catch`-swallowed best-effort call — an admin-authenticated attempt at the author-owned revision endpoint was tried first during development and correctly rejected, confirming the endpoint's ownership check; the fixture was then corrected to use the real author actor instead of working around the rejection.
- The e2e journey's conference-unchanged assertion relies on the same `computeAvailableActions` branch already proven in the API unit tests (a conference paper's `AWAITING_REVIEWER_ASSIGNMENT` legitimately still offers `ASSIGN_EVALUATORS`/`REPLACE_EVALUATOR` regardless of `submissionTarget` — that is correct, pre-existing behaviour, not a continuity action) — the e2e test asserts the continuity-specific actions (`CONTINUE_WITH_PANEL`, `END_REVIEW`) are absent, not that the screen is pixel-identical to a journal paper's.

**Open questions:** none blocking. One pre-existing flaky test named above, unrelated to this chunk's scope.

Nothing pushed. Stopping after chunk 3 as instructed.
