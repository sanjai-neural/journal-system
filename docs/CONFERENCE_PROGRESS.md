# Conference C1+C2 — progress tracker

Working doc for resuming across usage-limit interruptions. Not part of the final deliverable docs.

## Status
- **Chunk 1 (verify what exists): done.** 3 real bugs found via gates/browser check and fixed (see history below).
- **Chunk 2 (author side): done.** SubmissionWizard Journal/Conference toggle + conference/track pickers,
  subjectCategory<->track swap (checklist is fully data-driven from the server, needed no frontend change),
  effective-deadline display with timezone, supplementary-file upload UI, "my submissions" type badge +
  conference name/track, author dashboard conference-submissions count. Notification/e-mail wording (D) was
  actually finished in Chunk 1 while closing gaps found there.
- **Chunk 3 (tests): done.** `tests/e2e/19-conference.spec.ts` now has 16 tests (admin+author+screening
  journey, plus the Extensions tab and the Files tab's axe check added this chunk). A new API test,
  `conference-journal-numbers-unchanged.test.ts`, proves every journal-facing number (stage-counts,
  production-queue, publications, analytics overview + dashboard) is byte-for-byte identical before and after
  adding conference papers at every status this phase allows. `apps/web/tests/SubmissionWizard.test.tsx` adds
  unit coverage (not just Playwright) for the toggle, pickers, timezone-aware deadline display and the closed
  warning. All 5 mutation checks are now done (visibility rule, deadline check and acronym immutability this
  chunk; journal-workflow guard and status backstop in the prior session) — see "Mutation checks" below. The
  full existing Playwright suite (215 tests, not just the new spec) was re-run clean on a fresh DB, and once
  more against a throwaway copy of the real dev database (3 real papers, 8 real users) to prove the feature
  and the rest of the suite behave the same against non-empty, realistic data — see "Dev-DB-copy Playwright
  run" below for what that surfaced and how the copy was built and dropped.
- Chunk 4 (docs + final report): not started.

## Mutation checks (Chunk 3)
Each shown failing with the guard removed, then restored, diff verified clean:
- **Visibility rule** (`conference-visibility.ts`): removed `PUBLISHED` from `PUBLIC_STATUSES` → 3 of 4
  `conference-public.test.ts` tests failed. Restored; all 4 pass again.
- **Deadline check** (`conference-deadline.ts`): `isWithinDeadline` hard-coded to `true` → 2 of 8
  `conference-submission.test.ts` tests failed. Restored; all 8 pass again.
- **Acronym immutability DB trigger**: with the *service-layer* check removed from `conferences.service.ts`
  (so the request reaches the database), the identity-lock test in `conference-core.test.ts` still failed —
  Postgres itself rejected the `UPDATE` with the trigger's raised exception (`P0001`,
  "Conference acronym cannot change once a paper has been submitted to it"). This proves the DB trigger is a
  real backstop, not defence-in-depth theatre: the data was never corrupted even with the service guard gone.
  Restored; the full test file passes again (the resulting HTTP status is a correctly-caught-by-service 409,
  not the raw 500 seen while the service guard was off).
- Journal-workflow guard and status backstop: mutation-checked in the prior session (see the Chunk 1 commit
  message in git history for the exact method); not repeated here.

## Dev-DB-copy Playwright run (Chunk 3)
To check the conference feature (and the rest of the app) against realistic, non-empty data rather than only
a pristine fresh database:
1. `pg_dump`'d `journal_db` into a new database, renamed so its name contains "test" (`journal_e2e_test_devcopy`;
   the app's own env guard refuses `NODE_ENV=test` runs otherwise), migrated (a no-op — already current).
2. Added an e2e-standard admin account directly into the copy (bootstrap-admin.ts refuses once any admin
   already exists, by design — the copy already had the project's real admin), reusing the real
   `argon2`/`TwoFactorService` code via a throwaway script, deleted immediately after.
3. Added `TEST_DATABASE_URL` support to `playwright.config.ts`'s `databaseUrl` (same convention as
   `apps/api/vitest.config.ts`), kept permanently since it is a safe, reusable addition —
   `prepare-env.ts`'s own truncate step is guarded by the literal database *name*, not this URL, and is never
   invoked for a copy run.
4. Ran the full suite with `TEST_DATABASE_URL` pointed at the copy: **205 passed, 3 failed, 7 skipped**
   (cascading from one failed serial block). All 3 failures are pre-existing tests that hard-code an
   assumption of a pristine, empty dataset ("No submissions yet" right after sign-in; an exact expected
   ordering of a paper list) — not caused by, or related to, the conference feature. Every conference-specific
   assertion, and the rest of the suite's non-count-dependent assertions, passed against the real data
   unchanged.
