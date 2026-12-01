# Recent-2FA step-up — progress checkpoint (Chunks 1–3 done, final report next)

All three chunks are complete and verified. `apps/api`: 66 files, 1709 tests. `apps/web`: 30 files, 259
tests. Full Playwright suite on a fresh database: 221 tests, all passing (one unrelated pre-existing flake
in `16-submission-stages.spec.ts`, a file this task never touched, seen once then gone on re-run — not a
regression from this work; left alone as out of scope). Only the final report (not yet written as a
separate artifact — see the chunk instructions' required contents, satisfied inline below and in the
session's reply) remains.

## Done so far
- `docs/STEP_UP_DESIGN.md`: Step 0 findings (every admin route, which are sensitive, how TOTP/replay/lockout/
  sessions/refresh rotation/web 403-handling work today) and the full design. No AGENTS.md rule needed to
  change.
- Schema + migration `20261129150500_admin_step_up`: `UserSession.stepUpVerifiedAt`. Applied to `journal_db`
  and `journal_test_db` (not yet to `journal_e2e_test_db`).
- `TwoFactorService.verifyStepUp()` (reuses `rowFor`/`assertNotLocked`/`consumeTotp` verbatim — same replay
  guard, same lockout). `registerFailure`/`consumeTotp` gained an optional `failureActions` override so
  step-up failures audit as `ADMIN_STEP_UP_FAILED`/`ADMIN_STEP_UP_LOCKED`, distinct from login's
  `ADMIN_2FA_FAILED`/`ADMIN_2FA_LOCKED`, without changing any existing caller's behaviour.
- `requireRecentStepUp(maxAgeSeconds = 300, now = () => new Date())` middleware (injectable clock).
- `POST /auth/admin/step-up` (route + validation + controller), reusing `adminTwoFactorRateLimiter`.
- Applied `requireRecentStepUp()` to all 12 routes from the design's sensitive-route table (direct-publish;
  publish / publish-online-first / unpublish; archive settings PUT; issue release/schedule; conference
  publish/archive/delete; user deactivate; admin 2FA reset) — confirmed by `grep -rn "requireRecentStepUp()"`
  returning exactly 12 call sites.
- `session.service.ts` Step F (refresh rotation): copies `stepUpVerifiedAt` from predecessor to successor.
  The one other session-creating path (recovery refresh) reuses the existing successor row, so needed no
  change.
- Web: `api-client.ts` gained `setStepUpHandler` + a 403/`STEP_UP_REQUIRED` branch parallel to the existing
  401/refresh branch (peeks the body via `.clone()` so the original response is intact if not retrying).
  `AuthContext.tsx` registers the handler the same way it registers `performTokenRefresh`, renders
  `StepUpModal` (new, reuses the existing `Modal` + `TextInput` + `Button`; `TextInput`'s own `error` prop
  already renders `role="alert"`, so no extra live-region markup was needed). `AuthService.adminStepUp()`.
- `docs/API_CONTRACT.md`: new route documented, route count 191 → 192.
- `tests/helpers/route-policy.ts`: `POST /auth/admin/step-up` added to `AUTH_POLICY` as `ADMIN` (it is a
  hardcoded map per route, not dynamic introspection — missing entries silently default to PUBLIC, which is
  exactly what broke the contract test and would have broken the authorization matrix too).
- `tests/helpers/two-factor.ts`: `stepUpAdmin(admin, secret?)` — enrols a real TOTP secret if none given,
  then genuinely verifies a fresh code through the real `/auth/admin/step-up` endpoint. Plus
  `stepUpWithToken(token, secret)` — same real route, for a test that already holds a raw bearer token from
  its own sign-in flow (not a `TestUser.auth`). Both share one internal `stepUpWithAuthHeader` helper. The
  brief's "add a test helper, do not disable the guard" piece.
- Confirmed via `npx vitest run tests/api-contract.test.ts` and `tests/authorization-matrix.test.ts`: both
  pass after the route-policy fix (789 authorization-matrix tests passed, including the new route probed
  automatically for 401-anonymous/403-wrong-role).

## Chunk 1 — done
Applied `stepUpAdmin()`/`stepUpWithToken()` to every file the step-up middleware broke. `npm test` in
`apps/api` now passes in full: **64 files, 1692 tests, 0 failed, 0 skipped** (same total as the pre-feature
baseline — nothing was newly skipped to get there).

