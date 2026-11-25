# API Contract

The single, authoritative description of the REST API. It supersedes the earlier `API_CONTRACT.md` (Phases 1–3) and
`PHASE_4_API_CONTRACT.md`, which were merged into this file and removed.

**This document is verified against the code.** The test `apps/api/tests/api-contract.test.ts` enumerates every route
registered in the Express application and fails if a route is missing from the tables below, if a row describes a route
that does not exist, or if the stated access level differs from the one enforced (`tests/helpers/route-policy.ts`, which
the authorization matrix proves is enforced by the server). Request-body details below come from the Zod schemas in each
module's `*.validation.ts`.

- **Base URL:** `/api/v1`
- **Format:** JSON, UTF-8. File uploads use `multipart/form-data`.
- **Routes:** 121 (see the tables; the count is asserted by the test).

---

## 1. Conventions

### 1.1 Response envelopes

Success:

```json
{ "success": true, "message": "optional", "data": { }, "meta": { "page": 1, "pageSize": 20, "totalCount": 57, "totalPages": 3 } }
```

`meta` is present only on paginated lists. Errors:

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Request payload validation failed",
  "details": [ { "field": "email", "message": "Invalid email address" } ] }, "timestamp": "2026-11-16T10:00:00.000Z" }
```

`details` appears for validation errors (HTTP 400). Messages never contain stack traces, SQL, file-system paths or
configuration. Every endpoint validates `params`, `query` and `body` with Zod; unknown body fields are rejected (`.strict()`)
on the endpoints that take a JSON body.

### 1.2 Authentication

| Item | Behaviour |
|---|---|
| Access token | JWT in `Authorization: Bearer <token>`; 15-minute lifetime (`ACCESS_TOKEN_TTL_MINUTES`). Every request is cross-checked against the live database: the session must be active, the account active, and the **role is read from the database, not from the token**. |
| Refresh token | Opaque, 256-bit, stored hashed. Sent only in the `journal_refresh_token` cookie: `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` in production, 7 days (`REFRESH_TOKEN_TTL_DAYS`). It **rotates on every refresh**; presenting an already-rotated token is treated as replay and revokes the whole session family. |
| Sign-in | `POST /auth/login` requires a `portal` (`AUTHOR` or `EVALUATOR`); administrators use `POST /auth/admin/login`, which **never issues a session**: a correct password earns a second step (`TWO_FACTOR_REQUIRED` or `ENROLLMENT_REQUIRED`) and a short-lived `challengeToken` (not usable as an access token); the session and refresh cookie come only from `/auth/admin/login/verify` or `/auth/admin/2fa/enroll/confirm`. A valid account of the wrong role gets exactly the same `401 INVALID_CREDENTIALS` as a wrong password. |
| Roles | `AUTHOR` (public self-registration), `EVALUATOR` (invitation only), `ADMIN` (created only by the `npm run admin:bootstrap` command). |
| CSRF | Endpoints marked **CSRF** in the tables (cookie-sensitive and state-changing) accept a request only with an `X-Requested-With` header, a trusted `Origin`/`Referer`, a Bearer token, or a JSON body; otherwise `403 CSRF_VIOLATION`. |

### 1.3 Status codes

`200` OK · `201` created · `202` accepted (public application) · `400` validation / malformed input (`VALIDATION_ERROR`,
`INVALID_JSON`) · `401` not authenticated or invalid credentials · `403` authenticated but not permitted (`FORBIDDEN`
for the wrong role; domain codes such as `PAPER_ACCESS_DENIED` for ownership) · `404` not found · `409` conflict /
illegal state (`PAPER_STATUS_CONFLICT`, `INVALID_STATUS_TRANSITION`, …) · `413` payload too large (`PAYLOAD_TOO_LARGE`,
`FILE_TOO_LARGE`) · `422` malware detected, or a blinded manuscript that could not be anonymised (`MALWARE_DETECTED`, `BLINDED_FILE_NOT_ANONYMISABLE`) · `429` rate limited · `502` e-mail provider failure · `503` dependency
unavailable (also the status of a degraded `/health`).

Domain error codes: `PAPER_NOT_FOUND`, `PAPER_ACCESS_DENIED`, `PAPER_STATUS_CONFLICT`, `DUPLICATE_AUTHOR_EMAIL`,
`AUTHOR_ORDER_CONFLICT`, `CORRESPONDING_AUTHOR_CONFLICT`, `NO_CORRESPONDING_AUTHOR`, `NO_MANUSCRIPT_UPLOADED`,
`INVALID_FILE_TYPE`, `FILE_TOO_LARGE`, `UNEXPECTED_FIELD`, `MALWARE_DETECTED`, `BLINDED_FILE_NOT_ANONYMISABLE`, `VERSION_NOT_FOUND`,
`DOWNLOAD_ACCESS_DENIED`, `SUBMISSION_ALREADY_SUBMITTED`, `EMAIL_VERIFICATION_REQUIRED`, `INVALID_STATUS_TRANSITION`,
`EVALUATOR_NOT_FOUND`, `EVALUATOR_UNAVAILABLE`, `EVALUATOR_AT_CAPACITY`, `EVALUATOR_CONFLICT_OF_INTEREST`,
`DUPLICATE_EVALUATOR`, `ASSIGNMENT_NOT_FOUND`, `ASSIGNMENT_STATUS_CONFLICT`, `ASSIGNMENT_ACCESS_DENIED`, `SLOT_OCCUPIED`,
`INVALID_SLOT`, `REVIEW_ROUND_NOT_FOUND`, `INVITATION_INVALID`, `REVIEW_ALREADY_SUBMITTED`, `REVIEW_INCOMPLETE`,
`ROUND_NOT_STARTED`, `PEER_REVIEW_LOCKED`, `DECISION_NOT_ALLOWED`, `NO_CURRENT_DECISION`, `REVISION_NOT_REQUESTED`,
`WITHDRAWAL_NOT_ALLOWED`, `WITHDRAWAL_PENDING`, `PUBLICATION_NOT_FOUND`, `PUBLICATION_GATE_VIOLATION`,
`PUBLICATION_ALREADY_EXISTS`, `PUBLICATION_STATE_CONFLICT`, `DOI_CONFLICT`, `NOTIFICATION_NOT_FOUND`, `CV_REQUIRED`,
`APPLICATION_NOT_FOUND`, `APPLICATION_ALREADY_DECIDED`, `APPLICATIONS_CLOSED`.

### 1.4 Rate limits (per client IP unless noted; defaults)

Global API ceiling 600/min · failed sign-ins on the author/evaluator portals 10 per 15 min (`LOGIN_MAX_FAILED_ATTEMPTS`) ·
**failed administrator sign-ins 5 per 15 min (each block is audited)** · session refresh 60 per 15 min
(`REFRESH_RATE_LIMIT_MAX`) · registration 20/h · e-mail verification 10 per 15 min, resend 3 per 15 min · forgot/reset
password 5 / 10 per 15 min · evaluator invitation acceptance 15 per 15 min, invitation tokens 30 per 15 min ·
uploads 20 per 15 min per user · downloads 120 per 15 min per user · public archive 120/min · **public evaluator applications
3 per hour** (`APPLICATION_RATE_LIMIT_MAX`). Exceeding a limit returns `429 TOO_MANY_REQUESTS`. Counters are held in process
memory (single instance).

### 1.5 Files

Manuscripts, CVs and camera-ready PDFs live in private storage outside any web root and are served only by the
authenticated (or, for published articles, public) streaming routes below. Types are verified by magic bytes (PDF, DOCX
with OOXML structure check); every file is malware-scanned (fail-closed); names are server-generated. Limits: manuscripts
and camera-ready PDF 25 MB, response letter 10 MB, applicant CV 5 MB.

---

## 2. Endpoints

Access column: **Public** · **Any user** (any authenticated role) · **Author** · **Evaluator** · **Admin** ·
**Author, Evaluator, Admin** (the service then enforces ownership or assignment).

### 2.1 Health

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Real database round-trip (`SELECT 1`, 2 s timeout) and a writable-storage check. `200` when both work; `503` with the same body (`success:false`, `status:"degraded"`, per-service state) otherwise. Failure reasons are logged server-side only; Node/memory details are omitted in production. |

### 2.2 Authentication and sessions

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/auth/register` | Public | Author self-registration (`201`). Sends a verification e-mail. |
| `POST` | `/auth/login` | Public | Author/evaluator sign-in with `portal`; returns `accessToken` and `user`, sets the refresh cookie. |
| `POST` | `/auth/admin/login` | Public | Administrator password step: `{ email, password }` → `{ status: TWO_FACTOR_REQUIRED \| ENROLLMENT_REQUIRED, challengeToken }` (5 min). Stricter rate limit, every attempt and block audited. |
| `POST` | `/auth/admin/login/verify` | Public | Second step: `{ challengeToken, code }` (6-digit authenticator code, each code once) **or** `{ challengeToken, recoveryCode }` (single use). Issues the session; `recoveryCodesRemaining` in the answer. Five wrong codes lock the account for 15 minutes (`429 TWO_FACTOR_LOCKED`); 10 failures per IP per 15 minutes are rate-limited. |
| `POST` | `/auth/admin/2fa/enroll/start` | Public | `{ challengeToken, enrolmentCode }`: the one-time enrolment code printed by `npm run admin:bootstrap` / `admin:2fa-reset` or handed over by another administrator. Returns `{ secret, otpauthUri }` (secret stored encrypted). `409 ENROLMENT_NOT_OPEN` when no code is open. |
| `POST` | `/auth/admin/2fa/enroll/confirm` | Public | `{ challengeToken, code }`: the first code from the new authenticator. Activates 2FA, issues the session and the **ten one-time recovery codes** (shown once, stored only as keyed hashes). |
| `POST` | `/auth/refresh` | Public | Rotates the refresh cookie and returns a new access token and `user` (CSRF). Authenticated by the cookie. |
| `POST` | `/auth/refresh-recovery` | Public | Cookie-free recovery of a refresh whose response was lost (network failure); needs the recovery proof (CSRF). |
| `POST` | `/auth/reconcile-cookie` | Public | Completes a recovery by re-issuing the cookie (CSRF). |
| `POST` | `/auth/verify-email` | Public | Consumes a single-use e-mail verification token. Returns `isEmailVerified`, `emailVerifiedAt`. |
| `POST` | `/auth/resend-verification` | Public | Re-sends the verification e-mail; the answer is identical whether or not the account exists. |
| `POST` | `/auth/forgot-password` | Public | Starts password recovery; identical answer for known and unknown addresses. |
| `POST` | `/auth/reset-password` | Public | Sets a new password with a single-use token and revokes all sessions. |
| `POST` | `/auth/evaluators/accept` | Public | Activates an evaluator account from an invitation token (`201`). Single-use. |
| `POST` | `/auth/invitations/accept` | Public | Alias of `/auth/evaluators/accept`. |
| `POST` | `/auth/logout` | Public | Ends the current session using the refresh cookie (CSRF). |
| `POST` | `/auth/logout-all` | Any user | Revokes every session of the account on all devices (CSRF). |
| `GET` | `/auth/me` | Any user | The signed-in user including `profile`. |
| `POST` | `/auth/evaluators/invite` | Admin | Invites an evaluator by e-mail (CSRF). Alias of `/admin/evaluators/invite`. |
| `POST` | `/auth/evaluators/revoke` | Admin | Revokes an open invitation by `invitationId` (CSRF). |
| `GET` | `/auth/evaluators/invitations` | Admin | Lists invitations (`status`: `pending`, `accepted`, `expired`; `page`, `limit`). Alias of the `/admin/…` route. |
| `DELETE` | `/auth/evaluators/invitations/:id` | Admin | Revokes an invitation (CSRF). Alias of the `/admin/…` route. |

