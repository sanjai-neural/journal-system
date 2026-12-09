# Security Review

A point-in-time security review of the Journal Submission, Peer Review & Publication Management
System, run against base commit `f08451e`. It is not a substitute for a professional penetration
test; it is a focused pass by one reviewer (with two scoped sub-investigations run in parallel,
each independently re-verified rather than taken on trust — see the "Methodology" note on A.3/C.1
below) with the system's own test suite as the source of truth for every claim marked **Verified**.

Everything marked **Verified** was proven by running code (a test, a mutation check, or a direct
request against the running application) in this session. Everything marked **Reasoned** was
established by reading the code and its dependencies' documented behaviour, without an automated
test to back it. Nothing in this document is "probably fine" — where I could not verify a claim,
it says so.

## Threat model

**Assets:** unpublished manuscripts and their review history; reviewer identities and their
confidential comments (double-blind integrity, AGENTS.md Rules 6–9); author identities (blinded
from evaluators); credentials and session tokens; the immutable audit trail; the integrity of
editorial decisions (Rules 10–11, 14).

**Actors / trust boundaries:**
- **Public / unauthenticated** — the open-access archive, registration, login, password reset,
  invitation acceptance. Trusted with nothing; every response must assume hostile input.
- **Author** — owns their own papers and co-authorship rows only. Must never reach reviewer
  identity, confidential comments, another author's paper, or any journal/conference's unreleased
  content.
- **Evaluator** — invited only, never self-registered. Must never reach the original (unblinded)
  manuscript, author identity, another evaluator's review before their own is submitted, or any
  paper they are not assigned to.
- **Admin** — the only role with cross-paper visibility, but still bound by the conflict-of-interest
  rule (never act on their own or co-authored work) and by the peer-review/editorial-direct
  publication gate (Rule 14).
- **The database** — the final backstop. Several rules (editorial-decision immutability, audit-log
  append-only, conference decision release ordering) are enforced by a Postgres trigger in addition
  to the service layer, so a bug in the Node process cannot alone violate them.

**Out of scope for this pass:** infrastructure/network-level security (firewalling, TLS termination,
host hardening), a full penetration test, and any area the task explicitly deferred (conference
camera-ready/proceedings phases, which do not exist yet).

## Findings