Files touched, one line per fix:
- `admin-two-factor.test.ts`: the "reset by another administrator" tests sign in fresh per-test (raw token,
  not `TestUser.auth`) and re-use the same TOTP time step as that sign-in — added `stepUpWithToken(token,
  secret)` after a `freshStep(colleague)` replay-guard reset, at all 3 call sites.
- `admin-users.test.ts`: `stepUpAdmin(admin)` **inside the `describe('deactivating', ...)` block's own
  `beforeAll`**, not the file's top-level one — the `listing` describe asserts `admin`'s own 2FA status is
  still `AWAITING_ENROLMENT`, so stepping up (which enrols a secret) earlier would have broken that
  assertion. Also stepped up the two throwaway admins in the "last active administrator" race test.
- `archive-admin.test.ts`, `archive-public.test.ts` (both `beforeAll`s — the second one also calls a
  protected route), `blinded-scrub-fail-closed.test.ts`, `conference-core.test.ts`,
  `direct-publication-analytics.test.ts`, `direct-publication-public.test.ts`, `evaluator-deactivation.test.ts`,
  `publications.test.ts`, `release-scheduler.test.ts`, `review-quality-rating.test.ts`: one
  `stepUpAdmin(ctx.admin)` (or equivalent) added right after that file's single admin actor is created.
- `direct-publication.test.ts`: top-level `ctx.admin` stepped up once; the local `admin()` factory (used by
  the editor-conflict-of-interest tests) now steps up each throwaway editor it creates; the concurrent
  "two editors publish one paper" race's `other` admin stepped up before the `Promise.all`.
- `helpers/conference-factory.ts`: `publishConference()` now calls `stepUpAdmin(admin)` itself before
  posting — fixes all 8 conference test files that go through this one shared helper
  (`conference-check-and-dashboard`, `conference-code-concurrency`, `conference-journal-numbers-unchanged`,
  `conference-public`, `conference-notifications`, `conference-guards`, `conference-submission`, plus
  `conference-core` for its direct, non-helper publish/delete calls — fixed separately there, see above).
- `file-sanitizer-pool.test.ts`, `authorization-matrix.test.ts`, `api-contract.test.ts`: were already fixed
  in the checkpoint commit before this chunk; re-verified, still pass.

Design note worth keeping in mind for Chunk 2: `requireRecentStepUp()` runs as the **first** middleware on
every protected route, before CSRF validation, body validation, and any controller-level business check
(self-action refusal, role conflict, etc.). Any existing test that expects a specific 400/403/409 business
error from a protected route must step up first, or it gets `403 STEP_UP_REQUIRED` instead — this was the
root cause of nearly every Chunk 1 failure, not a logic bug in the feature itself.

## Chunk 2 — done
- `tests/admin-step-up.test.ts` (new, 15 tests): a unit-level test of `requireRecentStepUp` itself with an
  injected clock (boundary at exactly `maxAgeSeconds`, one second past, missing session, missing `req.user`);
  every one of the 12 sensitive routes refuses without step-up and is admitted past the gate with it;
  `POST /auth/admin/step-up`'s own failure modes (wrong code, replayed code, lockout after
  `MAX_FAILED_CODES`, an admin with no 2FA enrolled, a non-admin, nobody at all, and a check that neither the
  submitted code nor the TOTP secret ever appears in an audit-log row or on the console); and the scope and
  lifetime of a step-up (does not leak to a concurrent session or a fresh login, survives a refresh-token
  rotation within the same family, and a signed-out session cannot be reused at all — a fresh sign-in after
  that starts unstepped).
- `tests/migration-order.test.ts` (new, 2 tests): the migration-folder-sort-order guard. Compares, for every
  migration folder, the commit that first added it (`git log --diff-filter=A`) against its name, and fails if
  a folder added later in git history sorts earlier by name than one added before it — the exact failure
  mode that breaks `prisma migrate deploy` on a fresh database. A second test proves the comparison logic
  itself catches a deliberately backdated synthetic case (and accepts a correctly-ordered one), since the
  real-repository test alone can't be mutation-checked without touching committed history.
- Mutation checks, both shown failing 3/3 then restored (git diff clean afterwards):
  1. Removed `requireRecentStepUp()` from the direct-publish route in `admin.routes.ts` → "refuses every one
     of them without a recent step-up" failed every time (got `400 VALIDATION_ERROR` instead of
     `403 STEP_UP_REQUIRED`). Restored, 15/15 pass again.
  2. Changed the middleware's freshness check to `verifiedAt !== null` (expiry disabled) → the boundary unit
     test failed every time (a session stepped up far in the past was still admitted). Restored, 15/15 pass
     again.