**Bodies.** `register`: `email`, `password` (≥ 12 chars with upper, lower, digit and symbol), `firstName`, `lastName`,
`affiliation`, `country`, optional `salutation`, `department`, `orcid`. A `role` other than `AUTHOR` is rejected.
`login`: `portal` (`AUTHOR` | `EVALUATOR`), `email`, `password`. `admin/login`: `email`, `password` (no `portal`).
`evaluators/accept`: `token` (64 hex), `password`, `firstName`, `lastName`, `affiliation`, `country`, optional
`salutation`, `department`, `discipline`, `specializations[]`. `evaluators/invite`: `email`, optional `discipline`, `message`.

### 2.3 Author profile

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/author/profile` | Author | The author's profile. |
| `PATCH` | `/author/profile` | Author | Updates `salutation`, `firstName`, `lastName`, `affiliation`, `department`, `country`, `orcid`, `biography` (CSRF). |

### 2.4 Manuscripts (author)

All write endpoints require a **verified e-mail address** (`403 EMAIL_NOT_VERIFIED`) and ownership of the paper.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/papers/metrics/dashboard` | Author | Counts for the author's dashboard. |
| `POST` | `/papers` | Author | Creates a draft (`201`): `title` (10–500), `abstract` (50–5000), `subjectCategory`, `keywords[]` (1–10). Assigns a `JRN-YYYY-NNNN` code. |
| `GET` | `/papers` | Author | The caller's own papers; `status`, `page`, `pageSize`, `sortBy`, `sortOrder`. |
| `GET` | `/papers/:paperId` | Author | One paper with authors and versions (own papers only). |
| `PATCH` | `/papers/:paperId` | Author | Edits a draft (CSRF). |
| `DELETE` | `/papers/:paperId` | Author | Deletes a draft and its stored files (CSRF). |
| `GET` | `/papers/:paperId/authors` | Author | The co-author roster in contributor order. |
| `POST` | `/papers/:paperId/authors` | Author | Adds a co-author (`firstName`, `lastName`, `email`, `affiliation`, `country`, `authorOrder`, `isCorresponding`, optional `orcid`; a blank ORCID means none). Exactly one corresponding author is enforced. |
| `PUT` | `/papers/:paperId/authors/reorder` | Author | `authorIds[]` in the new order. |
| `PATCH` | `/papers/:paperId/authors/:authorId` | Author | Edits a co-author. |
| `DELETE` | `/papers/:paperId/authors/:authorId` | Author | Removes a co-author. |
| `PATCH` | `/papers/:paperId/authors/:authorId/set-corresponding` | Author | Re-designates the corresponding author atomically. |
| `POST` | `/papers/:paperId/files` | Author | Uploads version 1 (`201`), multipart: `manuscript` (alias `file`), `blindedManuscript`, `blindedConfirmed=true`. The blinded copy is scrubbed of identifying metadata and the result is independently verified; **if that cannot be done the upload fails closed**: `422 BLINDED_FILE_NOT_ANONYMISABLE` (encrypted, unreadable or oversized-when-expanded file, scrub error, scrub time limit `BLIND_SCRUB_TIMEOUT_MS`, or output that fails verification). Nothing is stored (no version, no file) and an earlier draft stays as it was; the refusal is audited as `BLINDED_MANUSCRIPT_REJECTED` with a coarse reason only. The message tells the author what to do. A stored blinded file therefore always carries a verification time. Re-uploading replaces the draft version. |
| `GET` | `/papers/:paperId/versions` | Author | The immutable version history. |
| `GET` | `/papers/:paperId/validate` | Author | Pre-submission checklist for the caller's own draft: `isReadyToSubmit`, `checks`, `blockers`, plus `items[]` (every required item in display order with `passed`, a fix `hint` and the wizard `fixStep`) and non-blocking `advisories[]` (abstract outside 150–350 words, fewer than 3 keywords, submitter not on the author list). Closed to unverified accounts (`403 EMAIL_NOT_VERIFIED`). Contains no file keys, checksums or review data. |
| `POST` | `/papers/:paperId/submit` | Author | Submits the draft: locks the version, sets `SUBMITTED`, notifies the author (CSRF). Requires a blinded copy that passed the anonymity check; otherwise `422` (`NO_MANUSCRIPT_UPLOADED` when there is none, `BLINDED_FILE_NOT_ANONYMISABLE` when it was never verified). |
| `POST` | `/papers/:paperId/revisions` | Author | Uploads version N+1 (`201`) after a revision was requested; multipart `manuscript`, `blindedManuscript`, `rebuttalLetter`, fields `changeSummary`, `blindedConfirmed`. The revised blinded copy is anonymised and verified exactly as for version 1; if it cannot be, `422 BLINDED_FILE_NOT_ANONYMISABLE`, no version is created and the paper stays `REVISION_REQUIRED`. |
| `POST` | `/papers/:paperId/withdraw` | Author | Requests withdrawal with a `reason` (≥ 10 chars); the paper is put on hold until an editor decides. |
| `GET` | `/papers/:paperId/revisions/compare` | Author | The author's own comparison of two versions (`from`, `to`; default the two latest): per-version submission date, size, change summary and whether a response letter / anonymised copy exists; the differences (size delta, whether the file changed, days between, response letter added); and `respondsTo`, the decision and anonymised author-visible reviews of the round that evaluated `from` (same projection as `/feedback`: no identities, recommendations or confidential comments). `404` when there is nothing to compare. No storage keys or checksums. |
| `GET` | `/papers/:paperId/decision-letter` | Author | PDF of the editorial decision for the caller's own manuscript; query `round` (default: the latest decided round; `404` if none). Contains the editors' letter, the decision, the revision deadline and the anonymised author-visible reviewer comments only, built from the same projection as `/feedback`. Rate-limited; audited (`DECISION_LETTER_DOWNLOADED`). |
| `GET` | `/papers/:paperId/feedback` | Author | Anonymised reviews (`Reviewer 1/2`) for rounds that already have an editorial decision. **Never** contains reviewer identities, recommendations or confidential comments. |
| `GET` | `/papers/:paperId/timeline` | Author | Lifecycle events in author-safe wording. |
| `GET` | `/papers/:paperId/versions/:versionId/download` | Author, Evaluator, Admin | Streams a file; query `file`: `original` (default for author/admin), `blinded`, `rebuttal`. **Author:** own papers only. **Admin:** any. **Evaluator:** only the blinded file of the exact version evaluated by one of their ACCEPTED / IN_PROGRESS / SUBMITTED assignments, and only if that file passed the anonymity check; otherwise `403 DOWNLOAD_ACCESS_DENIED`. There is no fallback to the original file for an evaluator, whatever `file` asks for. Every download is audited. |

