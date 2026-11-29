# Recent-2FA step-up — progress checkpoint (paused mid-task, not yet complete)

Paused here at the user's request ("save it for later"). This is a checkpoint commit of real, working code —
typecheck is clean on both apps — but the task is **not finished**: most of the test suite has not been run
to completion, no tests exist yet for the feature itself, and several required pieces listed in the original
brief are not started. Do not treat anything below as done until it is re-verified.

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
- `tests/helpers/two-factor.ts`: new `stepUpAdmin(admin, secret?)` — enrols a real TOTP secret if none given,
  then genuinely verifies a fresh code through the real `/auth/admin/step-up` endpoint. The brief's "add a
  test helper, do not disable the guard" piece.
- Confirmed via `npx vitest run tests/api-contract.test.ts` and `tests/authorization-matrix.test.ts`: both
  pass after the route-policy fix (789 authorization-matrix tests passed, including the new route probed
  automatically for 401-anonymous/403-wrong-role).

## Not done yet — exactly where to resume
1. **The full API test suite still fails** (`npm test` in `apps/api`): last full run before this checkpoint
   showed 128 failing across ~23 files, all because existing tests call one of the 12 now-protected routes
   without stepping up first. `stepUpAdmin()` exists but has only been **used in zero files so far** — the
   actual fix (adding one `await stepUpAdmin(ctx.admin)` call, usually right after that file's admin is
   created in `beforeAll`) has not been applied to any of them yet. The failing-file list (from the run
   right before this pause):
   `admin-two-factor.test.ts, admin-users.test.ts, archive-admin.test.ts, archive-public.test.ts,
   authorization-matrix.test.ts (now fixed, re-verify), blinded-scrub-fail-closed.test.ts,
   conference-check-and-dashboard.test.ts, conference-code-concurrency.test.ts, conference-core.test.ts,
   conference-guards.test.ts, conference-journal-numbers-unchanged.test.ts, conference-notifications.test.ts,
   conference-public.test.ts, conference-submission.test.ts, direct-publication-analytics.test.ts,
   direct-publication-public.test.ts, direct-publication.test.ts, evaluator-deactivation.test.ts,
   file-sanitizer-pool.test.ts, publications.test.ts, release-scheduler.test.ts,
   review-quality-rating.test.ts`. `api-contract.test.ts` is already fixed (re-verify after the others).
   For each file: find where its admin actor is created (`await createUser({ role: UserRole.ADMIN })`,
   sometimes inline in an object literal — see the earlier grep output in this session's own transcript for
   the exact line per file) and add `await stepUpAdmin(<thatAdmin>)` right after. Watch for files with
   **more than one** admin actor (e.g. `admin-two-factor.test.ts` has `admin` and `colleague`;
   `release-scheduler.test.ts` has `admin` and `secondAdmin`) — step up whichever one(s) actually call a
   protected route. Re-run `npm test` after each batch of files to confirm the count of failures is
   shrinking, not just that your own edits typecheck.
2. **Web**: typecheck/lint are clean but `npm test` (apps/web) has not been run since these changes, and no
   test exists yet for the retry-on-STEP_UP_REQUIRED flow, or for `StepUpModal` itself.
3. **Not started at all:**
   - Migration to `journal_e2e_test_db` (run `prepare-env.ts`, or apply directly).
   - `npm run bootstrap` root script (`npm ci && build shared-types && prisma generate`) + README.
   - The migration-folder-sort-order test.
   - Every test the brief asks for on the feature itself: every sensitive route refuses without step-up and
     works with it; expiry via the injectable clock; wrong/replayed/locked-out codes; no leak across
     sessions or after re-login; survives rotation; cleared on sign-out; non-2FA admin denied; non-admin
     cannot call it; no secrets in logs.
   - Mutation checks (remove the middleware from one route; disable expiry) — not attempted.
   - Web unit test for the retry; Playwright for the prompt-and-retry flow; axe on the modal.
   - Full gates (typecheck/lint/Prettier/API/web/contract/Playwright-on-fresh-DB) have **not** all been run
     together since this checkpoint — only typecheck (both apps) and two individual API test files.
4. **Final report** (counts, decisions, risks, try-it commands) — not written. Nothing has been committed
   until this checkpoint commit, and nothing has been pushed.
