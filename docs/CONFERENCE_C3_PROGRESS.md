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

### Where to resume
C3a (including this close-out) is complete and committed. The next task is C3b (reviews & decision secrecy,
per §11): guard widening to add `ACCEPTED`/`REJECTED` with the trigger's released-decision condition
(amendment d), the `ConferenceDecision` table and record-decision route, every leak test in §4/§10 plus the
two extra ones (amendment e), and the dormant `getFeedback` gate extension. Do not start C3b without a fresh,
explicit instruction — the chunk plan and the Antigravity protocol both require stopping for approval
between chunks.