### 2.5 Evaluator portal

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/evaluator/invitations/:token` | Public | Blinded invitation details for a token holder (title, abstract, keywords, deadlines — no author information). |
| `POST` | `/evaluator/invitations/:token/respond` | Public | Accepts or declines straight from the e-mail link (CSRF). Single-use token. |
| `POST` | `/evaluator/assignments/:assignmentId/respond` | Evaluator | Accepts or declines from the portal: `action` (`ACCEPT` \| `DECLINE`), `declineReason` (≥ 5 chars when declining) (CSRF). The round starts when both slots are accepted. |
| `POST` | `/evaluator/assignments/:assignmentId/conflict` | Evaluator | Declares a conflict of interest (`reason` ≥ 10 chars); blocks re-assignment (CSRF). |
| `GET` | `/evaluator/profile` | Evaluator | The evaluator's own profile: name, e-mail, affiliation, discipline, specializations, availability, capacity set by the editors, and their reminder preference (with the lead time actually in effect). |
| `PATCH` | `/evaluator/profile` | Evaluator | Updates `affiliation`, `department`, `country`, `orcid`, `discipline`, `specializations[]` (≤ 15), `isAvailable`, `reminderLeadDays` (1–14, or `null` for the journal default) (CSRF). Name, e-mail, role and capacity cannot be changed here. Audited. An unavailable evaluator cannot be assigned (`409 EVALUATOR_UNAVAILABLE`). |
| `GET` | `/evaluator/workload` | Evaluator | Capacity (`max`, `used`, `remaining`) and the open assignments (invited, accepted, in progress) by deadline with `daysLeft` and `isOverdue`. Contains nothing about authors or the other evaluator. |
| `GET` | `/evaluator/history` | Evaluator | The evaluator's own submitted reviews (newest first): manuscript code and title, round, version, **their own** recommendation, turnaround, on-time flag; totals and average turnaround. No scores, comments, authors or other evaluator. |
| `GET` | `/evaluator/assignments/:assignmentId/certificate` | Evaluator | PDF certificate of reviewing for one **submitted** review of the caller (`409` before submission, `404` for anyone else's assignment). Names the evaluator, manuscript code and round only. Rate-limited; audited (`REVIEW_CERTIFICATE_DOWNLOADED`). |
| `GET` | `/evaluator/dashboard` | Evaluator | Workload and deadlines summary. |
| `GET` | `/evaluator/assignments` | Evaluator | The caller's own assignments only; never author identity. |
| `GET` | `/evaluator/assignments/:assignmentId` | Evaluator | One assignment with the blinded manuscript information and the saved draft. |
| `GET` | `/evaluator/assignments/:assignmentId/manuscript` | Evaluator | Streams the **blinded** manuscript for the evaluated version (only if it passed the anonymity check, otherwise `403`; never the original); marks the review as started. |
| `PUT` | `/evaluator/assignments/:assignmentId/draft` | Evaluator | Autosaves partial work: optional `recommendation`, `scores[]`, `commentsForAuthor`, `confidentialComments` (CSRF). |
| `POST` | `/evaluator/assignments/:assignmentId/review` | Evaluator | Submits and **locks** the review (`201`): `recommendation`, exactly six `scores` (criterion, 1–5, optional `remarks`), `commentsForAuthor` (≥ 50 chars), optional `confidentialComments` (CSRF). Criteria: `RESEARCH_ORIGINALITY`, `TECHNICAL_QUALITY`, `METHODOLOGY`, `RESULTS_AND_ANALYSIS`, `WRITING_AND_PRESENTATION`, `REFERENCES_AND_CITATIONS`. |
| `GET` | `/evaluator/assignments/:assignmentId/peer-review` | Evaluator | The other evaluator's review, anonymised, available only after **both** reviews are submitted; never their confidential comments or identity. |

### 2.6 Notifications

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/notifications` | Any user | The caller's own notifications, newest first; `page`, `pageSize`, `unreadOnly`. |
| `GET` | `/notifications/unread-count` | Any user | Unread count for the badge. |
| `POST` | `/notifications/read-all` | Any user | Marks all as read (CSRF). |
| `POST` | `/notifications/:notificationId/read` | Any user | Marks one as read (CSRF); owner only. |