- `apps/api/package.json`: added `"generate": "prisma generate"`.
- Root `package.json`: added `"bootstrap": "npm ci && npm run build --workspace=@journal/shared-types && npm
  run generate --workspace=@journal/api"`. Ran it once end-to-end to confirm it actually works (579 packages,
  shared-types built, Prisma client generated).
- `README.md`: documented `npm run bootstrap` in both the getting-started walkthrough and the commands table.
- Applied migration `20261129150500_admin_step_up` to `journal_e2e_test_db` (`UserSession.stepUpVerifiedAt`
  confirmed present via `psql \d`).
- Full `apps/api` suite re-run after all of the above: **66 files, 1709 tests, 0 failed, 0 skipped**
  (1692 + the 17 new tests). `tsc --noEmit` and `npm run lint` both clean; Prettier applied to the new files.

Rate-limiter note for whoever edits `admin-step-up.test.ts` later: `POST /auth/admin/step-up` shares
`adminTwoFactorRateLimiter` (10 failed attempts per IP per 15 minutes, in-memory, resets only when vitest
starts a fresh module graph for the file) with every other TOTP endpoint. This file's failure-mode tests
(wrong code, replay, 5-attempt lockout + 1 more while locked, not-enrolled) total exactly **9** failed
`/auth/admin/step-up` calls — under the budget, but with only 1 to spare. A new failing-attempt test added to
this file should either reuse an existing fresh admin+wrong-code combination or move to a new file.

## Chunk 3 — done
- `apps/web/tests/api-client.test.ts` (new, 6 tests): the 403/`STEP_UP_REQUIRED` retry path in
  `authenticatedFetch` — prompts once and retries on success; surfaces the original 403 unchanged if the
  admin cancels; retries at most once (a second 403 after the retry is not prompted again); never prompts
  for an unrelated 403 (an ordinary role refusal) or for the step-up endpoint's own 403 (no self-recursion);
  does nothing when no handler is registered.
- `StepUpModal.tsx`: a real, small bug this new coverage exposed — `autoFocus` on the code input never
  actually took effect, because `Modal`'s own focus-management effect runs after mount and always focuses
  the first element matching `[data-autofocus]` or, failing that, the first focusable element in DOM order,
  which here was the dialog's "Close" button. Fixed by using `data-autofocus` (the convention this codebase
  already uses elsewhere, e.g. `DirectPublishDialog.tsx`), which `Modal` actually looks for.
- `tests/e2e/20-step-up.spec.ts` (new, 5 tests, axe-clean): the full prompt-and-retry flow through a real
  sensitive action (deactivating a user) in a real browser — the modal appears, labelled and focused
  correctly, with no axe violations; a wrong code is announced (`role="alert"`) and leaves the prompt open;
  cancelling leaves the action refused with nothing retried; a correct code verifies once and the original
  action is transparently retried and completes; a second sensitive action in the same session is admitted
  without prompting again.
- `tests/e2e/helpers/ui.ts`: `completeStepUpIfPrompted(page)` — fills and submits the modal if present
  (fast no-op otherwise, short-circuited per-page after the first success so it costs nothing on later
  calls in the same session). `tests/e2e/helpers/api.ts`: `stepUpAdmin(api, actor)` — the same, for a test
  that calls a sensitive route directly through an `APIRequestContext` rather than the browser.
- Applied one or the other at every existing Playwright spec that exercises a now-protected route:
  `01-peer-review-lifecycle`, `08-admin-security` (a raw API call), `09-admin-users`, `12-evaluator-deactivation`,
  `17-archive-settings` (four UI actions plus one raw API call), `18-direct-publication`, `19-conference`.
  In three places (`01-peer-review-lifecycle`'s bad-PDF attempt, `17-archive-settings`'s bad-ISSN attempt)
  the very first click triggers the gate before the business-rule check the test was written to exercise —
  the same root cause as every Chunk 1 fix, just in the browser instead of supertest.
- Full Playwright suite re-run twice on a fresh database: **221 tests**, all passing both times. One
  unrelated test (`16-submission-stages.spec.ts`, not a file this task touches, no connection to any
  protected route) failed once on an intermediate run and passed clean on both the first and the final
  run — a pre-existing flake, not a regression, left alone as out of scope.
- `docs/COMPLETION_ROADMAP_AND_PROMPTS.md`: the step-up open item marked done, with a new evidence section
  matching the format used for the other recent features.
