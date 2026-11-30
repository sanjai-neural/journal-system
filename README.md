# Journal Submission, Peer Review & Publication Management System

A full-stack scholarly publishing platform: authors submit manuscripts, editors screen them and assign two evaluators,
evaluators review them under **double-blind** conditions, editors decide, authors revise, and accepted work is published to an
open-access archive. Every state change is written to an append-only audit trail.

**Status:** the complete peer-review workflow, role-specific portals, evaluator onboarding, the public archive and the Phase D1
reviewer and author tools are built and tested. It is **not yet production-ready**: there are no container images, CI pipeline, Redis-backed rate limiting, admin
two-factor authentication or backup runbook (see [Phase E](docs/COMPLETION_ROADMAP_AND_PROMPTS.md)). Nothing in this
repository has been deployed or load-tested.

## 1. What it does

| Audience | Capabilities |
|---|---|
| **Authors** (public self-registration, verified e-mail) | Create submissions with co-authors and exactly one corresponding author; upload an original and an anonymised copy (PDF/DOCX); track status; read anonymised reviewer feedback; follow a status timeline; run a pre-submission checklist; submit immutable revisions (v2, v3, …) with a response letter; compare two versions side by side with the feedback each responds to; download the decision letter as a PDF; request withdrawal. |
| **Evaluators** (invitation only) | Accept or decline invitations (from the e-mail link or the portal); declare conflicts of interest; read only the anonymised manuscript; score six criteria 1–5, write author-visible and confidential comments, submit and lock; see the other evaluator's review anonymously only after both have submitted. Manage a profile (expertise, availability, deadline-reminder lead time), see their workload and review history, and download a certificate of reviewing (PDF). People can **apply** at `/become-an-evaluator`; an administrator approves or rejects. |
| **Administrators** (created only by a server-side command) | Desk screening; assign exactly two evaluators (slots 1 and 2) with conflict-of-interest checks; render, override (with a ≥ 25-character justification) and track decisions; start a second review round or an editor-only round; resolve withdrawals; review evaluator applications; move accepted papers to production and publish; manage accounts (search, deactivate and reactivate with a recorded reason, never yourself or the last active administrator; sessions are revoked at once; an evaluator's open assignments are cancelled and the empty slots listed for replacement); privately rate the quality of each submitted review (never visible to authors or evaluators); get keyword-ranked evaluator suggestions that exclude conflicts and the authors' affiliations; browse the immutable audit log and export it as a spreadsheet-safe CSV (capped, audited), and view analytics. |
| **Readers** (no account) | Search the open-access archive, read and download articles, copy BibTeX/APA citations. |

Business rules enforced by the backend (and, where noted, by PostgreSQL triggers and constraints) are listed in
[`AGENTS.md`](AGENTS.md); their verification, with file and test evidence, is in
[`docs/PHASE_5_TO_8_AUDIT_REPORT.md`](docs/PHASE_5_TO_8_AUDIT_REPORT.md).

### Sign-in pages (one backend)

| Audience | Pages |
|---|---|
| Author | `/author/login`, `/author/register` |
| Evaluator | `/evaluator/login`, `/evaluator/accept-invitation` (from an invitation e-mail), `/become-an-evaluator` (apply) |
| Administrator | `/admin/login` — no register link, `noindex`, and linked from no public page |
| Everyone | `/` (home), `/archive`, `/login` (chooser for author/evaluator) |

The server decides who may sign in where: a valid account of the wrong role receives exactly the same `401` as a wrong
password.

## 2. Technology

| Tier | Technology |
|---|---|
| Monorepo | npm workspaces: `apps/api`, `apps/web`, `packages/shared-types` |
| Backend | Node.js 22, Express 4, TypeScript (strict, ESM), Zod validation, Prisma 5 |
| Database | PostgreSQL 15 or newer (developed and tested on 18) |
| Frontend | React 18, Vite 5, Tailwind CSS 3, TanStack Query, React Router 6 |
| Security | Argon2id passwords, JWT access tokens + rotating refresh cookie, helmet, CSRF checks, rate limiting, magic-byte upload validation, malware-scanner hook (ClamAV) |
| Tests | Vitest + Supertest (API), Vitest + Testing Library (web), Playwright with Google Chrome and axe-core (end to end) |

## 3. Repository layout

```
apps/api/            Express API: src/modules/<domain>/{routes,controller,service,validation}, src/middlewares,
                     src/services (e-mail, file scanner), src/scripts (admin bootstrap), prisma/ (schema + migrations), tests/
apps/web/            React app: src/pages, src/components, src/hooks, src/services, tests/
packages/shared-types/   Types and enums shared by API and web (rebuilt with `npm run build`)
tests/e2e/           Playwright specs and helpers (isolated database, ports and storage)
docs/                Documentation (see section 9)
storage/             Private manuscript/CV/PDF storage created at run time (git-ignored)
```

## 4. Getting started

**Prerequisites:** Node.js 22 (developed and tested on 22.x; the API tests need 22.13 or newer), npm 10+, PostgreSQL 15+ running locally, Git. Playwright runs additionally
need Google Chrome installed.

```bash
git clone <your repository URL> journal && cd journal
npm install

# 1. configuration (the .env files are git-ignored; edit the copies)
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env

# 2. databases (the role defaults to your OS user; adjust DATABASE_URL in apps/api/.env otherwise)
createdb journal_db
createdb journal_test_db

# 3. apply the migrations to both databases
cd apps/api
npx prisma migrate deploy
DATABASE_URL="postgresql://$(whoami)@localhost:5432/journal_test_db?schema=public" npx prisma migrate deploy
cd ../..

# 4. build the shared types once (the apps import the compiled package)
npm run build -w @journal/shared-types
# `npm run bootstrap` (from the repo root) does steps 1 and 4 together with `npm ci`, plus an explicit
# `prisma generate` — a single command for a fresh clone or CI, after step 2's databases exist.

# 5. create the first administrator (there is no other way to create one)
BOOTSTRAP_ADMIN_EMAIL=editor@your-journal.example \
BOOTSTRAP_ADMIN_PASSWORD='Choose-A-Strong-Passphrase-1!' \
BOOTSTRAP_ADMIN_NAME='Chief Editor' \
npm run admin:bootstrap

# 6. run API (http://localhost:5001) and web app (http://localhost:5173)
npm run dev
```

The bootstrap command prints a **one-time enrolment code** (shown once, valid 7 days). Administrators must use two-factor
authentication (TOTP): sign in at <http://localhost:5173/admin/login> with the password and that code, scan the QR code with an
authenticator app, enter its first code, and save the ten **recovery codes** shown once. To skip the code, generate a base32
secret yourself and set `BOOTSTRAP_ADMIN_TOTP_SECRET` (the account is then enrolled immediately). In development e-mails are **printed to the API console** (verification
links, invitations); no mail server is needed. To change the administrator's password later, run
`npm run admin:rotate-credentials` in a terminal (it prompts, hidden).

`createdb`/`psql` use your OS account by default; if your PostgreSQL role differs, set it in the URLs.

## 5. Commands

| Command | Purpose |
|---|---|
| `npm run bootstrap` | `npm ci` + build shared types + `prisma generate`, for a fresh clone or CI (databases and `.env` files still need steps 1–2 above) |
| `npm run dev` | API (`tsx watch`, port 5001) and web (Vite, port 5173) together; Vite proxies `/api/v1` to the API |
| `npm run build` | Builds shared types, API (`apps/api/dist`) and web (`apps/web/dist`) |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint across all workspaces |
| `npm run format` / `npm run format:check` | Prettier |
| `npm test` | API (Vitest, real PostgreSQL `journal_test_db`) and web unit tests |
| `npm run e2e` | Playwright end to end on an isolated stack (see below) |
| `npm run admin:bootstrap` | Creates the first administrator from `BOOTSTRAP_ADMIN_*` variables; refuses to run if an admin exists |
| `npm run admin:rotate-credentials` | Interactively changes an administrator's e-mail/password and revokes their sessions |
| `npm run admin:2fa-reset -- --email <address>` | Server-side recovery for a locked-out administrator (typically the only one): clears their two-factor setup, revokes their sessions and prints a new one-time enrolment code. Audited |

**API tests** truncate only `journal_test_db` and refuse to run against any database whose name does not contain `test`.
**End-to-end tests** (`npm run e2e`) create `journal_e2e_test_db`, apply the migrations, bootstrap an administrator through the
real CLI, then start their own API (port 5101) and web server (port 5174) and drive Chrome. They never touch `journal_db` or
`journal_test_db`. The specs cover the smoke path, the whole peer-review lifecycle, role boundaries, the role-specific
sign-in pages, WCAG checks, evaluator onboarding, a two-round review and the Phase D1 reviewer and author tools.

## 6. Configuration

`apps/api/.env.example` documents every variable. The ones that matter most:

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Defaults to `postgresql://<your OS user>@localhost:5432/journal_db` in development. **Required in production.** |
| `JWT_ACCESS_SECRET` | ≥ 32 characters. **Required in production** (the development default is public and refused). |
| `RECOVERY_ENVELOPE_SECRET` | ≥ 32 characters and different from the JWT secret. **Required in production.** |
| `CORS_ORIGIN`, `FRONTEND_URL` | Must be `https://` URLs in production. |
| `TRUST_PROXY` | Hop count (e.g. `1`) behind a reverse proxy. `true` is rejected in production; unset in production logs a warning. |
| `STORAGE_DIR` | Absolute path of private storage in production. |
| `EMAIL_PROVIDER` | `console` (dev), `memory` (tests), `file` (E2E), `smtp` (**required in production**, with `SMTP_*`). |
| `FILE_SCANNER` | `none` or `clamav` (`CLAMAV_HOST`, `CLAMAV_PORT`); uploads fail closed when the scanner is enabled but unreachable. |
| `ENABLE_SCHEDULER` | Runs the idempotent reminder sweep on an interval. |
| `LOGIN_MAX_FAILED_ATTEMPTS`, `REFRESH_RATE_LIMIT_MAX`, `APPLICATION_RATE_LIMIT_MAX`, `MAX_PENDING_APPLICATIONS` | Rate-limit and queue ceilings (defaults in the contract). |
| `TOTP_ENCRYPTION_SECRET` | ≥ 32 characters, different from the JWT and recovery secrets. Encrypts the stored authenticator secrets. **Required in production.** `TOTP_STEP_SECONDS` must stay 30 there; `ADMIN_2FA_MAX_FAILED_PER_IP` (default 10) caps failed second-step requests per address. |
| `ORCID_CLIENT_ID`, `ORCID_CLIENT_SECRET`, `ORCID_REDIRECT_URI`, `SIMILARITY_PROVIDER` | Optional integrations, **off** by default and refused at start-up unless a verified adapter exists; see [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md). |

With `NODE_ENV=production` the API **refuses to start** if a required secret, URL or provider is missing or unsafe. These guards
are covered by `apps/api/tests/config-env.test.ts`.

## 7. Security model in brief

- **Backend-enforced access:** every route is authenticated and role-checked in middleware; ownership and assignment are checked
  in the services. The role is read from the database on every request. `authorization-matrix.test.ts` walks all 109 registered
  routes and proves the declared access.
- **Double-blind:** evaluators receive only a blinded copy whose identifying metadata is scrubbed (author/creator, tracked-change and comment
  authors, XMP packets, thumbnails, document properties); authors never see reviewer identities, recommendations or confidential comments (checked on pages and on raw JSON).
- **Private storage:** manuscripts, CVs and PDFs live outside any web root and are streamed only after authorisation; storage
  keys are never returned by the API.
- **Administrator two-factor (TOTP, mandatory):** a password alone never opens a session; the server answers with a second step and a
  short-lived challenge that cannot be used as an access token. First enrolment needs the password **and** a one-time enrolment
  code issued out of band. Each code works once (replay protection), five wrong codes lock the account for 15 minutes, secrets are
  encrypted at rest, and there are ten single-use recovery codes. Lost everything? Another administrator resets you (audited; never
  your own), or `npm run admin:2fa-reset` on the server.
- **Sessions:** short-lived access token in memory; refresh token in an `HttpOnly`, `SameSite=Strict` cookie that rotates on
  every use, with replay detection; cross-tab sign-out via `BroadcastChannel` and Web Locks.
- **Audit:** state changes, uploads, downloads, assignments, reviews, decisions, sign-ins of administrators and evaluator
  applications are written in the same transaction to an `AuditLog` that PostgreSQL refuses to update or delete.

## 8. Known limitations

- No Dockerfiles, docker-compose, CI workflow, Redis-backed rate limiting, admin two-factor authentication, backup/restore runbook,
  structured logging or S3 storage adapter yet (Phase E). Rate-limit counters live in process memory, so run a single API
  instance until then.
- Accessibility: WCAG 2.x AA was verified with axe-core on the public, sign-in, application, admin and signed-in landing pages and,
  in Phase D1, on every new page and dialog, the final wizard step (incomplete and ready), the author manuscript page, the decision
  studio and the assignment dialog. Wizard steps 1–3, the "Add author" modal and the evaluator scorecard have not been scanned, and no
  manual screen-reader pass was done.
- PDFs (certificate of reviewing, decision letter) print Latin, Greek, Cyrillic, Tamil and Chinese (Simplified and common Traditional)
  as written, using bundled fonts (`apps/api/assets/fonts`, SIL OFL; ship that folder with the compiled API). Other scripts
  (Arabic, Hebrew, Devanagari, Thai, Korean) and rare hanzi print as `?`. Tamil words with pre-base vowel signs render
  correctly but are copied or searched in visual order.
- The wording of eligibility and FAQ text on `/become-an-evaluator` is a draft for the editorial office to confirm.
- Applicant-data retention and erasure policies are not defined.

## 9. Documentation

| Document | What it is |
|---|---|
| [`AGENTS.md`](AGENTS.md) | The project constitution: roles, the 17 business rules, coding standards |
| [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) | **The** API contract — every endpoint, verified against the router by a test |
| [`docs/COMPLETION_ROADMAP_AND_PROMPTS.md`](docs/COMPLETION_ROADMAP_AND_PROMPTS.md) | Phase numbering (A–E), status and prompts |
| [`docs/PHASE_5_TO_8_AUDIT_REPORT.md`](docs/PHASE_5_TO_8_AUDIT_REPORT.md) | Audit of the 17 rules, modules and pages with evidence |
| [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md) | ORCID sign-in and similarity checking: disabled, what exists, what enabling needs |
| [`docs/PRODUCT_REQUIREMENTS.md`](docs/PRODUCT_REQUIREMENTS.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATABASE_DESIGN.md`](docs/DATABASE_DESIGN.md) | Requirements and design |
| [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) and the other `docs/PHASE_*` / `*_PLAN.md` / `*_REPORT.md` files | **Historical** delivery plans and reports, kept for context; they use the legacy phase numbers mapped in the roadmap |
| [`PROJECT_CURRENT_STATE_ANALYSIS.md`](PROJECT_CURRENT_STATE_ANALYSIS.md) | Superseded snapshot from 2026-11-15, kept for history |