### 2.7 Administration — screening, assignment and decisions

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/admin/papers` | Admin | Submitted papers (drafts are never listed); filters `status`, `subjectCategory`, `search`, `submittedFrom`, `submittedTo`, `sortBy`, `sortOrder`, `page`, `pageSize`. Shows author identities to editors; never storage keys. |
| `GET` | `/admin/papers/:paperId` | Admin | Full detail: authors, versions, rounds, assignments, decisions, allowed actions. |
| `POST` | `/admin/papers/:paperId/start-screening` | Admin | `SUBMITTED` → `ADMIN_SCREENING` (CSRF). |
| `POST` | `/admin/papers/:paperId/desk-screening` | Admin | `action`: `PROCEED_TO_REVIEW` or `DESK_REJECT` (author-facing `decisionNotes` required to reject) (CSRF). |
| `GET` | `/admin/papers/:paperId/evaluator-candidates` | Admin | Candidates with workload, private quality average, discipline match, blocking conflicts and advisory warnings. |
| `GET` | `/admin/papers/:paperId/evaluator-suggestions` | Admin | Keyword-ranked suggestions (`limit` 1–20, default 6) built on the candidate list: keywords +3, subject category +2, title words +1 (max 3), then spare capacity, then the private quality average. Excludes anyone with a blocking conflict, an affiliation identical to an author's, unavailable, at capacity or with no overlap, and returns the counts excluded and the `matchedTerms` behind each score. |
| `POST` | `/admin/papers/:paperId/assignments` | Admin | Assigns exactly two distinct evaluators (`evaluatorIds[2]`, optional `reviewDeadlineDays` 3–120, `overrideCapacity`) and opens a round bound to the latest version (`201`). Works for round 1 and for a re-review after a revision (CSRF). Refused with `409 BLINDED_FILE_NOT_ANONYMISABLE` if the latest version's blinded copy never passed the anonymity check. |
| `POST` | `/admin/papers/:paperId/assignments/slots/:slotNumber/replace` | Admin | Replaces the evaluator of slot 1 or 2 after a decline/cancellation; the old record is preserved (CSRF). |
| `POST` | `/admin/assignments/:assignmentId/cancel` | Admin | Cancels with a `reason` and frees the slot (CSRF). |
| `POST` | `/admin/assignments/:assignmentId/resend-invitation` | Admin | Issues a fresh invitation token (CSRF). |
| `PUT` | `/admin/assignments/:assignmentId/quality-rating` | Admin | Creates or replaces the editors' private quality rating of one **submitted** review: `rating` 1–5, optional `note` ≤ 1000 characters (CSRF). `409` if the review is not submitted. Audited as `REVIEW_QUALITY_RATED` (previous rating kept in the audit trail; the note is not). **Never** present in any author, evaluator, public, notification or e-mail payload. |
| `POST` | `/admin/assignments/:assignmentId/remind` | Admin | Sends a reminder for an open assignment (CSRF). |
| `GET` | `/admin/papers/:paperId/reviews` | Admin | Reviews with evaluator identities, confidential comments and the editors' private `qualityRating` (editors only); optional `roundNumber`. |
| `POST` | `/admin/papers/:paperId/decisions` | Admin | Renders the editorial decision (`201`): `decisionType` (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`), `decisionLetter` (≥ 20 chars), optional `revisionDeadlineDays` (CSRF). Separate from evaluator recommendations. |
| `POST` | `/admin/papers/:paperId/decisions/override` | Admin | Replaces the current decision: `newDecisionType`, `overrideReason` (**≥ 25 chars**), `decisionLetter`; the previous decision is kept in an immutable chain (CSRF). |
| `POST` | `/admin/papers/:paperId/editor-only-round` | Admin | After a revision, skips re-review and opens an editor-only decision round (CSRF). |
| `POST` | `/admin/papers/:paperId/withdrawal` | Admin | Resolves a withdrawal request: `action` `APPROVE` (cancels open assignments) or `REJECT` (restores the status) (CSRF). |

