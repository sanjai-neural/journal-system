# Conference C1+C2 — progress tracker

Working doc for resuming across usage-limit interruptions. Not part of the final deliverable docs.

## Status
- **Chunk 1 (verify what exists): done.** Found and fixed 3 real bugs via the gates/browser check (below).
- Chunk 2 (author side: wizard, badges, dashboard, notifications): not started. Dashboard count (I) and
  notification wording (D) were actually finished in Chunk 1 while fixing gaps found there — see table.
  Still open for Chunk 2: SubmissionWizard Journal/Conference toggle + pickers, supplementary-file upload UI,
  "my submissions" type badge.
- Chunk 3 (tests: web unit, full Playwright, mutation checks): the one Playwright spec
  (`tests/e2e/19-conference.spec.ts`, 10 tests) was written and is green, but only covers the admin+public
  journey, not author submission/supplementary files/deadline-passing/screening (those need Chunk 2's UI
  first). Web unit tests, the full existing Playwright regression run, and the mutation checks are not done.
- Chunk 4 (docs + final report): not started.

## Chunk 1 results
- typecheck/lint/Prettier: clean (api, web, root) after one isolated formatting commit.
- API tests: 1673/1673 pass (1670 before this chunk's 3 new test files/7 tests, +3 bug-fix related).
- Web unit tests: 250/250 pass (unchanged from before this chunk).
- `docs/API_CONTRACT.md` already listed every conference route correctly (api-contract.test.ts passed
  unchanged) — no doc fix needed there.
- Migration-on-a-copy re-verified on a second throwaway copy (`journal_backfill_check_copy2`, dropped after):
  same clean backfill, same idempotent second `deploy`.
- Browser check (Playwright against the real E2E dev servers, `tests/e2e/19-conference.spec.ts`, 10/10 green):
  admin creates a conference, sets timezone to Asia/Kolkata (deliberately not the server's own zone), hits the
  venue blocker, switches to virtual, adds a track, publishes, uploads a CFP, closes and reopens submissions;
  public `/conferences` and `/conferences/:slug` show it correctly (open-for-submission badge, track, CFP
  download), and a DRAFT conference is 404 by URL guessing.

### Bugs found by the browser check and fixed in this chunk
1. **Timezone validator rejected real zones.** `Intl.supportedValuesOf('timeZone')` returns only each zone's
   canonical name per this ICU build (e.g. `Asia/Calcutta`, not the far more commonly typed `Asia/Kolkata`),
   and omits `UTC` entirely. Fixed in `conferences.validation.ts`: the check is now whether
   `new Intl.DateTimeFormat('en-US', { timeZone: tz })` throws, which accepts every real alias. (This also
   replaces the earlier `+'UTC'` special case from Step 1, now redundant and removed.)
2. **Public conference-file download link was missing `/api/v1`.** `conferencesPublicApi.fileUrl` built a raw
   `href` from the bare path (`/public/conferences/...`), which the Vite dev server served as a static path
   instead of proxying to the API. Fixed to match the existing convention in `archive.api.ts`'s `downloadUrl`
   (explicit `/api/v1` prefix on every raw, non-apiClient href). Found and fixed the same bug in
   `conferencesAdminApi.fileDownloadUrl` by inspection (not yet exercised by any UI — no admin file-preview
   link exists — but fixed for correctness and flagged in the final report as currently-unused).
3. **Amendment D (notification/email wording) was designed but never implemented in Steps 2/3.**
   `dispatch()` in `notification-emails.ts` always used `env.JOURNAL_NAME`. Fixed: `dispatch` takes an
   optional `brandName`; `submissionReceived`, `deskRejected` and `withdrawalResolved` accept an optional
   `conferenceName` and thread it through; the three call sites (`papers.service.ts` submitPaper,
   `screening.service.ts` deskScreen, `paper-withdrawal.service.ts` resolveWithdrawal) now fetch the
   conference's name when `conferenceId` is set. New test `conference-notifications.test.ts` (4 tests) proves
   each of the three e-mails uses the conference's name and not `env.JOURNAL_NAME`, with a control test
   proving a journal paper's e-mail is unchanged. (The support-contact line still reads `support@journal.org`
   — that is `env.SUPPORT_EMAIL`, a deployment contact address unrelated to branding, not part of what
   Amendment D asked to change; noted so it isn't mistaken for a missed case.)

### Also closed in this chunk (gaps the brief asked to check for, found while verifying)
- Amendment F's "a gap must not hide an inconsistency" claim had no test. Added
  `conference-check-and-dashboard.test.ts`: submissionDeadline > notificationDate with reviewDeadline unset is
  correctly rejected (proves the CHECK is genuinely full-pairwise, not adjacent-only); the equivalent
  correctly-ordered case with the same gap is accepted.
- Amendment I's `conferenceSubmissionsCount` had no test. Same file: proves journal totalSubmissions/
  draftsCount are unaffected by a conference draft, and conferenceSubmissionsCount is unaffected by a journal
  draft.

## Amendment evidence table (A–I)
| # | Amendment | Implemented in | Tested in |
|---|---|---|---|
| A | Edition year, acronym, code, identity immutability | `prisma/schema.prisma` (editionYear, `@@unique([acronym, editionYear])`), migration `20261128180700_conference_guards` (`chk_conference_acronym_format`, `trg_guard_conference_identity`), `conference-code.service.ts` | `conference-core.test.ts` (acronym/timezone rejection, acronym+year vs slug uniqueness, identity lock once a paper exists / once published), `conference-code-concurrency.test.ts` |
| B | Defence in depth (guards + route sweep) | `conference-guard.ts` (layer 1), `paper-status.service.ts` `CONFERENCE_ALLOWED_STATUSES` (layer 2), migration's `trg_guard_conference_paper_status` (layer 3) | `conference-guards.test.ts` (route sweep + exact-code check on the 6 explicit entry points; mutation-checked by hand in the prior session, restored, diff-clean) |
| C | AGENTS.md §3.4 text | `AGENTS.md` §3.4 and §5.1 note | n/a (doc); rule-number mapping delivered in the prior session's report |
| D | Notification/e-mail wording | `notification-emails.ts`, `papers.service.ts`, `screening.service.ts`, `paper-withdrawal.service.ts` — **fixed in this chunk** (was designed, not implemented) | `conference-notifications.test.ts` (new, this chunk) |
| E | Deadline semantics (closed blocks all, checked at draft+submit, extension bounds) | `conference-submission-guard.ts`, `conference-deadline.ts`, `papers.service.ts` | `conference-submission.test.ts` |
| F | Full-pairwise deadline CHECK, IANA timezone | migration's `chk_conference_deadline_order` (15 pairs), `conferences.validation.ts` `isValidTimeZone` | `conference-core.test.ts` (adjacent-pair case); `conference-check-and-dashboard.test.ts` (new, this chunk: the actual gap case) |
| G | Delete semantics | `conferences.service.ts` `remove()` | `conference-core.test.ts` |
| H | Checksum (confirmed pre-existing), subjectCategory/track swap | `papers.service.ts`, `submission-checklist.ts`, migration's `chk_paper_subject_category_required_for_journal` | `conference-submission.test.ts` (duplicate-file block), `conference-core.test.ts` (indirectly, via submission flow) |
| I | AttendanceMode enum, dashboard count, supplementary nosniff | `prisma/schema.prisma` (`AttendanceMode`), `papers.repository.ts` (`conferenceSubmissionsCount`), `stream-file.ts` (`nosniff`, pre-existing and reused, confirmed not reinvented) | `conference-check-and-dashboard.test.ts` (new, this chunk: dashboard count); nosniff confirmed by reading `stream-file.ts`, also observable in the Playwright CFP download (browser sets `X-Content-Type-Options` from the response) |

## Next step if interrupted
Resume at Chunk 2 (author side). Re-run `npm test` in `apps/api` and `apps/web` first to confirm the state
above before trusting it, in case an interruption landed mid-command.