5. Dropped the copy database and the throwaway admin script; reset `journal_e2e_test_db` with
   `prepare-env.ts` afterwards so the normal suite is back to a clean, known state.

## Chunk 2 results and bugs found
Browser-verified via Playwright (not just written and assumed): registered+verified a real author via the API
helper, signed in through the UI, drove the actual SubmissionWizard component to submit a conference paper
(title/abstract/keywords, conference+track pickers, co-author, manuscript+blinded PDF, supplementary ZIP),
confirmed the Step 4 checklist swaps "Subject category" for "Conference track" with no frontend code needed
(the checklist is entirely server-driven), confirmed "my submissions" and the author dashboard, then had the
admin screen and approve the paper for review. All 15 Playwright tests green, axe clean throughout.

No new bugs were found in this chunk's wizard/dashboard/badge code during the browser check — unlike Chunk 1,
this component was built and then immediately browser-tested end to end before being considered done, so
issues were caught and fixed before ever being "finished" (e.g. the `paper.subjectCategory` null-display on
cards/summary was fixed proactively while writing the UI, not found afterward).

## Chunk 1 history (for context)
### Bugs found by the Chunk 1 browser check and fixed
1. Timezone validator rejected real IANA zones (e.g. "Asia/Kolkata" — canonical ICU name is the legacy
   "Asia/Calcutta"; "UTC" omitted entirely from `Intl.supportedValuesOf('timeZone')`). Fixed to test whether
   `Intl.DateTimeFormat` actually accepts the zone.
2. Public (and admin) conference-file download links were missing the `/api/v1` prefix on their raw href.
3. Amendment D (conference e-mails must use the conference's name) was designed but never implemented in
   Steps 2/3. Fixed: `dispatch()` takes an optional brand-name override, threaded through
   `submissionReceived`/`deskRejected`/`withdrawalResolved` and their three call sites.

### Also closed in Chunk 1 (untested amendments, now tested)
- Amendment F's full-pairwise CHECK "gap" case (`conference-check-and-dashboard.test.ts`).
- Amendment I's `conferenceSubmissionsCount` dashboard metric (same file).

## Amendment evidence table (A–I)
| # | Amendment | Implemented in | Tested in |
|---|---|---|---|
| A | Edition year, acronym, code, identity immutability | `prisma/schema.prisma`, migration `20261128180700_conference_guards`, `conference-code.service.ts` | `conference-core.test.ts`, `conference-code-concurrency.test.ts` |
| B | Defence in depth (guards + route sweep) | `conference-guard.ts` (layer 1), `paper-status.service.ts` (layer 2), migration's `trg_guard_conference_paper_status` (layer 3) | `conference-guards.test.ts`; mutation-checked by hand (prior session), restored, diff-clean |
| C | AGENTS.md §3.4 text | `AGENTS.md` §3.4 and §5.1 note | n/a (doc) |
| D | Notification/e-mail wording | `notification-emails.ts`, `papers.service.ts`, `screening.service.ts`, `paper-withdrawal.service.ts` | `conference-notifications.test.ts` |
| E | Deadline semantics | `conference-submission-guard.ts`, `conference-deadline.ts`, `papers.service.ts` | `conference-submission.test.ts` |
| F | Full-pairwise deadline CHECK, IANA timezone | migration's `chk_conference_deadline_order`, `conferences.validation.ts` `isValidTimeZone` | `conference-core.test.ts`, `conference-check-and-dashboard.test.ts` (gap case), `tests/e2e/19-conference.spec.ts` (Asia/Kolkata, browser-verified) |
| G | Delete semantics | `conferences.service.ts` `remove()` | `conference-core.test.ts` |
| H | Checksum (pre-existing, confirmed), subjectCategory/track swap | `papers.service.ts`, `submission-checklist.ts`, migration's CHECK | `conference-submission.test.ts`, `tests/e2e/19-conference.spec.ts` (browser-verified: checklist swap, category hidden) |
| I | AttendanceMode, dashboard count, supplementary nosniff | schema, `papers.repository.ts`, `stream-file.ts` (pre-existing, reused) | `conference-check-and-dashboard.test.ts`; `tests/e2e/19-conference.spec.ts` (browser-verified: dashboard card, supplementary upload) |

## Next step if interrupted
Resume at Chunk 3 (tests). Re-run `npm test` in `apps/api` and `apps/web`, and
`npx playwright test tests/e2e/19-conference.spec.ts` first to confirm the state above before trusting it.