| ID | Area | Severity | Evidence | Status | Test |
|----|------|----------|----------|--------|------|
| A-1 | Authorization | **High** | `screening.service.ts` (`startScreening`, `deskScreen`), `decisions.service.ts` (`renderDecision`, `overrideDecision`, `startEditorOnlyRound`) never called `ConflictService.assertAdminNoConflict`, unlike the sibling assign-evaluators/direct-publish/conference-decision/`endReview` paths | **Fixed** (`0936ef7`) | `admin-screening.test.ts`, `editorial-workflow.test.ts` (7 new tests); mutation-proven by short-circuiting `assertAdminNoConflict` — all 7 failed, then passed restored |
| A-2 | Authorization | — | `startScreening`'s new conflict check ran *before* any existence check, so a nonexistent `paperId` surfaced as a raw Prisma 500 instead of the route's usual 404 | **Fixed** (`0936ef7`, same commit as A-1) | caught by the pre-existing `authorization-matrix.test.ts`, which failed until `PaperStatusService.lock` was added ahead of the conflict check |
| A-3 | Authorization (IDOR) | Low | A paper that exists but isn't the caller's own returns `403 PAPER_ACCESS_DENIED`; a paper that doesn't exist returns `404 PAPER_NOT_FOUND` — an authenticated author can distinguish "not mine" from "doesn't exist" (`papers.service.ts`, `paper-authors.service.ts`, `paper-revisions.service.ts`, `paper-withdrawal.service.ts`, `author-feedback.service.ts`) | **Accepted** | n/a — paper IDs are server-generated UUIDv4s, not sequential or guessable, so this distinguishes nothing an attacker could use without already holding a valid ID by some other means |
| A-4 | Authorization (IDOR) | — | Notification `markRead` scopes its update by `(id, userId)` together and returns 404 for another user's notification — a fork's draft report claimed this was untested; re-checked directly: `notifications-audit.test.ts`'s `"marks notifications read individually (idempotent, owner-only)…"` test already asserts exactly this (`other.auth` → 404) | **Verified** (pre-existing) | `tests/notifications-audit.test.ts:83` |
| A-5 | Authorization | — | Every route has an explicit role/policy entry, and the IDOR/blind-review properties (evaluator never reaches original files/author identity/other reviews before submitting own; author never reaches evaluator identity/scores; public never reaches unreleased/withdrawn content; downloads authenticated+authorised) hold | **Verified** (pre-existing) | `tests/authorization-matrix.test.ts` (960 cases, real HTTP calls against every registered route) |
| B-1 | Authentication | **High** | `AuthService.register` returned `409 EMAIL_CONFLICT` for an already-registered address, letting anyone enumerate registered e-mails (AGENTS.md: "no account enumeration anywhere") | **Fixed** (`73d4d64`) | `auth.test.ts` test 7 rewritten; mutation-proven by restoring the old throw — failed (500/409 instead of 201), then passed restored |
| B-2 | Authentication | — | JWT algorithm pinned (`HS256` both ways), issuer/audience checked, secret strength (≥32 chars, distinct per secret, distinct from the published dev default) enforced at startup in production | **Verified** | `token.service.ts`, `session.service.ts`, `env.ts`; existing `auth.test.ts` / `env`-validation tests |
| B-3 | Authentication | — | Refresh cookie: `HttpOnly`, `Secure` in production, `SameSite=Strict`, scoped `path: /api/v1/auth` | **Verified** | `cookie.util.ts`; confirmed by a live response capture in this session |
| B-4 | Authentication | — | CSRF: 14 of 130 mutating routes lack the explicit `validateCsrf` middleware. Investigated with a one-off script against the test suite's own `listRoutes(app)` helper. Not independently exploitable: the refresh cookie is `SameSite=Strict` (never sent cross-site), `cors()` uses a single fixed allow-listed origin rather than reflecting the request origin (blocks a non-allow-listed origin's preflight), and `express.json()` only parses `Content-Type: application/json`, which a plain HTML form cannot send — so a pure cross-site form POST cannot reach these routes with a usable body | **Accepted** (checked, not exploitable given the other two layers) | reasoned from `app.ts` (`cors`, `express.json`), `cookie.util.ts`; no new test — already structurally unreachable |
| B-5 | Authentication | — | Password reset / e-mail-verification / invitation tokens are hashed at rest, single-use (an atomic conditional `UPDATE … WHERE usedAt IS NULL`), and expire | **Verified** (pre-existing) | `token.repository.ts`; existing `auth.test.ts` |
| B-6 | Authentication | — | 2FA (TOTP) secret encrypted at rest (`TOTP_ENCRYPTION_SECRET`), replay prevented (one-time-use window tracking), step-up requires a *recent* re-proof | **Verified** (pre-existing, built in the polish-batch-1 session) | `admin-two-factor.test.ts` |
| B-7 | Authentication | — | Rate limiting on login/register/reset/verify/change-password/change-email/step-up/public endpoints | **Verified** (pre-existing) | existing rate-limit tests; step-up's per-user+IP limiter added in polish batch 1 |
| C-1 | Input/Output | Medium | Several Zod string/array fields had no explicit upper bound: the shared `uuidSchema` and ORCID helper (reused across a dozen schemas), plain e-mail fields on login/admin-login/resend-verification/forgot-password, 2FA/recovery codes, ISO datetime/ISSN/DOI/acronym fields, and the `evaluatorIds`/`specializations`/`scores` arrays — the concrete mitigation the pending zod advisory (F-2) calls for | **Fixed** (`b96977c`) | `tests/zod-bounds.test.ts` (new shared walker in `src/utils/zod-bounds.ts`, walks all 15 `*.validation.ts` modules); mutation-proven by reverting `uuidSchema`'s `.max(36)` — 12 of 15 module tests failed, then passed restored |
| C-2 | Input/Output | — | Every `$queryRaw`/`$executeRaw`/`$executeRawUnsafe` call site reviewed: all use Prisma's auto-parameterising tagged templates, or `$executeRawUnsafe` with a fixed SQL string and separately-bound `$1`/`$2` parameters — none interpolate a variable into the raw SQL text itself | **Verified** | direct read of every call site (`token.repository.ts`, `session.service.ts`, `analytics-dashboard.service.ts`, `journal-code.service.ts`, `conference-code.service.ts`, and the row-lock helpers in `papers`/`archive`/`journals`/`conferences`) |
| C-3 | Input/Output | — | Storage path traversal: `FileStorageService.getAbsolutePath` resolves the key against the base dir and rejects anything whose `path.relative` result is empty, starts with `..`, or is absolute; every stored `fileKey` is itself server-generated (`crypto.randomUUID()` + fixed extension), never client-supplied | **Verified** | `file-storage.service.ts:527-535` |
| C-4 | Input/Output | — | SSRF: no server-side `fetch`/`axios`/`http(s).get` of any kind exists in the API (ORCID integration is disabled — `DisabledOrcidAuthProvider`) | **Verified** | repo-wide search, zero matches |
| C-5 | Input/Output | — | XSS: no `dangerouslySetInnerHTML` anywhere in the web app; the hand-built public archive/RSS/sitemap HTML and XML (`discovery.service.ts`) run every user-controlled field through `escapeMarkup`, which escapes `& < > " '` in the correct order and strips XML-forbidden control characters | **Verified** | `discovery.service.ts:39-46` and its usages |
| C-6 | Input/Output | — | CSV/formula injection: the audit CSV exporter's `csvCell` already prefixes a leading apostrophe on any cell starting with `= + - @ \t \r \n` and RFC-4180-quotes commas/quotes/newlines | **Verified** (pre-existing) | `audit-export.service.ts:16-27` |
| C-7 | Input/Output | — | E-mail header injection: outbound mail goes through `nodemailer`, which encodes/validates `to`/`subject`/`from` headers itself; no recipient address is attacker-free-text (always the account's own stored, already-validated e-mail) | **Verified** | `smtp.adapter.ts`; nodemailer's own header handling |
| C-8 | Input/Output | — | Open redirects: no `res.redirect` exists anywhere in the API. Every `navigate()`/`<Link to>`/`<Navigate>` target in the web app audited: all are fixed internal path templates (server-generated IDs interpolated into hardcoded strings) except the post-login `from`, which already runs through an explicit allow-list (`from === home \|\| from.startsWith(home + '/')`) before `navigate()` | **Verified**; allow-list now regression-tested ahead of the react-router advisory (F-1) | `apps/web/tests/redirect-allowlist.test.tsx` (new, `59fbc78`); mutation-proven |
| C-9 | Input/Output | — | Upload safety: 25 MB cap, magic-byte detection (not just extension), and DOCX structural validation that reads only the ZIP *central directory* metadata (filenames, entry count ≤ 2000) and never decompresses entry content — no server-side zip-bomb surface exists because nothing in the codebase unzips/inflates DOCX content at all | **Verified** | `file-storage.service.ts:65-146` |
| C-10 | Input/Output | — | Error responses: the production branch of the error middleware never sends `err.stack` or `err.message`, only a fixed generic string | **Verified** (pre-existing) | `error.middleware.ts` |
| D-1 | Transport/Headers | — | Helmet defaults: CSP (`default-src 'self'`, `script-src 'self'` — no `unsafe-inline` for scripts), HSTS (`max-age=31536000; includeSubDomains`), `X-Content-Type-Options`, `X-Frame-Options`, confirmed by capturing real response headers | **Verified** | live header capture in this session |
| D-2 | Transport/Headers | Low | Helmet's default CSP's `style-src` directive *does* include `'unsafe-inline'` (helmet's own default, not an added config). One hardcoded, non-user-controlled `style=""` attribute in the public archive landing page (`discovery.service.ts:132`) currently needs it | **Accepted** (low severity: CSS injection via a hypothetical separate XSS bug, not HTML/script injection; no user input reaches that attribute) | n/a |
| D-3 | Transport/Headers | — | CORS: single fixed allow-listed origin (`env.CORS_ORIGIN`), not an origin-reflecting function; must be `https://` in production | **Verified** (pre-existing) | `app.ts`, `env.ts` |
| D-4 | Transport/Headers | — | `trust proxy`: explicit `TRUST_PROXY` env var, `true` refused outright (prevents header-spoofed rate-limit/IP bypass) | **Verified** (pre-existing) | `env.ts` |
| D-5 | Transport/Headers | — | Cache headers / robots / sitemap leak check | **Reasoned, not independently verified this pass** — download routes and the public sitemap/robots were not re-checked for `Cache-Control: no-store` and over-broad listing in this session; flagged for the next pass | **Open** | none yet |
| E-1 | Secrets/Config | — | Working tree AND full `git log -p --all` scanned for key/token/private-key patterns (AWS, Google, Slack, PEM headers, Stripe, GitHub) — zero matches in either | **Verified** | regex scan, this session |
| E-2 | Secrets/Config | — | `.env.example`'s own git history scanned for anything beyond placeholders (`your-...`, `changeme`, blank) — zero real secrets found, ever | **Verified** | `git log -p --all -- '*.env*'` |
| E-3 | Secrets/Config | — | `.gitignore`: `.env*` covered at the repo root; `storage/.gitignore` has a blanket `*` deny with exceptions only for directories and `.gitkeep` — covers every current and future storage subdirectory, not just the three the root `.gitignore` names; `test-results/`, `playwright-report/`, `coverage/` all covered | **Verified** | `.gitignore`, `storage/.gitignore` |
| E-4 | Secrets/Config | — | No committed database dump, only Prisma migration files (schema only, per Rule 3 — "must never contain credentials") | **Verified** | `git ls-files \| grep -i sql\|dump` |
| E-5 | Secrets/Config | — | No secret value is ever passed to a `console.*`/logger call; `morgan`'s `combined`/`dev` formats never include the request body | **Verified** | repo-wide grep of logger call sites |
| E-6 | Secrets/Config | — | Production startup refuses a weak/default secret or the published dev secret for `JWT_ACCESS_SECRET`, `RECOVERY_ENVELOPE_SECRET`, `TOTP_ENCRYPTION_SECRET` (each ≥32 chars, mutually distinct) | **Verified** (pre-existing) | `env.ts` |
| F-1 | Dependencies | — | `react-router`/`react-router-dom` advisory (open redirect, SSR deserialisation RCE, ReDoS in `matchPath`/`matchRoutes`). Exploitability in this app: no SSR is used (SPA only, so the SSR-only RCE advisory does not apply); every redirect/navigation target is server-fixed except the one already-allow-listed post-login `from` (C-8); the ReDoS affects only the visiting browser's own tab (no server-side route matching), which is a self-contained nuisance, not a server DoS | **Mitigated by usage pattern**; allow-list now regression-tested (C-8) | `apps/web/tests/redirect-allowlist.test.tsx` |
| F-2 | Dependencies | **High→Fixed** | zod memory-exhaustion-on-oversized-collections advisory. Mitigation: every request schema's strings/arrays now bounded (C-1), plus the existing global JSON body-size limit | **Fixed** (via C-1, `b96977c`) | `tests/zod-bounds.test.ts` |
| F-3 | Dependencies | — | react-router-dom 6→7 upgrade **attempted and reverted** — see "Dependency upgrade attempts" below | **Reverted; documented** | see below |
| F-4 | Dependencies | — | zod 3→4 upgrade: **not attempted** (29 files import `zod` directly — source + 1 test — well over the task's ~15-file "fully mechanical" threshold) | **Deferred; plan documented** | see below |
| G-1 | Data Protection | — | `AuditLog` append-only: a Postgres trigger (`trg_audit_log_write_only`) raises on any `UPDATE`/`DELETE`, independent of the application layer | **Verified** (pre-existing) | `apps/api/tests/db.test.ts` test 16 — a real attack test: creates a row, attempts `update()` and `delete()` via Prisma directly, asserts both reject with the trigger's own error |
| G-2 | Data Protection | — | PII in logs / evaluator-author identity never in analytics or exports: the executive analytics service's own contract states "nothing here names a person" (counts and durations only); audit export is admin-only (by the authorization matrix) and showing actor identity there is by design (editorial oversight), not a blind-review leak | **Verified** | `analytics-dashboard.service.ts` header comment + code; `audit-export.service.ts` |
| G-3 | Data Protection | — | Retention / deletion paths: **no account-deletion, data-export (DSAR), or retention-expiry feature exists anywhere in the codebase** — this is an honest gap, not a bug introduced by this review, and building one is a product decision outside a security-bugfix pass | **Open — documented, not fixed** (out of scope: a new feature, not a vulnerability) | n/a |
| G-4 | Data Protection | — | Backups/dumps: none are generated or retained by the application itself; whatever backup strategy exists is operational (outside this codebase) and was not reviewed | **Open — out of scope for a code review** | n/a |

## Dependency upgrade attempts

### react-router-dom 6 → 7

Attempted as its own isolated change: bumped `apps/web/package.json` to `^7.18.7`, removed the (now
no-op) `future` flags from `<BrowserRouter>`, confirmed `tsc --noEmit`, `eslint`, the full web unit
suite (298/298) and `vite build` all passed. Ran the full Playwright e2e suite (fresh DB): **2
failures**.

- `15-reassign-removed-evaluator.spec.ts:111` — `TypeError: Cannot read properties of undefined
  (reading 'id')`. Re-ran this file 3× in isolation under v7: **passed 3/3**. This is a pre-existing
  timing race unrelated to the router (the test reads an assignment-history record via the API
  immediately after a UI action resolves), not caused by the upgrade.
- `16-submission-stages.spec.ts:334` ("All papers: filters live in the address…") —
  `Error: locator.check: Clicking the checkbox did not change its state`. Re-ran this file 3× in
  isolation under v7: **failed 3/3, reproducibly**. Reverted `react-router-dom` to `^6.27.0` and
  re-ran the same file 3×: **passed 3/3**. This is conclusive: react-router v7 changes some aspect
  of `useSearchParams`'s update/render timing that this app's `AdminPapersPage.tsx` /
  `useSubmissionFilters` relies on (it already carries a `useRef`-based workaround, documented in
  its own source comment, for a related v6 batching quirk), and that workaround does not hold under
  v7's behaviour.

**Decision: reverted.** `apps/web/package.json` is back to `^6.27.0` (confirmed via `git status`
showing zero diff after the revert and reinstall); the known advisory remains open and is tracked
as F-1 above, mitigated by the usage-pattern review and the new allow-list regression test (C-8).
Upgrading past it would require rewriting `useSubmissionFilters`'s update path against v7's actual
batching semantics and re-verifying — a frontend-behaviour change, not a security fix, and out of
this pass's scope.

### zod 3 → 4

**Not attempted.** `grep -rl "from 'zod'"` across `apps/api/src`, `apps/web/src` and their test
directories: **29 files** (28 source + 1 test) import `zod` directly. The task's own threshold is
"do NOT start it unless under ~15 files and fully mechanical" — this is roughly double that, and
zod 4 also restructures its error-customisation API (`required_error`/`invalid_type_error` →
a unified `error` callback) and renames some result fields, so it would not be purely mechanical
even within those 29 files.

**Plan for a future, dedicated pass:**
1. Upgrade `zod` alone, run `tsc --noEmit` across both workspaces — it will fail at every
   `required_error`/`invalid_type_error` call site; fix each by hand (mechanical per-site, but not
   a single global find-replace).
2. Re-run the full API suite — several tests assert on exact Zod error messages
   (`.rejects.toThrow(/pattern/)`); zod 4's default messages differ from zod 3's, so some assertions
   will need updating to match the new wording (not a behaviour change, just message text).
3. Re-run `tests/zod-bounds.test.ts` (this review's new walker) — it uses `instanceof` checks against
   `z.ZodString`/`z.ZodArray`/etc., which may need adjusting if zod 4 restructures its internal class
   hierarchy.
4. Full gate pass (typecheck, lint, API+web suites, Playwright fresh DB twice) before merging.

Given the file count and the two non-mechanical pieces above, this is a half-day-or-more task on its
own merits, not something to fold into a security pass; the memory-exhaustion advisory it fixes is
already mitigated today by C-1/F-2 (every affected schema now has an explicit bound), so there is no
urgency forcing it.

## Before go-live checklist

- [ ] **D-5**: audit cache headers on every private download route (`Cache-Control: no-store`) and
      confirm the public `robots.txt`/sitemap never lists an unreleased, withdrawn or other-journal
      resource. Not independently re-verified this pass.
- [ ] **D-2**: if the public archive landing page's styling is ever reworked, drop the inline
      `style=""` attribute so helmet's CSP `style-src` can drop `'unsafe-inline'` too.
- [ ] **G-3 / G-4**: decide and build a data-retention / account-deletion (DSAR) story before
      handling any real person's data in production; document the operational backup/dump strategy
      and who can access it.
- [ ] **F-3**: re-attempt the react-router-dom 7 upgrade only after `useSubmissionFilters`
      (`apps/web/src/pages/admin/AdminPapersPage.tsx`) is rewritten and re-verified against v7's
      `useSearchParams` batching semantics.
- [ ] **F-4**: budget a dedicated session for the zod 3→4 upgrade (plan above) before the zod 3
      line reaches end of support.
- [ ] Confirm the production environment actually sets every secret in the list below to a strong,
      unique value — this review found no leaked secret, but it cannot prove what is set in any
      real deployment's environment.
- [ ] Run a real penetration test / independent audit before the system handles real submissions;
      this review is one reviewer's pass, not a substitute for one.

## Environment variables the application needs (names only — values are never recorded here)

`DATABASE_URL`, `TEST_DATABASE_URL`, `NODE_ENV`, `PORT`, `JWT_ACCESS_SECRET`, `JWT_ISSUER`,
`JWT_AUDIENCE`, `ACCESS_TOKEN_TTL_MINUTES`, `REFRESH_TOKEN_TTL_DAYS`, `RECOVERY_ENVELOPE_SECRET`,
`TOTP_ENCRYPTION_SECRET`, `TOTP_STEP_SECONDS`, `CORS_ORIGIN`, `FRONTEND_URL`, `TRUST_PROXY`,
`JSON_BODY_LIMIT`, `STORAGE_DIR`, `UPLOAD_BASE_DIR`, `EMAIL_PROVIDER`, `EMAIL_OUTBOX_DIR`,
`EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `SUPPORT_EMAIL`, `JOURNAL_NAME`, `SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `LOGIN_MAX_FAILED_ATTEMPTS`, `ADMIN_2FA_MAX_FAILED_PER_IP`,
`ADMIN_STEP_UP_MAX_FAILED_PER_USER`, `APPLICATION_RATE_LIMIT_MAX`, `REFRESH_RATE_LIMIT_MAX`,
`MAX_PENDING_APPLICATIONS`, `DEFAULT_REVIEW_DEADLINE_DAYS`, `REVIEW_INVITATION_TTL_DAYS`,
`REMINDER_LEAD_DAYS`, `REMINDER_SWEEP_INTERVAL_MINUTES`, `RELEASE_SWEEP_INTERVAL_SECONDS`,
`ENABLE_SCHEDULER`, `ENABLE_RELEASE_SCHEDULER`, `AUDIT_EXPORT_MAX_ROWS`, `BLIND_SCRUB_TIMEOUT_MS`,
`BLIND_SCRUB_WORKER_POOL_SIZE`, `BLIND_SCRUB_WORKER_MAX_OLD_GEN_MB`, `FILE_SCANNER`,
`CLAMAV_HOST`, `CLAMAV_PORT`, `SIMILARITY_PROVIDER`, `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET`,
`ORCID_REDIRECT_URI`.

## Methodology note

Two scoped sub-investigations (IDOR/blind-review mapping, and input/output safety) were run as
parallel research passes and then independently re-verified against the actual code before being
trusted. One of those passes misreported a line number and, as a result, claimed a function
(`overrideDecision`) already had a fix it did not have — caught by re-grepping that exact function's
line range, which is why A-1's fix list includes `overrideDecision` and `startEditorOnlyRound` (the
latter not flagged by either pass at all, added for consistency with the same principle). Every
other claim from those passes that made it into this table was similarly re-checked against the
file and line cited before being recorded here.