### 2.7b Administration — users and two-factor settings

| Method | Path | Access | Notes |
|---|---|---|---|
| `GET` | `/admin/users` | Admin | All accounts, newest first: `q` (name or e-mail), `role`, `status` (`active`/`inactive`/`all`), `page`, `pageSize`. Never returns password hashes, tokens or sessions; administrators carry their `twoFactor` status. |
| `GET` | `/admin/users/:userId/vacated-slots` | Admin | The review slots this person left empty (cancelled assignments in open rounds that nobody else holds), with `canReplace`. Empty for anyone else. The Users list also carries `pendingReplacements` for deactivated evaluators. |
| `POST` | `/admin/users/:userId/deactivate` | Admin | `{ reason }` (10–500 chars) (CSRF). Revokes every session in the same transaction. **Deactivating an evaluator also cancels their open assignments** (invited, accepted, in progress) in that transaction: the records are kept, invitation links are voided, each cancellation is audited and administrators are notified; the answer lists `vacatedSlots` (paper, round, slot, `canReplace`) to be filled with the existing `POST /admin/papers/:paperId/assignments/slots/:slotNumber/replace`, so no paper waits for someone who can no longer act. `403 CANNOT_DEACTIVATE_SELF`, `409 LAST_ACTIVE_ADMIN` (also enforced by a database trigger), `409 ALREADY_INACTIVE`. Audited. There is no role-change endpoint: roles are fixed, administrators exist only through the bootstrap command. |
| `POST` | `/admin/users/:userId/reactivate` | Admin | `{ reason }` (CSRF). Audited. |
| `POST` | `/admin/users/:userId/2fa/reset` | Admin | `{ reason }` (CSRF). Resets **another** administrator's two-factor setup (never your own: `403 CANNOT_RESET_OWN_TWO_FACTOR`; use `npm run admin:2fa-reset` on the server): clears the secret and recovery codes, revokes their sessions, returns a one-time `enrolmentCode` (shown once) to hand over out of band. Audited as `ADMIN_2FA_RESET`. |
| `GET` | `/admin/2fa` | Admin | The caller's own status: `{ status, enrolledAt, recoveryCodesRemaining }`. |
| `POST` | `/admin/2fa/recovery-codes` | Admin | `{ code }` (a current authenticator code) (CSRF). Replaces all recovery codes with a new set, returned once. Audited. |

