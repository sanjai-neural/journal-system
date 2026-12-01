# Conference C3 (reviewing + batch release) — progress checkpoint

## C3a — Program Committee & assignment: done and verified

All gates green. Nothing left open in C3a; C3b (reviews & decision secrecy) has not been started.

### What's done
- Schema: `ConferenceCommitteeMember` + `ConferenceCommitteeStatus` enum; `InvitationToken.committeeMemberId`;
  `InvitationToken`'s `chk_invitation_token_purpose` CHECK widened to admit `CONFERENCE_PC_INVITATION` (the
  init migration had this constraint and it was missed on the first pass — found by the API test suite,
  fixed in the same migration). Migration `20261130171655_conference_committee`, applied to `journal_db`,
  `journal_test_db` and `journal_e2e_test_db`.
- Guard widening (layer 2 service list + layer 3 DB trigger) through `DECISION_PENDING` only —
  `ACCEPTED`/`REJECTED` remain refused until C3b, exactly per amendment b.
- `ConferenceCommitteeService`: invite (re-invites a declined/cancelled row), list, cancel, and the token +
  authenticated-session respond flow — mirrors `AssignmentResponseService` exactly, reusing
  `NotificationType.ASSIGNMENT_UPDATE` (no new enum value) and the existing invitation-token mechanism.
- `ConferencesService.startReview`: explicit chair action (never implicit in assignment, amendment c),
  gated on a `reviewDeadline` already set in the future.
- `AssignmentsService`: PC-filtered candidate picker, chair-conflict check (shared with direct-publish via
  the new `ConflictService.assertAdminNoConflict`), `IN_REVIEW` + deadline preconditions, PC-membership
  check on `assignEvaluators`/`replaceSlot`/`assignSlot`, `categoryLabelFor` (track name, never the null
  journal `subjectCategory`) threaded through every evaluator-facing message/email that used to assume a
  journal paper.
