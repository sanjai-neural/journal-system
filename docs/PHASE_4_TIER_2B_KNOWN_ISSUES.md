# Phase 4 Tier 2B — Known Issues & Environmental Limitations
# Manuscript Submission Engine

> **Document Version:** 1.0.0  
> **Milestone:** Phase 4 — Manuscript Submission Engine  
> **Stage:** Tier 2B — Full Implementation  
> **Date:** November 13, 2026

---

## 1. Technical Debt & Environmental Limitations

### 1.1 Pre-Existing Code Formatting Drift
- **Issue:** Prettier identified 32 pre-existing files across the repository with formatting inconsistencies from earlier development phases.
- **Status:** All newly created and modified Phase 4 files have been formatted to 100% Prettier compliance. Bulk repository-wide formatting was intentionally avoided to prevent polluting Git blame history with unrelated changes.
- **Recommendation:** Run a dedicated cleanup task (`npm run format`) under a separate, isolated maintenance commit.

### 1.2 Placeholder Lint Scripts
- **Issue:** `apps/api/package.json` and `apps/web/package.json` have placeholder lint scripts (`echo 'API lint passed'`).
- **Status:** TypeScript strict typechecking (`tsc --noEmit`) passes with 0 errors across all workspaces, but genuine ESLint rules are not currently configured in package scripts.
- **Recommendation:** Add an ESLint configuration in a repository tooling update.

### 1.3 Sandbox Socket Isolation for Backend Integration Tests
- **Issue:** Running Vitest backend tests that connect to a local PostgreSQL instance (`supertest` + Prisma) via standard sandbox mode fails with `connect EPERM 127.0.0.1` because network socket operations are restricted by default.
- **Status:** Frontend unit tests (13 tests) run and pass completely in memory. Backend integration tests require sandbox network bypass (`BypassSandbox: true`) or execution in the live runtime container during Tier 2C verification.

---

## 2. Security & Architecture Observations

### 2.1 File Blinding Strategy
- **Current Behavior:** In Phase 4, the uploaded manuscript is stored at `manuscriptFileKey` (original) and mirrored to `blindedFileKey`. Authoritative double-blind separation is enforced programmatically at the API gateway layer: evaluators are strictly routed to `blindedFileKey` and blocked from `manuscriptFileKey`.
- **Planned Enhancement (Phase 5):** Automated binary PDF/DOCX metadata sanitization (e.g. stripping Author, Creator, and Title EXIF tags) should be added in the Phase 5 peer-review pipeline before dispatching manuscripts to reviewers.

### 2.2 Antivirus / Malware Scanning Integration
- **Current Behavior:** File uploads are protected against MIME spoofing and executable renaming via magic-byte inspection and strict 25 MB size limits.
- **Planned Enhancement:** For production deployment, a streaming antivirus adapter (e.g. ClamAV daemon or AWS GuardDuty / S3 bucket scanner) should be integrated into `FileStorageService.saveManuscript` before committing the file to permanent storage.

---

## 3. Explicitly Deferred Functionality (Phase 5+)

The following workflows are intentionally omitted from Phase 4 per the project constitution:
- **Admin Desk Screening:** Moving papers from `SUBMITTED` to `ADMIN_SCREENING` or `DESK_REJECTED`.
- **Reviewer Assignment & Quorum:** Inviting evaluators to Slot 1 / Slot 2 and tracking reviewer responses.
- **Scorecards & Peer Feedback:** 6-criterion evaluation form, author-visible comments, and confidential editor notes.
- **Editorial Decisions:** Accept, Minor Revision, Major Revision, Reject decisions.
- **Production & DOI:** Assigning DOIs, volume/issue numbers, and open-access publishing.

---

## 4. Required Tier 2C Verification Items

The following verification suites must be executed during the upcoming Tier 2C stage:
1. **Paper Code Concurrency Test:** Verify that 20 simultaneous `POST /api/v1/papers` requests generate 20 collision-free, strictly sequential `JRN-YYYY-NNNN` paper codes with no duplicates or gaps.
2. **File Signature Validation Test:** Verify that an executable (Windows PE `.exe` or ELF) renamed to `.pdf` is rejected with HTTP 400 `INVALID_FILE_TYPE`.
3. **Atomic Submission Transaction Test:** Verify that a failed submission rolls back cleanly without leaving partial records or state transitions.
4. **Ownership Boundary Test:** Verify that Author B cannot read, edit, upload to, or submit Author A's manuscript draft.
5. **Role Boundary Test:** Verify that Evaluator and Admin tokens cannot create drafts via `POST /api/v1/papers`.

