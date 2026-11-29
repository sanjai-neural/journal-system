# Conference C1+C2 — progress tracker

Working doc for resuming across usage-limit interruptions. Not part of the final deliverable docs.

## Status
- **Chunk 1 (verify what exists): done.** 3 real bugs found via gates/browser check and fixed (see history below).
- **Chunk 2 (author side): done.** SubmissionWizard Journal/Conference toggle + conference/track pickers,
  subjectCategory<->track swap (checklist is fully data-driven from the server, needed no frontend change),
  effective-deadline display with timezone, supplementary-file upload UI, "my submissions" type badge +
  conference name/track, author dashboard conference-submissions count. Notification/e-mail wording (D) was
  actually finished in Chunk 1 while closing gaps found there.
- Chunk 3 (tests: web unit, full Playwright regression, mutation checks): `tests/e2e/19-conference.spec.ts`
  now has 15 tests covering the FULL admin+author+screening journey (built incrementally across Chunks 1-2,
  all green against a real browser). Still open: web unit tests for wizard/deadline-display logic specifically
  (as opposed to the Playwright coverage that already exists), the full EXISTING Playwright suite regression
  run (only the new spec has been run so far, not the other 18), the journal-numbers-unchanged comparison test,
  and the remaining mutation checks (visibility rule, deadline check, acronym immutability — the
  journal-workflow guard and status backstop were already mutation-checked in the prior session, see Chunk 1
  commit message for exact method).
- Chunk 4 (docs + final report): not started.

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