- `docs/API_CONTRACT.md`: unchanged this chunk (no route changed) — the 192-route count from the earlier
  checkpoint still holds; `api-contract.test.ts` re-confirmed passing as part of the full `apps/api` suite.

## Final report
See the session's reply for the 12 sensitive routes by name, exact test counts, mutation evidence,
decisions made where the brief was silent, risks, and the commands to try the feature. Nothing has been
pushed, per the standing instruction.

## Read-only audit (2026-11-29): admin mutating routes NOT covered by requireRecentStepUp

No code changed for this section — a listing only, for the owner to decide which (if any) to add. Found by
grepping every `*.routes.ts` mounted under `adminRouter` for a POST/PUT/PATCH/DELETE registration, then
diffing against the 12 routes `requireRecentStepUp()` already covers.

**Irreversible or destructive**
- `DELETE /admin/archive/volumes/:volumeId` — deletes a volume
- `DELETE /admin/archive/issues/:issueId` — deletes an issue
- `DELETE /admin/conferences/:conferenceId/tracks/:trackId` — deletes a conference track
- `DELETE /admin/conferences/:conferenceId/files/:fileId` — deletes a conference file (e.g. the CFP)
- `DELETE /admin/archive/issues/:issueId/articles/:publicationId` — removes an article from an issue
- `POST /admin/archive/volumes/:volumeId/close` — closes a volume (no further issues)
- `POST /admin/archive/issues/:issueId/close` — closes an issue

**Security/access-relevant**
- `POST /admin/2fa/recovery-codes` — regenerates the caller's own recovery codes, invalidating the old ones — **gated 2026-11-30**
- `POST /admin/users/:userId/reactivate` — re-enables a disabled account's access — **gated 2026-11-30**
- `POST /admin/evaluators/invite` — invites a new evaluator — **gated 2026-11-30**
- `DELETE /admin/evaluators/invitations/:id` — revokes a pending evaluator invitation
- `POST /admin/evaluator-applications/:applicationId/approve` — approves a public application, sends an invitation — **gated 2026-11-30**
- `POST /admin/evaluator-applications/:applicationId/reject` — rejects a public application
- Admin account creation: **no HTTP route exists** — bootstrap CLI only (Rule 3) — nothing to gate

**Significant editorial/workflow (semi-irreversible: prior state kept in history, current state changes)**
- `POST /admin/papers/:paperId/decisions/override` — overrides a prior editorial decision (Rule 11) — **gated 2026-11-30**
- `POST /admin/papers/:paperId/decisions` — renders the editorial decision (ACCEPT/REJECT/REVISION)
- `POST /admin/papers/:paperId/withdrawal` — resolves an author's withdrawal request
- `POST /admin/papers/:paperId/desk-screening` — desk-rejects or sends to review
- `POST /admin/conferences/:conferenceId/reopen-submissions` — reopens a closed conference
- `POST /admin/conferences/:conferenceId/close-submissions` — closes conference submissions
- `POST /admin/conferences/:conferenceId/deadline-extensions` — grants a submission-deadline extension
- `POST /admin/conferences/:conferenceId/deadline-extensions/:extensionId/revoke` — revokes an extension
- `PATCH /admin/conferences/:conferenceId` — edits conference details after publication

**Read, flagged for data sensitivity, not a mutation**
- `GET /admin/audit-logs/export` — streams the full audit trail as a file — **gated 2026-11-30**, despite being a GET