### 2.8 Administration — evaluators and applications

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/admin/evaluators/invite` | Admin | Invites an evaluator (CSRF). |
| `GET` | `/admin/evaluators/invitations` | Admin | Lists invitations. |
| `DELETE` | `/admin/evaluators/invitations/:id` | Admin | Revokes an invitation (CSRF). |
| `GET` | `/admin/evaluators` | Admin | Evaluator directory with workload and the editors' private `qualityAverage` / `qualityRatingCount`; `discipline`, `keyword`, `availableOnly`, `page`, `pageSize`. |
| `GET` | `/admin/evaluator-applications` | Admin | The application queue: `{ items, counts }`; `status` (`PENDING`, `APPROVED`, `REJECTED`), `q`, `page`, `pageSize`. The open queue is first-in-first-out. |
| `GET` | `/admin/evaluator-applications/:applicationId` | Admin | Full detail including declaration, internal notes and invitation state. Never the storage key or the submitter's IP address. |
| `GET` | `/admin/evaluator-applications/:applicationId/cv` | Admin | Streams the CV as an attachment; each download is audited. |
| `POST` | `/admin/evaluator-applications/:applicationId/approve` | Admin | Creates the normal single-use evaluator invitation and e-mails it; optional internal `notes` (CSRF). Runs under a row lock; the application stays `PENDING` if the invitation cannot be created or delivered. `409 APPLICATION_ALREADY_DECIDED` once decided. |
| `POST` | `/admin/evaluator-applications/:applicationId/reject` | Admin | Records the decision (internal `notes` ≥ 10 chars required) and sends a polite e-mail that never contains the notes (CSRF). Final. |

### 2.9 Administration — production, publication, observability

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/admin/production-queue` | Admin | ACCEPTED and IN_PRODUCTION papers. |
| `GET` | `/admin/publications` | Admin | Publications including retracted ones. |
| `POST` | `/admin/publications` | Admin | Moves an **ACCEPTED** paper to `IN_PRODUCTION` (`201`): `paperId`, `volume`, `issue`, optional `doi` (`10.xxxx/…`, unique), `articleNumber`, `startPage`, `endPage` (CSRF). Enforced in the service and by database triggers (Rule 14). |
| `GET` | `/admin/publications/:publicationId` | Admin | One publication. |
| `PATCH` | `/admin/publications/:publicationId` | Admin | Edits metadata while in production (CSRF). |
| `POST` | `/admin/publications/:publicationId/publish` | Admin | Publishes with the camera-ready PDF (multipart `cameraReadyPdf`, PDF only) (CSRF). |
| `POST` | `/admin/publications/:publicationId/unpublish` | Admin | Retracts with `unpublishReason` (≥ 25 chars): the record and citation stay, the PDF returns `410` (CSRF). |
| `GET` | `/admin/audit-logs` | Admin | The immutable audit trail; filters `entityType`, `entityId`, `userId`, `action`, `q`, `startDate`, `endDate`, `page`, `pageSize` (≤ 200). There is no write or delete route. |
| `GET` | `/admin/audit-logs/export` | Admin | The audit trail as CSV (UTF-8 with BOM, CRLF, RFC 4180 quoting), streamed in batches, newest first. Same filters as `/admin/audit-logs` (`entityType`, `entityId`, `userId`, `action`, `q`, `startDate`, `endDate`; paging is ignored). At most `AUDIT_EXPORT_MAX_ROWS` rows (default 50 000); when more match, the newest are sent and `X-Export-Truncated: true` is set (`X-Export-Rows`, `X-Export-Row-Cap` always). Every cell that starts with `=`, `+`, `-`, `@`, tab, CR or LF is prefixed with `'` so spreadsheets cannot run it as a formula. Rate-limited (10 per 15 min per administrator); each export is audited as `AUDIT_LOG_EXPORTED` (filters, rows, truncation) before any data is sent, and the export covers the trail only up to its own start. |
| `GET` | `/admin/audit-logs/facets` | Admin | Distinct actions and entity types for the filters. |
| `GET` | `/admin/analytics/dashboard` | Admin | Management analytics for `from`/`to` (`YYYY-MM-DD`, default the last twelve calendar months, at most three years) and `granularity` (`week`/`month`, default by length): submissions per period (empty periods are `0`); outcomes of the papers submitted in the range with acceptance and rejection rates; decisions rendered; turnaround per stage (screening, finding reviewers, peer review, editorial decision, author revision, submission to first decision: `n`, median, mean, p90 days, attributed to the window the stage ENDED in); reviewer turnaround, response time and on-time rate; reviewer load today (utilisation, capacity, open reviews); overdue reviews by lateness and unanswered invitations. **Real data only:** a figure with no cases behind it is `null` (never `0`) and `hasData` is `false` when nothing happened. Counts and durations only: no names, e-mails or identifiers. |
| `GET` | `/admin/analytics/overview` | Admin | Queue sizes, reviewer workload, throughput and decision statistics (`null`, not `0`, when there is no data). |
| `POST` | `/admin/maintenance/run-reminders` | Admin | Runs the idempotent reminder sweep and returns its counts (CSRF). |