- Web: admin "Program Committee" tab on the conference builder (invite dialog, member list, cancel, "Start
  review" button); evaluator-facing public token page `/evaluator/pc-invitations/:token`; the conference's
  "Submissions" tab title is now a link to the paper detail page (`AdminPaperDetailPage`), closing the one
  real UI gap found while building the Playwright spec — without it there was no way to reach "Assign
  evaluators" for a conference paper at all, since `/admin/papers` itself is journal-only by design
  (AGENTS.md §3.4) and the conference's own queue had no detail link.
- `docs/API_CONTRACT.md`: 192 → 199 routes (7 new: `start-review`, committee list/invite/cancel,
  `pc-invitations` GET/respond, authenticated committee respond).
- `AGENTS.md` §3.4/§3.5: already applied in the prior (design-approval) task; unchanged here.

### Gate results
- `npx tsc --noEmit` (api, web): clean.
- `npm run lint` (api, web): clean.
- `npx prettier --check` on every changed file: clean.
- `apps/api` full suite: **1756/1756 passed** (new: `conference-committee.test.ts` 12,
  `conference-review-assignment.test.ts` 7; `conference-guards.test.ts` updated for the now-allowed
  `evaluator-candidates` route and the `assignments` route's new refusal code).
- `apps/web` full suite: **259/259 passed**, no regressions.
- Playwright `tests/e2e/19-conference.spec.ts`: **23/23 passed** (8 new, appended as describe block 5),
  including an axe scan at every new UI surface (Program Committee tab empty state, invite dialog, PC
  invitation page, Start review button, assignment dialog). Full suite not re-run in this chunk (C3c's gate
  calls for that); this one file was run standalone, twice, both green.

### Found and fixed while building this chunk (not scope creep — needed for the above to pass)
1. `chk_invitation_token_purpose` DB CHECK constraint (see above) — the migration added the new purpose
   to the enum-shaped column's comment/type but not this hand-maintained raw-SQL CHECK; caught by
   `conference-committee.test.ts`, fixed in the same migration file, re-applied to all three databases with
   the migration-tracking checksum corrected (`migrate resolve`).
2. Backdating a single conference deadline field directly in a test broke the DB's
   `chk_conference_deadline_order` CHECK (it compares the six deadline fields to each other, not to `now()`).
   Fixed by backdating all six fields together, preserving their relative order
   (`backdatedDeadlines()` helper in `conference-review-assignment.test.ts`).
3. `EvaluatorCandidateDTO`'s id field is `userId`, not `id` — caught by the new picker test.
4. Declining a Program Committee invitation requires a `declineReason` (≥5 chars), same as a review
   invitation decline — `respondToCommitteeInvitation()`'s test helper now supplies one.
5. The conference's "Submissions" tab had no way to reach a paper's detail/assignment page (see above) —
   added the missing link rather than routing the Playwright spec around the gap, since a chair with no
   browser path to "Assign evaluators" is a real product gap, not a test-only inconvenience.

## C3a close-out (2026-12-01)

No new features, no C3b work. Six items, as requested; one commit per item that changed code (items 1, 4
and 5 are pure verification — no production or lasting test code to commit beyond what items 2/3 added).

### 1. Test count reconciliation

Before (commit `047236a`, the pre-C3a baseline — reproduced in an isolated git worktree + throwaway database
rather than trusted from memory) vs. after (this chunk's `HEAD` at the time of this close-out):

| Suite | Before | After | Diff |
|---|---|---|---|
| `apps/api` (vitest) | 66 files, **1712 tests** | 68 files, **1756 tests** (pre-items-2/3; 70 files/1767 after) | **+44** (+2 files) |
| `apps/web` (vitest) | 30 files, 259 tests | 30 files, 259 tests | 0 (no web test file touched in C3a) |
| Playwright (full suite, fresh DB) | 221 tests | 228 tests | +7 (all in `19-conference.spec.ts`, describe block 5) |

The API `+44` is fully reconciled, file by file (`diff` of the two runs' per-file counts showed exactly these
three lines changed, nothing else):

- `tests/conference-committee.test.ts` — **new file, 12 tests**.
- `tests/conference-review-assignment.test.ts` — **new file, 7 tests**.
- `tests/authorization-matrix.test.ts` — **789 → 814, +25 tests**. Not a new test file; this file generates
  its test cases from the live route table (`describe.each` over every guarded route). C3a added 5 newly
  *guarded* routes (routes that exist and require a role, as opposed to the 2 new `PUBLIC` ones, which add
  no cases here): `GET`/`POST .../committee`, `POST .../committee/:memberId/cancel`, `POST .../start-review`
  (all ADMIN-only) and `POST /evaluator/committee/:memberId/respond` (EVALUATOR-only). Each guarded route
  generates exactly 5 cases (2 fixed: anonymous 401, forged-token 401; plus one `it.each` per refused role
  and one per allowed role — 2 refused + 1 allowed = 3, for 3 roles total either way). **5 routes × 5 = 25**,
  confirmed by listing the actual generated test names (`refuses anonymous/forged/role X` ×2, `lets role Y
  through` ×1, for each of the 5 routes).

25 + 12 + 7 = **44**. Nothing unaccounted for. (The two new `PUBLIC` routes, `GET`/`POST
/evaluator/pc-invitations/:token`, only add one entry each to `EXPECTED_PUBLIC` — an existing, already-counted
assertion — and were not expected to add new dynamic cases; confirmed they didn't.)

### 2. Reviewer file isolation (conference papers)

New file `tests/conference-reviewer-file-isolation.test.ts`, 5 tests, all against the *existing* reviewer
file routes (`GET /papers/:paperId/versions/:versionId/download`,
`GET /papers/:paperId/versions/:versionId/supplementary-download` — no new routes):
- the assigned reviewer receives only the blinded copy, refused `original` (403 `DOWNLOAD_ACCESS_DENIED`);
- the assigned reviewer is refused the supplementary file (same code);
- the assigned reviewer is refused another paper's blinded file (same code);
- a Program Committee member accepted onto the conference but not assigned to this paper is refused;
- the author's `feedback`/`timeline` views contain neither reviewer's e-mail nor id.

### 3. Guard tests at all three layers

New file `tests/conference-guard-widening.test.ts`, 6 tests. One finding changed the plan: **a conference
paper cannot reach `ACCEPTED`/`REJECTED` in the database at all**, even via raw SQL that bypasses the
application entirely — layer 3 (the trigger) blocks it unconditionally, before layer 1 or 2 are ever reached.
So "layer 1 refuses it while the paper is actually `ACCEPTED`/`REJECTED`" is not constructible without first
disabling the trigger for that one test (`ALTER TABLE "Paper" DISABLE/ENABLE TRIGGER
trg_guard_conference_paper_status`), which the test does, narrowly, to prove layer 1 does not depend on
status at all (it refuses every conference paper unconditionally, so it would still hold even in a future
bug that let a row slip past layers 2/3). Specifically proven:
- **(b)** `PaperStatusService.transition`, called directly: allows `UNDER_REVIEW`/`REVIEWS_COMPLETED`/
  `DECISION_PENDING`; refuses `ACCEPTED`/`REJECTED` with `CONFERENCE_PAPER_NOT_SUPPORTED_YET`, paper status
  unchanged.
- **(c)** Raw SQL `UPDATE "Paper" SET status = ...`, bypassing the application entirely: same allow/refuse
  split, refusal raising the trigger's own Postgres exception (`cannot move past DECISION_PENDING`).
- **(a)** With the trigger disabled and the paper forced to `ACCEPTED` then `REJECTED`: `direct-publish`,
  `decisions`, production (`POST /admin/publications`) and issue assignment
  (`POST /admin/archive/issues/:issueId/articles`) all still refuse with `CONFERENCE_PAPER_NOT_SUPPORTED_YET`
  — `assertJournalWorkflow` never inspects status, so this was expected, and is now directly tested rather
  than only inferred.

### 4. Mutation checks (five), each shown failing then restored

All five were applied, run, confirmed failing, reverted (`git checkout --` for source files; the trigger
function was restored by re-running the exact `CREATE OR REPLACE FUNCTION` SQL from the committed migration,
then byte-compared against `journal_db`'s live copy — identical). `git status --porcelain apps/api/src/` was
empty after all five.

| # | Mutation | Test run | Before | After (mutated) |
|---|---|---|---|---|
| a | Removed the committee-membership check (`if (acceptedCommittee && ...)` → `if (false && ...)`) in `AssignmentsService.loadAndValidateEvaluators` | `conference-review-assignment.test.ts -t "409s assigning an evaluator who has not accepted"` | pass | **fail**: got 201, expected 409 |
| b | Removed `'DECISION_PENDING'` from `PaperStatusService.CONFERENCE_ALLOWED_STATUSES` | `conference-guard-widening.test.ts -t "allows UNDER_REVIEW"` | pass | **fail**: transition threw `CONFERENCE_PAPER_NOT_SUPPORTED_YET` for `DECISION_PENDING` |
| c | Replaced `fn_guard_conference_paper_status()` with its pre-C3a (narrower) body, live in `journal_test_db` | `conference-guard-widening.test.ts -t "allows a raw UPDATE"` | pass | **fail**: raw UPDATE into `UNDER_REVIEW` raised the old trigger's exception |
| d | Disabled the owner-or-admin check in `PaperVersionsService.downloadSupplementary` (`if (false && !isOwner && !isAdmin)`) | `conference-reviewer-file-isolation.test.ts -t "refused the supplementary file"` | pass | **fail**: got 200, expected 403 |
| e | `ConflictService.assertAdminNoConflict` returns immediately, no check | `conference-review-assignment.test.ts -t "co-author"` **and**, unprompted, `tests/direct-publication.test.ts` (full file) | pass | **fail**: the conference test (got 201, expected 403) **and 4 pre-existing direct-publication tests** (`not as the submitter`, `not as a co-author matched by e-mail...`, `not as a co-author linked by account`, `not with a declared conflict of interest`) all failed too — direct, live proof the refactor in item 5 shares one real function, not two copies that merely look alike |

### 5. Direct-publication refactor — behaviour-identical

Old (`direct-publish.service.ts`, private `assertNoConflict`, commit `047236a`) vs. new (shared
`ConflictService.assertAdminNoConflict`, called from `direct-publish.service.ts` with
`action = 'publish this paper directly'`):

| Case | HTTP status | Error code | Message (old = new, byte for byte) |
|---|---|---|---|
| Submitter | 403 | `EDITOR_CONFLICT_OF_INTEREST` | `You cannot publish this paper directly: you are the submitter or an author of this manuscript. Another administrator has to handle it.` |
| Co-author (by e-mail match or account link — both exercise the same `IS_AUTHOR` branch) | 403 | `EDITOR_CONFLICT_OF_INTEREST` | same as above |
| Declared conflict | 403 | `EDITOR_CONFLICT_OF_INTEREST` | `You cannot publish this paper directly: a conflict of interest between you and this manuscript or its authors is on record. Another administrator has to handle it.` |

Existing tests covering all three (plus the two co-author sub-cases), in
`tests/direct-publication.test.ts`, `describe('an editor never publishes their own work directly')`:
`not as the submitter`, `not as a co-author matched by e-mail, whatever its capitals`,
`not as a co-author linked by account`, `not with a declared conflict of interest`. Ran by name: **4/4
passed**. (Mutation check (e), above, independently confirms these are wired to the same live function the
conference path now also calls — not a coincidence of identical text.)

### 6. Full gates

- `npm run typecheck` (shared-types, api, web): clean.
- `npm run lint` (shared-types, api, web): clean.
- `npx prettier --check` across `apps/**/*.{ts,tsx}`, `packages/**/*.ts`, `tests/**/*.ts`: **found 7 files
  with pre-existing line-wrap violations** (6 from the C3a backend commit, 1 — `apps/web/src/services/
  api-client.ts` — from the earlier step-up work; none from today's new test files). Fixed with
  `prettier --write`, diffed line by line to confirm every change was pure re-wrapping with no semantic
  change, then the full suites below were re-run to confirm. Prettier is now clean across the repo.
- `apps/api` full suite: **1767/1767 passed** (70 files: the 1756 from C3a's prior close plus 11 new —
  5 from item 2, 6 from item 3).
- `apps/web` full suite: **259/259 passed**, unchanged.
- `tests/api-contract.test.ts` and `tests/conference-journal-numbers-unchanged.test.ts`: both included in
  and passing as part of the full `apps/api` run above.
- Full Playwright suite on a fresh database, run **twice**: **228/228 passed both times** (no flakes; the
  previously-noted occasional `16-submission-stages.spec.ts` flake did not recur in either run).
- `prisma migrate status` on `journal_db`, `journal_test_db` and `journal_e2e_test_db`: all three report
  "Database schema is up to date!", 25 migrations found. The `20261130171655_conference_committee` row's
  checksum is identical across all three
  (`010fe9973cf0b8c102b74782ce66737a5234b280affe06a333b29a10aa909d05`), each `finished_at` set and
  `rolled_back_at` null. The live `fn_guard_conference_paper_status()` body in `journal_test_db` (temporarily
  replaced during mutation check (c), then restored) was byte-compared against `journal_db`'s untouched copy
  and is identical.

## C3b chunk B1 — decision recording & secrecy (backend + tests): done and verified

Batch release (C3c) explicitly out of scope: no release route, no release e-mails, no
`DECISIONS_RELEASED` transition. All gates green.

### What's done
- Schema: `ConferenceDecision` (`outcome ACCEPT|REJECT`, `decisionLetter` plain text, `isCurrent`/
  `isOverride`/`previousDecisionId` chain mirroring `EditorialDecision`, nullable `releasedAt`, partial
  unique index `idx_current_conference_decision_per_paper` enforcing one current decision per paper) and
  `ConferenceDecisionOutcome` enum. Migration `20261130223409_conference_decisions`, applied to
  `journal_db`, `journal_test_db` and `journal_e2e_test_db` (matching checksum on all three, confirmed
  below).
- Guard widening (amendment d): `fn_guard_conference_paper_status` now admits `ACCEPTED`/`REJECTED` for a
  conference paper only when a matching, **released** `ConferenceDecision` exists — checked by a second,
  independent `EXISTS` condition, not merely the status being in the allowed list. `PaperStatusService`'s
  `CONFERENCE_ALLOWED_STATUSES` simply widens to match; it does not re-check the decision itself (that
  stays the DB trigger's job alone — nothing in this chunk calls `transition` to either status for a
  conference paper at all, since `recordDecision` never calls it and release is C3c). Layer 1
  (`assertJournalWorkflow`) is unchanged: it never looked at status, so it needed no change.
- New route group `/admin/conference-papers/:paperId/decision` (admin-only, conference-paper-only by
  construction): `GET` the current decision or `null`; `POST` records a first decision or replaces the
  current one (requires a written reason to replace, mirroring `EditorialDecision`'s override); `DELETE`
  clears it, no replacement. All three refuse once the paper leaves `DECISION_PENDING`, once the current
  decision is released, or if the acting admin has a conflict of interest with the paper (reusing
  `ConflictService.assertAdminNoConflict`, the same function C3a's assignment check and direct publication
  share). Recording/replacing/clearing never touches `Paper` — confirmed by a dedicated whole-row-unchanged
  test, not just by reading the code.
- `author-feedback.service.ts`'s `getFeedback` gained an additive, conference-only branch gated on
  `ConferenceDecision.releasedAt IS NOT NULL`, same shape as the journal path (`decisionType`/
  `decisionLetter`/`isOverride`/anonymised `Reviewer N` reviews), `revisionDeadline` always `null` (no
  revision outcome exists for a conference paper). Dormant until C3c can release anything, but tested here
  against a synthetic already-released row so it is not dead code. The journal branch is untouched —
  confirmed by running the full suite, not just by inspection.
- `docs/API_CONTRACT.md`: 199 → 202 routes (the 3 new ones above).

### Gate results
- `npx tsc --noEmit`, `npm run lint` (shared-types, api, web): clean.
- `npx prettier --check .` over the **whole repo**: found 3 more pre-existing violations unrelated to this
  chunk (`.prettierrc`, `apps/api/src/modules/papers/file-sanitizer.worker.mts`, `apps/web/index.html`,
  none touched by C3a/C3b) — fixed in their own commit, confirmed pure whitespace/re-wrap, full suite
  re-run clean afterward.
- `apps/api` full suite: **1806/1806 passed**, 73 files (was 1767/70 at the end of the C3a close-out).
  The **+39** is fully reconciled by file:
  - `tests/authorization-matrix.test.ts`: 814 → 829, **+15** — the 3 new ADMIN-guarded decision routes ×
    5 generated cases each (2 fixed + 2 refused-role + 1 allowed-role, same pattern as every prior route
    addition this phase).
  - `tests/conference-decisions.test.ts` — new, **10**.
  - `tests/conference-decision-leak-tests.test.ts` — new, **8**.
  - `tests/conference-reviewer-isolation.test.ts` — new, **2**.
  - `tests/conference-guard-widening.test.ts`: 6 → 10, **+4** — rewritten for the new trigger behaviour
    (layer 2 no longer throws an `AppError` for `ACCEPTED`/`REJECTED`; the old `/cannot move past
    DECISION_PENDING/` trigger-message assertion is now `/matching, released ConferenceDecision/`) plus
    three new amendment-d probes (no decision / unreleased / mismatched outcome / allowed-matching) and a
    meta-test confirming the trigger is enabled.
  - `tests/conference-journal-numbers-unchanged.test.ts`: unchanged test *count* (still 1), but extended
    through `UNDER_REVIEW`→`REVIEWS_COMPLETED`→`DECISION_PENDING` plus a recorded-but-unreleased decision
    (this was a pre-existing gap from C3a never closed — design doc §9 called for it, fixed here). Caught
    a real, pre-existing-pattern issue while extending it: creating the two new evaluator accounts needed
    for the Program Committee moved `analytics.overview.reviewers.totalEvaluators` (a global, not
    journal-scoped, count) — not a leak, since evaluator accounts are a shared global resource by design,
    but it meant the two accounts had to be created before the "before" snapshot, not inside the "after"
    half, for the comparison to mean what it claims.
  15 + 10 + 8 + 2 + 4 = **39**. Nothing unaccounted for.
- `apps/web` full suite: **259/259**, unchanged (no web file touched in B1).
- `tests/api-contract.test.ts` and the extended `tests/conference-journal-numbers-unchanged.test.ts`: both
  included in and passing as part of the full `apps/api` run above.
- `prisma migrate status` on `journal_db`, `journal_test_db`, `journal_e2e_test_db`: all three report
  "Database schema is up to date!", 26 migrations found, matching checksum for
  `20261130223409_conference_decisions`. The live trigger function in `journal_test_db` (mutated and
  restored six times below) was byte-compared against `journal_db`'s untouched copy at the end and is
  identical.
- Full Playwright suite: not run for B1 (backend + API tests only; B2's gate is where it runs, per the
  chunk plan and the instruction for this close-out).

### Mutation checks (six), each shown failing then restored with a clean `git diff`
B1 was committed first (`f079522`) specifically so every mutation below could be reverted with
`git checkout --`, not by hand — `git status --porcelain apps/api/src/` was empty after all six.

| # | Mutation | Test run | Before | After (mutated) |
|---|---|---|---|---|
| a | Replaced `fn_guard_conference_paper_status()` (live, `journal_test_db`) with the amendment-d `EXISTS` clause removed | `conference-guard-widening.test.ts -t "still raises on a raw UPDATE into ACCEPTED or REJECTED with no decision at all"` | pass | **fail**: the raw UPDATE into `ACCEPTED` with zero decisions on record now *succeeded* (promise resolved `"1"` instead of rejecting) |
| b | `ConferenceDecisionsService.record` forced `tx.paper.update({ data: { updatedAt: new Date() } })` after locking | `conference-decision-leak-tests.test.ts -t "whole Paper row"` | pass | **fail**: `updatedAt` differed by milliseconds between before/after |
| c | `PapersService.getPaper` additionally queried the current `ConferenceDecision` and spread `conferenceDecisionOutcome` into the author-facing `PaperDTO` | `conference-decision-leak-tests.test.ts` (full file, run in order so an earlier test has already recorded a decision) | pass | **fail**, twice over: the leak test (`"ACCEPT"` appeared in the author's own `GET /papers/:id` response) **and**, independently, the static allow-list test (flagged `papers.service.ts` as a new, unlisted reference) |
| d | Added `import { type ConferenceDecision } from '@prisma/client'` to `editorial.queries.ts`, an unrelated, non-allow-listed module | `conference-decision-leak-tests.test.ts -t "no other source"` | pass | **fail**: the static test flagged `apps/api/src/modules/editorial/editorial.queries.ts` |
| e | `ConferenceDecisionsService.record` called `NotificationService.notify(tx, paper.submittingUserId, ...)` after creating the decision | `conference-decision-leak-tests.test.ts -t "sends no notification"` | pass | **fail**: notification count went from 2 to 3 |
| f | Removed the `ConflictService.assertAdminNoConflict` call from `lockPaperForDecision` | `conference-decisions.test.ts -t "refuses an admin with a conflict"` | pass | **fail**: a conflicted admin's recording succeeded (201) instead of being refused (403) |

(a) was applied directly to the live database function rather than a source file, so "restored with a
clean `git diff`" for it means: the function was re-created from the exact SQL in the committed migration
file, then byte-compared (`pg_get_functiondef`) against `journal_db`'s untouched copy of the same function
— identical, confirmed above.

## C3b chunk B2 — decision screen (web + Playwright): done and verified

### What's done
- `ConferenceDecisionPanel.tsx` (new): the "Reviews & decision" tab on `AdminPaperDetailPage` now branches
  on `paper.submissionTarget` — `DecisionStudio` for a journal paper (unchanged), this new panel for a
  conference one. Reuses `useReviewsForDecision` (the same already-generic `GET /admin/papers/:paperId/
  reviews` endpoint C3a proved works for conference papers) and the existing `ReviewScorecard`/
  `ReviewQualityControl` components verbatim for the side-by-side reviews-with-confidential-comments view.
  Record/replace/clear a decision through a modal and a confirm dialog, with a "Recorded — not released.
  Authors see nothing until the chair releases it" banner once one exists.
- The record/replace/clear action is **disabled with a server-computed reason** — not just a failed `POST`
  after the fact — whenever the paper isn't `DECISION_PENDING`, the current decision is already released,
  or the acting admin has a conflict of interest. This needed a small, B2-driven backend addition: `GET
  .../decision` now returns `{decision, canRecord, blockedReason}` (new `ConferenceDecisionsService
  .getStatus`, read-only, mirroring `lockPaperForDecision`'s checks without its row lock) instead of the
  bare decision DTO B1 shipped. `docs/API_CONTRACT.md` updated to match; `conference-decisions.test.ts`
  gained two new tests for the field (`canRecord:false` with a status reason, `canRecord:false` with a
  conflict reason for one admin while a different, unconflicted admin sees `true` for the same paper) —
  API counts below include these two.
- Reviewer side: confirmed the existing reviewer UI (`ReviewForm`/`ScoreSelector`, shared verbatim with
  journal papers, no conference-specific code) works end to end for a conference paper, through Playwright,
  not just inspection.
- Author side: confirmed via Playwright that `/author/papers` shows only `DECISION PENDING` and the raw
  page text contains neither the outcome nor the decision letter — no new author-facing code was needed
  (already proven at the API level in B1's leak tests; B2 exercises the same claim through the real UI).

### Gate results
- `npx tsc --noEmit`, `npm run lint` (shared-types, api, web): clean.
- `npx prettier --check .` over the whole repo: clean (no new violations this chunk).
- `apps/api` full suite: **1808/1808 passed**, 73 files — unchanged from B1's count; the two new
  `getStatus` tests replace what would otherwise have been a net addition, since no other API test file
  changed in B2.
- `apps/web` full suite: **259/259 passed**, no regressions.
- Full Playwright suite on a fresh database (B2's own gate, run once; see note below): **231/231 passed**
  (228 from before C3b + 3 new, all in `19-conference.spec.ts`'s new describe block 6), including axe at
  every new screen (the decision panel before and during the record dialog).
- `tests/api-contract.test.ts` and `tests/conference-journal-numbers-unchanged.test.ts`: both included in
  and passing as part of the full `apps/api` run above.

Two real bugs were found and fixed while building the Playwright spec, both in the test itself, not the
product:
1. **Stale `canSubmit` across two reviewer sessions.** Both evaluators were made to accept in the same
   loop, then the first evaluator's review was submitted immediately — but that evaluator's page had
   loaded (and cached `assignment.canSubmit`) *before* the second evaluator accepted, i.e. before the round
   actually started. The server was already correct; the fix was an explicit `reload()` on both reviewer
   pages after both had accepted, so each refetches the now-true `canSubmit`. The exact same hazard exists
   in principle for the journal flow, which avoids it structurally — it never accepts both evaluators in a
   shared loop before submitting either.
2. **Comments below `MIN_COMMENT` (50 characters).** `ReviewForm`'s client-side validation (`valid = ...
   !errors.comments`) silently blocks the confirm dialog from opening at all if `commentsForAuthor` is too
   short — no error was visible yet because `attempted` only flips to `true` inside the same submit
   handler, so the dialog simply never appeared and the test timed out waiting for it. Fixed by lengthening
   the two test review comments past 50 characters.

Both chunks of C3b are complete and committed (`25808f0`, `f079522` for B1; `2ec0a9a` for B2). C3b as a
whole — decision recording and secrecy, per docs/CONFERENCE_REVIEW_DESIGN.md §4/§8/§9/§10 and AGENTS.md
§3.5 — is done.

---

## C3c chunk 1 — batch decision release (backend + tests): done and verified

Per docs/CONFERENCE_REVIEW_DESIGN.md §5 with amendments (a) release blockers, (d) the released-decision
trigger condition, and (f) release notifications/e-mail failure handling, and AGENTS.md §3.5. Commit
`87b3110`. No release UI, no Playwright yet (C3c-2). Batch release itself is **not** wired into any
scheduler sweep — it is only ever triggered by the admin action, same as the design.

### What was built
1. **Schema + migration** (`20261201075047_conference_decision_release`): `ConferenceDecisionEmail` outbox
   (`conferenceId/paperId/conferenceDecisionId/recipient/recipientName/status/attempts/claimedAt/sentAt/
   lastError`, unique on `(conferenceId, paperId)`, same claim-before-send shape as `ReleaseEmail` but with
   `attempts`/`lastError` since a `FAILED` row here is retried explicitly, never just logged); an
   immutability trigger (`trg_guard_conference_decision_immutable`) that freezes `paperId`/`outcome`/
   `decisionLetter`/`isCurrent`/`releasedAt` and refuses any `DELETE`, once `releasedAt` is set — release is
   final. (`TRUNCATE`, which `resetDatabase()` uses, does not fire row-level `DELETE` triggers, so this
   does not interfere with test resets.)
2. **`conference-status.machine.ts`**: `IN_REVIEW: [DECISIONS_RELEASED]` — the one new transition; every
   other status keeps its existing (possibly empty) list.
3. **`conference-release-gate.ts`** (new, pure function, mirrors `release-gate.ts`'s style):
   `conferenceReleaseBlockers(papers)` — amendment a exactly: `DESK_REJECTED`/`WITHDRAWN`/`ACCEPTED`/
   `REJECTED` are exempt; `WITHDRAWAL_REQUESTED` blocks with its own reason ("resolve the withdrawal request
   first"), even if a decision is on record; every other status without a current decision blocks, naming
   the paper and its status. Unit-tested directly against every `PaperStatus` value, not only the ones a
   live fixture can reach (`ACCEPTED`/`REJECTED`-as-already-exempt included).
4. **`conference-release.service.ts`** (new) — `ConferenceReleaseService.getPreview(conferenceId)` (counts
   by outcome and by track, the blocking checklist, `canRelease` only when `IN_REVIEW` and blocker-free) and
   `.release(conferenceId, expectedVersion, admin, meta)`: one transaction, locks the conference
   (`lockConference`, existing precedent), refuses immediately if already `DECISIONS_RELEASED`
   (`CONFERENCE_DECISIONS_ALREADY_RELEASED`, no side effect — backstopped independently by the status
   machine's own empty `DECISIONS_RELEASED` transition list even if this explicit check were ever removed),
   checks `expectedVersion` and the conference-status transition, then — the key amendment-a move — locks
   **every paper of the conference**, in `id` order, with one raw `SELECT ... FOR UPDATE`, *before* reading
   anything (same precedent as `passReleaseGate` in `release.service.ts`): the blocker checklist is then
   re-run against data nothing can change out from under for the rest of the transaction. For each paper
   with a current, unreleased decision: stamps `releasedAt` **before** transitioning the paper (amendment d
   — the B1 trigger condition depends on this order), notifies the author in-app inside the same
   transaction (amendment f, matching `decisions.service.ts`'s immediate in-app notice), audits per paper
   plus one summary entry, and queues one `ConferenceDecisionEmail` row. After commit, sends the queued
   outbox.
5. **`conference-release-email.service.ts`** (new, mirrors `release-email.service.ts`) —
   `sendPendingConferenceDecisionEmails` (claim-before-send, `attempts`/`lastError` instead of a bare
   `error`), `listFailedConferenceDecisionEmails`, `retryFailedConferenceDecisionEmails` (amendment f:
   re-claims and resends exactly the `FAILED` rows of one conference; a `SENT` row is never touched, so a
   retry can never double-send; no `FAILED` rows is a safe no-op).
6. **`notificationEmails.conferenceDecision(...)`** (new template) — says "conference", carries the outcome
   and the decision letter only, links to the author's own portal page; never a reviewer identity or
   confidential comment, by the same construction as the existing `editorialDecision` template (a link to
   the portal, not an embedded review).
7. **Routes** (all under the existing `adminConferencesRouter`, reusing `conferenceParams`/`versionBody`):
   `GET .../:conferenceId/release-preview`; `POST .../:conferenceId/release-decisions`
   (`requireRecentStepUp()`, CSRF, `{expectedVersion}` — the existing optimistic-concurrency field doubles
   as the task's "explicit confirmation": the admin's client must have fetched the current version first);
   `GET .../:conferenceId/failed-release-emails`; `POST .../:conferenceId/retry-failed-release-emails`
   (routine, no step-up).
8. `docs/API_CONTRACT.md` (202→206 routes, 4 new rows, step-up-route list sentence extended),
   `docs/STEP_UP_PROGRESS.md` (new "Third addition" section), `docs/COMPLETION_ROADMAP_AND_PROMPTS.md` (C3
   checked off, C4's description trimmed since editorial decisions are now C3's).

### Test count reconciliation (1808 → 1846, +38, both measured directly — not estimated)
Baseline re-measured with `git stash -u` (not assumed from the prior doc entry): **1808 tests, 73 files**,
confirmed by actually running the suite at the pre-C3c-1 commit. After: **1846 tests, 74 files**.
- `conference-release.test.ts` (new file): **+18** — pure-function blocker coverage for every `PaperStatus`
  (2 tests); refused when not `IN_REVIEW`; refused without step-up; refused when a paper has no decision
  (named on both preview and release); `WITHDRAWAL_REQUESTED` blocks even once decided;
  `DESK_REJECTED`/`WITHDRAWN` exempt; the success path (moves papers, stamps `releasedAt`, notifies,
  e-mails, never leaks a reviewer identity/confidential text in the mail); idempotent second call; two
  concurrent releases produce exactly one effect; releases the *latest* recorded decision, not a stale one
  replaced before release; mail failure leaves the release intact and retry sends the `FAILED` row exactly
  once, never re-sending `SENT`; a failure mid-release rolls back everything (status, `releasedAt`,
  notifications, outbox — all unchanged); the immutability trigger refuses `UPDATE`/`DELETE` of a released
  decision via raw SQL; the DB trigger still refuses `ACCEPTED`/`REJECTED` with no released decision
  (ordering backstop); after release, the author's feedback shows the outcome and comments but never a
  reviewer identity or confidential text (checked in the API JSON, the e-mail body, and the notification
  message).
- `authorization-matrix.test.ts`: **+20** — the route sweep auto-discovers the 4 new routes and generates
  its standard 5 access-case table per route (4 × 5 = 20), with no change needed to the test itself.
- `conference-decision-leak-tests.test.ts`: unchanged at 8 (only its static allow-list Set gained the 4 new
  files that now legitimately reference `ConferenceDecision`/`conferenceDecision`:
  `conference-release.service.ts`, `conference-release-email.service.ts`, `conferences.routes.ts` (imports
  the release service and the e-mail-outbox functions by name), `notification-emails.ts` (its
  `conferenceDecision(...)` method name matches the case-insensitive regex), plus the new test file itself).
- `conference-guard-widening.test.ts`: unchanged at 10 — fixed, not extended (see "Interaction with the
  existing B1 test" below).
`18 + 20 = 38`, matching `1846 − 1808` exactly; nothing unaccounted for.

### Interaction with the existing B1 test (a real finding, fixed)
`conference-guard-widening.test.ts`'s amendment-d describe block reused **one** paper across three
sequential probes (unreleased, released-but-mismatched, released-and-matching), archiving the prior probe's
decision (`isCurrent: false`) before creating the next. The new immutability trigger correctly refuses to
un-current an already-*released* row — which the "released-but-mismatched" probe deliberately leaves
released — so the third probe's archive-then-create step started failing with
`A released ConferenceDecision is immutable`. This is the trigger working as designed, not a bug in C3c; the
fix was giving the "allowed: released, matching" probe its **own**, separate paper/round (a second
`reviewedConferencePaper` fixture), since once a real decision is released it is correctly never reused for
an unrelated probe again. Found by running the full suite before committing, exactly the kind of interaction
this project's "run the whole suite, not just the new file" gate exists to catch.

### Mutation checks (a)–(h), each shown failing then restored with a clean `git diff`
| # | Mutation | How shown failing | Restored |
|---|---|---|---|
| (a) | Stamp `releasedAt` **after** the transition instead of before | 10 of 18 `conference-release.test.ts` tests fail (the trigger refuses every transition, since no released decision exists yet at that point) | `git checkout --` — diff clean |
| (b) | Remove `requireRecentStepUp()` from the release route | "refused without step-up" fails: `200` instead of `403 STEP_UP_REQUIRED` | restored — diff clean |
| (c) | Drop `WITHDRAWN` from the release-gate's exempt list | Both the pure-function test and the API-level "desk-rejected and fully withdrawn… exempt" test fail (`canRelease` false, a stray blocker appears) | restored — diff clean |
| (d) | Send the e-mail **inside** the release transaction, using the plain (non-`tx`) Prisma client | "releases… e-mails the outcome" fails: the outbox row the same transaction just created is uncommitted and invisible to the sender's own connection, so it is never marked `SENT` | restored — diff clean. (The companion variant, "without the outbox claim," could not be forced into an observable double-send in this fast, single-process local test — the race window between the claim's `findMany` and its conditional `updateMany` is too narrow for `Promise.all` to reliably interleave here, the same limitation noted for (h) below. Verified instead by code reading: the claim is a conditional `updateMany({where: {id, claimedAt: null}})`, the exact at-most-once pattern `release-email.service.ts` already uses in production.) |
| (e) | Remove the explicit `DECISIONS_RELEASED` idempotency check | "is idempotent" fails on the error *code* specifically: `CONFERENCE_STATE_CONFLICT` instead of `CONFERENCE_DECISIONS_ALREADY_RELEASED` — the conference-status machine's own empty `DECISIONS_RELEASED` transition list still independently refuses the second call (still `409`, still no duplicate side effect; defence-in-depth confirmed) | restored — diff clean |
| (f) | A confidential marker leaked into the release e-mail's `letter`, and separately into the author-feedback `commentsForAuthor` | Both leak tests in `conference-release.test.ts` fail, quoting the leaked `CONFIDENTIAL-EDITOR-NOTE` text back in the assertion diff | restored — diff clean, two separate mutations, two separate restores |
| (g) | `ALTER TABLE "ConferenceDecision" DISABLE TRIGGER trg_guard_conference_decision_immutable` live on the test DB | The immutability test fails: the raw `UPDATE`/`DELETE` that must be rejected now succeeds | `ALTER TABLE ... ENABLE TRIGGER` — re-confirmed passing |
| (h) | Remove the per-paper `SELECT … FOR UPDATE` lock taken before the blocker recheck | All 18 tests still pass — this guard protects against a *genuine concurrent* decision replace/clear racing the release loop (same precedent as `passReleaseGate`), a window sequential tests cannot observe by construction. An attempt to force the exact race deterministically (pausing the release transaction mid-batch via a mocked `PaperStatusService.transition`, then firing a concurrent `clear()` at the paused paper) hung rather than reproducing the race reliably in this environment, and was abandoned rather than kept as a flaky test. The guard's necessity is therefore verified by code reading against the `passReleaseGate` precedent and by the DB trigger's independent backstop (a stale decision reference would still abort the whole transaction via the trigger's `isCurrent` check), not by a passing/failing concurrency test. | `git checkout --` — diff clean |

(a)–(f) are each a clean, deterministic failing-then-restored demonstration. (d)'s "without the claim"
variant and (h) are documented honestly as *not* reproduced as a reliable timing-based test in this
environment, with the reasoning for why the protection holds regardless (structural precedent, and — for
(h) — the trigger's own independent backstop). The real two-concurrent-release test in
`conference-release.test.ts` ("two concurrent release calls produce exactly one effect") *does* reliably
exercise true concurrency, because that race resolves at the `lockConference` row-lock level — a genuine
`FOR UPDATE` wait, not a narrow in-memory timing window — so `Promise.all` reproduces it every time.

### Gates
- `tsc --noEmit` (whole repo via each workspace): clean.
- `npm run lint` (whole repo): clean.
- `npm run format:check` (whole repo, `**/*.{ts,tsx,js,json,md}`): clean.
- `apps/api` full suite: **1846/1846 passed, 74 files** (one run flaked with 2 unrelated failures that did
  not reproduce on either of two immediate reruns — both clean at 1846/1846; not pursued further here since
  C3c-2's own gate re-runs the full suite again).
- `docs/API_CONTRACT.md` route-count/coverage test: passes (206 routes, all documented, step-up list
  updated).
- `migration-order.test.ts`: red before the commit (new migration not yet in git history — expected, the
  test's own documented failure mode), green immediately after.
- `conference-journal-numbers-unchanged.test.ts`: still passes unmodified — release never touches a journal
  number.
- `apps/web`: 259/259, unchanged (no web file touched in this chunk).

C3c chunk 1 (backend + tests) is complete and committed (`87b3110`).

---

## C3c chunk 2 — decision release screen (web + Playwright): done and verified

### What was built
1. **`conferences-admin.api.ts`** — four new calls: `releasePreview`, `releaseDecisions`,
   `failedReleaseEmails`, `retryFailedReleaseEmails`, reusing the existing `apiClient`/`BASE` pattern.
2. **`useConferencesAdmin.ts`** — `useConferenceReleasePreview`, `useConferenceFailedReleaseEmails` query
   hooks; `useRefreshConferences` invalidates both alongside the existing conference-detail invalidation, so
   recording/replacing/clearing a decision (C3b's `ConferenceDecisionPanel`, unchanged) and releasing both
   keep the release screen's own counts in sync without a manual refresh.
3. **`ReleaseTab.tsx`** (new) — the release screen: a "secret until release" / "released" banner; per-outcome
   and per-track counts; the blocking checklist (empty-state when ready, each blocker named by paper code
   and reason otherwise); the release button (disabled unless `canRelease`) behind a `ConfirmDialog`; a
   failed-release-e-mail table with a "Retry failed e-mails" action. Step-up is **not** handled in this
   component at all — exactly like every other step-up-gated admin action in this codebase (conference
   publish/archive, issue release, …), the API client's own interceptor shows the accessible modal and
   transparently retries the original request; nothing conference-specific was needed here.
4. **`ConferenceBuilderPage.tsx`** — one new tab, "Release", always present (mirrors "Program Committee"),
   rendering `<ReleaseTab conference={c} />`.
5. No author-side web change: `AuthorFeedbackSection`/`usePaperFeedback` already render whatever
   `GET /papers/:id/feedback` returns, and that route's conference branch (C3b) already gates on
   `releasedAt IS NOT NULL` — once release stamps it, the existing, unmodified component shows the outcome
   and both reviews. (Its "Decision letter (PDF)" download button is shown for a conference decision too,
   same as for a journal one, but a conference decision has no PDF rendering — amendment g, confirmed
   out of scope for C3 — a pre-existing component shared across both paper kinds, not a C3c regression: it
   already offered that button for every decision, journal or conference, before this chunk.)

### Playwright (`tests/e2e/19-conference.spec.ts`, new describe block 7, 5 tests)
Continuing serially from block 6 (C3b) in the same spec: the release screen shows the one recorded decision
as blocker-free and ready; releasing needs step-up (the shared `completeStepUpIfPrompted` helper, same as
every other sensitive-action spec) and moves the paper to `ACCEPTED`; the author's own page then shows
`ACCEPTED` with the exact decision-letter text and both anonymised reviews, with neither Program Committee
member's e-mail anywhere on the page; notifications and the public conference page reflect the release
while still never containing a reviewer e-mail or either review's confidential-comment marker text; a
second release attempt (page reload, same conference) shows the release button disabled, the "Decisions
released" banner, axe-clean. `conferenceId` is now captured at conference-creation time (previously only
`conferencePaperCode` was kept) so block 7 can navigate straight back to the conference's own page;
`PAPER_TITLE` moved from a block-6-local `const` to module scope so block 7 can reuse the same accessible
link text to reach the author's paper from `/author/papers`.

Two real issues were found and fixed while building the spec, both in the test, not the product:
1. **Strict-mode ambiguity on "Decisions released".** Playwright's default text match is
   case-insensitive, so the plain string matched both the Alert's title ("Decisions released") and the
   conference-status badge ("DECISIONS RELEASED") at once. Fixed with `{ exact: true }` (case-sensitive,
   whole-string), which the badge's different case no longer satisfies.
2. **Tab selection does not survive `page.reload()`.** `ConferenceBuilderPage`'s active tab is local
   `useState('details')`, not reflected in the URL; after the second-release-attempt test's `page.reload()`,
   the page silently fell back to the Details tab, and the Release tab's content was simply absent rather
   than showing stale data. Fixed by re-clicking the "Release" tab after the reload, matching how every
   earlier test in this file already re-selects its tab after a navigation. (This is a pre-existing,
   general property of every tab on this page, not something C3c introduced; out of scope to change here.)

### Gates
- `tsc --noEmit`, `npm run lint`, `npm run format:check` (whole repo): clean.
- `apps/api` full suite: **1846/1846, 74 files** — unchanged (no API file touched in this chunk).
- `apps/web` full suite: **259/259, 30 files** — unchanged; no new unit test was added for `ReleaseTab`
  since its behaviour is exercised end to end by Playwright (consistent with how `ConferenceDecisionPanel`,
  its C3b sibling, has no dedicated unit test either).
- Full Playwright suite on a freshly prepared database, run **twice**: **236/236 both times** (231 before
  this chunk + 5 new, in `19-conference.spec.ts`'s new describe block 7), axe-clean on every new screen
  (the release tab in its ready, confirm-dialog and released states).

C3c (both chunks) was complete and committed.

---

## C3c close-out — done and verified

No new features. Four items, each its own commit where it changed code; this report covers all four plus
the gate run.

### Item 1 — deterministic concurrency tests (no sleeps/timing luck)

Same technique as `reminders.test.ts`'s "AuditService.claim is atomic under a real, deterministic race": a
real, uncommitted transaction holds a row lock open; a bounded poll of `pg_stat_activity` (every 25ms, up
to 5s) confirms the system under test is genuinely *waiting* on that lock before the holder lets go —
never a blind sleep. New file `conference-release-concurrency.test.ts` (4 tests).

**1a — the paper lock.** Connection A holds `FOR UPDATE` on one conference paper; `release()` is started
and confirmed genuinely blocked (the poll, not a guess); A then, still holding the lock, replaces the
paper's current decision with the opposite outcome and commits. Release completes afterward with the *new*
outcome — the paper's final status matches it exactly, never a stale one. Second variant: A moves the paper
to `WITHDRAWAL_REQUESTED` instead and commits; release then refuses with that blocker and releases nothing
at all (not just that paper — the whole batch, since one transaction is all-or-nothing).

**A real deadlock, found and fixed.** The first version of the 1a "replace the decision" test reproducibly
hit Postgres error `40P01 deadlock detected`, not a test bug. Cause: `release()` locked the `Conference` row
first, then every `Paper` row; `ConferenceDecisionsService.record()`/`clear()` lock a `Paper` row directly,
then their `ConferenceDecision` insert's foreign key to `Conference` takes an implicit share lock on the
conference row — the exact reverse order. Two transactions acquiring the same two resources in opposite
orders is the textbook deadlock shape; Postgres correctly detected it and aborted one side. **Fix:**
`conference-release.service.ts` now locks every paper of the conference *before* locking the conference row
itself, matching `record()`/`clear()`'s order. Re-ran 1a: both tests pass; the broader conference-release
suite (53 tests across 5 files) still passes after the reorder. This is a genuine production bug this task's
own technique surfaced — it would have been unreachable by any single-actor test, sequential or not.

**1b — the outbox claim.** The committed test exercises the real `sendPendingConferenceDecisionEmails`
directly: connection A claims a row inside an open transaction (simulating a sender mid-send, not yet
committed); the real function is then called as "sender B," confirmed genuinely blocked on A's row lock
(the same bounded poll), and once A commits, B's conditional claim correctly matches zero rows — it never
sends. A second test runs two full, real, concurrent `sendPendingConferenceDecisionEmails()` calls over two
PENDING rows and asserts exactly one send lands per row.

**Mutations, each shown failing then restored with a clean `git diff`:**
| Mutation | Result | Restored |
|---|---|---|
| (1a) Remove the per-paper `FOR UPDATE` lock | Both 1a tests fail — one with the exact same `40P01` deadlock (`PaperStatusService.lock`'s own single-row lock still contends, differently), the other because release now accepts the stale `ACCEPTED` transition instead of refusing | clean |
| (1b) Remove the claim's `claimedAt: null` condition | Both 1b tests fail: the blocked-claim test gets `{sent:1}` instead of `{sent:0}`; the two-concurrent-sends test gets `4` total sends instead of `2` (both rows double-sent) | clean |

### Item 2 — stuck outbox rows are never invisible

A row claimed but never resolved (a crash mid-send) or `PENDING` and unclaimed for more than
`STUCK_AFTER_MS` (10 minutes, `conference-release-email.service.ts`) is now surfaced as `stuck: true` on
the same `GET .../failed-release-emails` list `FAILED` rows use (new `ConferenceDecisionEmailDTO.stuck`
field), and both kinds are swept back into a claimable state by `retryFailedConferenceDecisionEmails` —
extended to match `FAILED` rows *or* either stuck shape in one query, then reset all of them uniformly to
`{status: PENDING, claimedAt: null}` (a no-op for an already-unclaimed stuck row, the real fix for a
stuck-claimed one). **Documented at-least-once exception:** a stuck-claimed row's original sender may have
actually sent the e-mail a moment before dying; recovering and resending it is the one case the outbox's
otherwise at-most-once guarantee does not hold — an accepted, explicit trade against ever leaving a row
silently lost. A `SENT` row is never matched by either stuck condition (both require `status: PENDING`),
so a healthy retry still never double-sends.

**Scheduler sweep — added, cheaply.** `release-scheduler.ts`'s existing interval (already running
`deliverReleaseEmails` every tick for the journal outbox) now also calls a new
`recoverStuckConferenceDecisionEmails()` at the end of the same tick: clears any stale claim, then attempts
every globally `PENDING` row (picking up stuck-unclaimed ones for free, since they already qualify for the
normal claim). No new timer, no new infrastructure — `SweepResult` gained one field
(`conferenceEmails: {recovered, sent, failed}`) alongside the existing `emails` field.

**Web:** the release screen's failed-e-mail panel (now "failed or stuck") shows a Status badge (amber
"Stuck" / rose "Failed") per row and a placeholder message when a stuck row has no recorded error; the
retry button is relabelled "Retry failed/stuck e-mails." `docs/API_CONTRACT.md`'s two outbox rows updated
to match.

**Tests** (new `conference-release-outbox.test.ts`, 7 tests): a simulated crash (claimed, old `claimedAt`,
still `PENDING`) is listed `stuck: true` and resent by retry; a stale unclaimed row (old `createdAt`) is
likewise listed and resent; a recently-claimed or recently-created row is never listed; a genuinely `FAILED`
row is listed with `stuck: false`, distinctly; a `SENT` row with an old `claimedAt` timestamp is never
mistaken for stuck and is never touched by retry; the scheduler-piggybacked recovery pass clears a stale
claim and sends across two different conferences in one call; retry with nothing to do is a safe,
documented no-op.

### Item 3 — can a conference paper reach DECISION_PENDING with no corresponding-author e-mail?

**Impossible, proven, not just asserted.** Three existing, target-agnostic rules compose to make it so (none
of them new; nothing added or changed to enforce this — only the proof, since nothing exercised the chain
against a *conference* paper specifically before):
1. Submission itself refuses without exactly one designated corresponding author
   (`papers.service.ts:487-494`, `422 NO_CORRESPONDING_AUTHOR`).
2. That author's `email` is required and `.email()`-validated at creation, and stays `.email()`-validated
   (though optional to touch at all) on any later edit — it can never become blank or malformed.
3. Every author-roster mutation (add, edit, remove, re-designate) is refused once the paper leaves `DRAFT`
   (`paper-authors.service.ts:38-44`, `409 PAPER_STATUS_CONFLICT`) — so the corresponding author set at
   submission, with its validly-formatted e-mail, is permanent for the rest of the paper's life.

New file `conference-corresponding-author.test.ts` (2 tests) proves both the submission-time refusal and
the post-submission lock, specifically for a `CONFERENCE` paper. **No release-checklist blocker was added**
for "no corresponding author e-mail": given the above, it would be dead code, unreachable in practice —
the task's own instruction was to add it only if reaching that state is *possible*.

### Item 4 — release performance at scale

Measured, not guessed: `conference-release-performance.test.ts` seeds one conference with 200
`DECISION_PENDING` papers directly via Prisma (bypassing the full submission/review HTTP pipeline, which
items 1-3 already exercise — this test is about `release()` itself), each with a current, unreleased
`ConferenceDecision` and one corresponding author, then times the release transaction and the e-mail
processing separately (the e-mail call is stubbed out during the transaction's own timing, then run for
real and timed on its own against the 200 rows the transaction queued).

**Measured: release transaction ≈ 330ms, e-mail processing ≈ 220ms, for 200 papers.** Both comfortably
under the ~10s budget (by roughly 30-45×) — **no change made**: e-mail processing stays inline, after
commit, still claim-before-send, exactly as it already was. The test asserts `< 10_000ms` on each figure as
a regression guard, and logs the exact numbers.

**Caveat, stated plainly, not glossed over:** this measurement uses the test environment's in-memory e-mail
adapter, not a real provider. A real SMTP/API provider's network latency (commonly tens to low hundreds of
ms per message) could plausibly push 200-plus sequential sends past the 10s mark at a large enough
conference, even though this measurement does not. If that is ever observed against a real provider, the
fix the task names (move sending out of the request, still after commit, still claim-before-send) is
already compatible with the current design — `release()` already separates "queue the outbox rows" from
"send them" into two steps; only the second would need to stop being awaited inline. Not done here because
the measured number does not call for it, per the task's own "if... then" instruction — flagged rather than
pre-emptively built.

### Gates
- `tsc --noEmit`, `npm run lint`, `npm run format:check` (whole repo): clean.
- `apps/api` full suite: **1860/1860, 78 files** (1846 + 14 new: 4 concurrency + 7 outbox + 1 performance +
  2 corresponding-author — reconciled exactly, no routes were added so no `authorization-matrix.test.ts`
  change this time).
- `apps/web` full suite: **259/259, 30 files** — unchanged except `ReleaseTab.tsx`'s own markup, exercised
  by Playwright, not a new unit test (same convention as before).
- `docs/API_CONTRACT.md` route-count/coverage test: passes unchanged (206 routes; only two rows' prose
  changed, not the route set).
- `conference-journal-numbers-unchanged.test.ts`: still passes — nothing in this close-out touches a
  journal number.
- Full Playwright suite on a freshly prepared database: two clean runs at **236/236**. Two earlier attempts
  each showed a single, different, unrelated failure (`16-submission-stages.spec.ts`'s already-documented
  intermittent flake once; `03-portal-entry-pages.spec.ts` and `04-accessibility.spec.ts` once each, in a
  second attempt) — none in conference/release code, and each confirmed, individually, to pass cleanly on
  its own fresh database (the one apparent repeat failure traced to stale fixture rows left over from
  re-running a spec without resetting the database between manual diagnostic runs, not a real failure).
  Documented here rather than silently discarded.

### Where to resume
C3c, including this close-out, is complete and committed. **C5** (proceedings — camera-ready, publication
of the proceedings) is the next conference phase, and its own design must be written and approved before
any of it is built (AGENTS.md §3.4). Per the task's explicit instruction, C5 has not been started.