Two more were gated 2026-11-30 from the "irreversible or destructive" group above: `POST .../archive/issues/:id/close`
and `POST .../archive/volumes/:id/close`. Every other item on this page (including the rest of "irreversible
or destructive") is deliberately left uncovered — routine editorial actions, not revisited this round.

**Lower-risk / routine** (listed for completeness, not recommended): evaluator-slot assignment, replacement,
cancellation and reminders; review-quality rating; editor-only review round; start-screening; volume/issue/
track/extension *creation* and non-destructive edits; `PUT .../camera-ready` (upload only, not publish);
`POST .../assign-issue`; `POST /admin/maintenance/run-reminders`.

## Second audit round — eight routes gated (2026-11-30)

Per the owner's selection from the audit above, `requireRecentStepUp()` was added to exactly eight routes:
`POST /admin/2fa/recovery-codes`, `POST /admin/users/:userId/reactivate`, `POST /admin/evaluators/invite`,
`POST /admin/evaluator-applications/:applicationId/approve`, `POST /admin/papers/:paperId/decisions/override`,
`POST /admin/archive/issues/:issueId/close`, `POST /admin/archive/volumes/:volumeId/close`,
`GET /admin/audit-logs/export`. (The issue-close route was pulled out of its shared `open`/`unschedule`/`close`
registration loop in `archive.routes.ts` so only `close` gained the middleware.)

**Tests**: `tests/admin-step-up.test.ts` gained a second table, `NEWLY_PROTECTED_ROUTES` (8 routes), with its
own "is exactly those eight" / "refuses without step-up" / "admits with it" tests — kept separate from the
original `SENSITIVE_ROUTES` (12) so that table's own "is exactly the 12 routes" assertion still documents the
original set precisely. Four existing API test files needed the same Chunk-1-style fix (step up the admin
actor first): `admin-two-factor.test.ts` (the recovery-codes regeneration test needed the session stepped up
*and* `freshStep` before the body-level code check, since that endpoint has its own fresh-code requirement
independent of the session gate), `audit-export.test.ts` (three separate `beforeAll`s, each creating its own
admin), `editorial-workflow.test.ts`, `evaluator-applications.test.ts`.

**Playwright**: five existing specs exercise one of the eight routes through the browser or a raw API call
and needed the same `completeStepUpIfPrompted`/`stepUpAdmin` treatment as Chunk 3: `01-peer-review-lifecycle.spec.ts`
("Invite evaluator"), `05-evaluator-onboarding.spec.ts` ("Approve and send invitation"),
`08-admin-security.spec.ts` ("Generate new recovery codes" — see below), `09-admin-users.spec.ts`
("Reactivate"), `10-audit-export.spec.ts` ("Export CSV", restructured to start `waitForEvent('download')`
*before* the click so the download can still fire after the step-up round trip resolves the retry).
`tests/e2e/helpers/api.ts`'s shared `provisionEvaluator` helper — used by **13** spec files to create a test
evaluator via a raw API call to `/admin/evaluators/invite` — needed one `stepUpAdmin(api, admin)` call added
inside it, fixing all 13 at once (the same pattern as `publishConference` in Chunk 1).

`completeStepUpIfPrompted` gained an optional second parameter, a code source function (default `adminCodes`,
the bootstrap administrator's), because `08-admin-security.spec.ts` enrols a *different*, freshly-created
administrator per test and has its own `nextCode` source for that admin — passing the wrong code source would
have stepped up the wrong identity. That same test also needed a second finding: this environment's
`TOTP_STEP_SECONDS=1` means the step-up round trip (open modal, fill, verify, wait for the retry) can
outlast one TOTP step, staling the code already typed into the form's own "current authenticator code"
field before the click — the retried request replays that exact body. The test now waits up to 5s for the
real success state and, only if it never appears, re-fills a fresh code and submits once more (the session
is stepped up by then, so no modal reappears). A real 30-second step would rarely cross this; it is a
property of the fast test environment, not a production concern.

**Mutation check**: removed `requireRecentStepUp()` from `POST /admin/evaluators/invite`, ran the "refuses
without step-up" test 3 times (failed every time, got `400 VALIDATION_ERROR` instead of `403
STEP_UP_REQUIRED`), restored, confirmed `git diff` clean and the test passing again.

**Gates, all green**: `tsc --noEmit` and `npm run lint` (apps/api), Prettier (all touched files),
`npm test` in `apps/api` — **66 files, 1712 tests** (1709 + 3 new), `npm test` in `apps/web` — 30 files, 259
tests (unchanged, no web code touched), full Playwright suite on a freshly prepared database — **221 tests**,
0 failures, run twice clean.

## Third addition — conference batch decision release (2026-12-01, C3c)

Not a step-up audit round of its own: `requireRecentStepUp()` was added to exactly one new route,
`POST /admin/conferences/:conferenceId/release-decisions` (docs/CONFERENCE_REVIEW_DESIGN.md §5), the
irreversible batch action that moves every conference paper's recorded decision to `ACCEPTED`/`REJECTED`
together. Its sibling routes (`GET .../release-preview`, `GET .../failed-release-emails`,
`POST .../retry-failed-release-emails`) are read-only or routine (a retry re-sends exactly the already-FAILED
rows and is idempotent) and stay ungated, same reasoning as every other preview/retry route on the existing
lists above. Covered by `conference-release.test.ts`'s own "refused without step-up" test, not a new entry
in `admin-step-up.test.ts`'s two named tables (those document the two historical audit rounds specifically,
not every step-up route the application has gained since).
