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

### Where to resume
Both chunks of C3b are complete and committed (`25808f0`, `f079522` for B1; `2ec0a9a` for B2). C3b as a
whole — decision recording and secrecy, per docs/CONFERENCE_REVIEW_DESIGN.md §4/§8/§9/§10 and AGENTS.md
§3.5 — is done. The next task is **C3c** (batch release, per §11): `ConferenceDecisionEmail` + outbox with
failed-row listing and retry (amendment f), release-preview/release-decisions/retry routes, the
`IN_REVIEW`→`DECISIONS_RELEASED` conference status transition, step-up wiring on the release action,
Playwright release flow + axe, concurrency tests (two admins
recording/overriding at once; release racing a late decision recorded under the conference lock; two admins
releasing at once). Do not start C3c without a fresh, explicit instruction — stop for approval, per both
the chunk plan and the instruction for this task.
