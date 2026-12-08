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