### 2.10 Public

| Method | Path | Access | Purpose |
|---|---|---|---|
| `POST` | `/public/evaluator-applications` | Public | Applies to join the reviewer panel (`202`), multipart: `firstName`, `lastName`, `email`, `affiliation`, `discipline`, `keywords` (comma-separated, 1–10), optional `orcid`, `conflictDeclaration=true`, hidden honeypot `website`, and the `cv` file (PDF/DOCX, ≤ 5 MB). **Creates no account.** Every well-formed submission receives the same answer whether or not the address is known, so addresses cannot be enumerated. |
| `GET` | `/public/features` | Public | Which optional integrations are on: `{ orcidSignIn: { enabled }, similarityCheck: { enabled } }`. Both are `false` unless a verified adapter and real credentials are installed (see `docs/INTEGRATIONS.md`); never exposes configuration or secrets. Cacheable for 60 s. |
| `GET` | `/public/archive/papers` | Public | Published articles: `query`, `author`, `category`, `volume`, `issue`, `sort` (`newest`, `oldest`, `title`), `page`, `pageSize` (≤ 50). No private data. |
| `GET` | `/public/archive/volumes` | Public | Volumes and issues with article counts. |
| `GET` | `/public/archive/papers/:identifier` | Public | One article by publication id or URL-encoded DOI. Unpublished work is invisible (`404`). |
| `GET` | `/public/archive/papers/:identifier/citation` | Public | BibTeX or APA 7 text; query `format`. |
| `GET` | `/public/archive/papers/:identifier/download` | Public | Streams the open-access PDF; `410` for retracted articles. |

---

## 3. Lifecycle reference

Paper status: `DRAFT` → `SUBMITTED` → `ADMIN_SCREENING` → (`DESK_REJECTED` | `AWAITING_REVIEWER_ASSIGNMENT`) →
`UNDER_REVIEW` → `REVIEWS_COMPLETED` → `DECISION_PENDING` → (`REVISION_REQUIRED` → `REVISION_SUBMITTED` → back to
`UNDER_REVIEW` for a second round, or to `DECISION_PENDING` for an editor-only round | `REJECTED` | `ACCEPTED` →
`IN_PRODUCTION` → `PUBLISHED`); `WITHDRAWAL_REQUESTED` → `WITHDRAWN` from in-flight states. Transitions are enforced by
`paper-status.machine.ts`; only `ACCEPTED` papers may enter production or publication.

Assignment status: `INVITED`, `ACCEPTED`, `IN_PROGRESS`, `SUBMITTED`, `DECLINED`, `CANCELLED`. Evaluator recommendation and
editorial decision use the same four values (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`) but are stored and
exposed separately. Application status: `PENDING`, `APPROVED`, `REJECTED`.
