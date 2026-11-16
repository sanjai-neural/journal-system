# Phase 4 — Test Strategy
# Manuscript Submission Engine

> **Document Version:** 1.0.0
> **Status:** Tier 2A Planning — APPROVED BASELINE
> **Phase:** 4 — Manuscript Submission Engine
> **Testing Framework:** Vitest (backend), Vitest + React Testing Library (frontend), Playwright (E2E)

---

> [!NOTE]
> This document defines the test plan for Phase 4 Tier 2C. No tests are executed in Tier 2A. Tests are written and run only after Tier 2B implementation is complete and owner-approved.

---

## 1. Test Classification Framework

| Level | Tool | Scope | Database | Phase |
|---|---|---|---|---|
| Unit | Vitest | Pure functions, services in isolation with mocks | None (mocked) | 2C |
| Integration | Vitest | API endpoints against real test database | `journal_test_db` | 2C |
| Component | Vitest + RTL | React components in isolation | None (mocked API) | 2C |
| E2E | Playwright | Full browser workflow, real API | `journal_test_db` | 2C (optional for Phase 4) |

---

## 2. Backend Integration Test Strategy

### 2.1 Test Setup Conventions

All backend integration tests:
- Use the existing test database: `journal_test_db` (from `DATABASE_URL_TEST` env var).
- Use an existing test helper pattern from Phase 3F: `createTestUser()`, `createTestAdmin()`, `authenticateAs()`.
- Run in isolation — each `describe` block seeds its own data and cleans up with `afterEach`/`afterAll`.
- Use `supertest` against the Express app instance.

### 2.2 New Test Helper Functions (to implement in Tier 2C)

```typescript
// test helpers for Phase 4
createTestDraft(authorId: string): Promise<Paper>
createTestAuthor(paperId: string, overrides?: Partial): Promise<PaperAuthor>
createTestVersion(paperId: string, fileBuffer: Buffer): Promise<PaperVersion>
uploadTestFile(type: 'pdf' | 'docx' | 'invalid'): Buffer
```

---

## 3. Backend Unit Tests

### 3.1 PaperCodeService

**File:** `apps/api/src/modules/papers/__tests__/paper-code.service.test.ts`

| TC-PC-01 | Paper code format — year and sequence |
|---|---|
| **Input** | Mocked DB count = 0 |
| **Expected** | Returns `JRN-{CURRENT_YEAR}-0001` |

| TC-PC-02 | Sequence zero-padding |
|---|---|
| **Input** | Mocked DB count = 41 |
| **Expected** | Returns `JRN-{YEAR}-0042` |

| TC-PC-03 | Sequence exhaustion |
|---|---|
| **Input** | Mocked DB count = 9999 |
| **Expected** | Throws error with code `ANNUAL_SEQUENCE_EXHAUSTED` |

| TC-PC-04 | Year boundary — different year produces new sequence |
|---|---|
| **Input** | Mocked DB count = 5 for year 2026, year overridden to 2027, count = 0 for 2027 |
| **Expected** | Returns `JRN-2027-0001` |

---

### 3.2 File Magic Byte Validation

**File:** `apps/api/src/modules/papers/__tests__/file-validation.test.ts`

| TC-FV-01 | Valid PDF magic bytes accepted |
|---|---|
| **Input** | Buffer starting with `%PDF` |
| **Expected** | Returns `'pdf'` |

| TC-FV-02 | Valid DOCX magic bytes accepted |
|---|---|
| **Input** | Buffer starting with PK magic (50 4B 03 04) |
| **Expected** | Returns `'docx'` |

| TC-FV-03 | Executable disguised as PDF rejected |
|---|---|
| **Input** | Buffer starting with `MZ` (PE executable), extension `.pdf` |
| **Expected** | Returns null / throws `INVALID_FILE_TYPE` |

| TC-FV-04 | JPEG disguised as DOCX rejected |
|---|---|
| **Input** | Buffer starting with `FFD8FF` (JPEG), extension `.docx` |
| **Expected** | Returns null / throws `INVALID_FILE_TYPE` |

---

### 3.3 PapersService Business Logic

**File:** `apps/api/src/modules/papers/__tests__/papers.service.test.ts`

| TC-SVC-01 | Submit fails if paper is not DRAFT |
|---|---|
| **Input** | Paper with status = SUBMITTED |
| **Expected** | Throws `ConflictError('PAPER_STATUS_CONFLICT')` |

| TC-SVC-02 | Submit fails without corresponding author |
|---|---|
| **Input** | Draft paper, PaperAuthor exists but `isCorresponding = false` |
| **Expected** | Throws `ValidationError('NO_CORRESPONDING_AUTHOR')` |

| TC-SVC-03 | Submit fails without manuscript file |
|---|---|
| **Input** | Draft paper with no PaperVersion records |
| **Expected** | Throws `ValidationError('NO_MANUSCRIPT_UPLOADED')` |

| TC-SVC-04 | Corresponding author invariant on add |
|---|---|
| **Input** | Paper already has author with `isCorresponding = true`, add second with `isCorresponding = true` |
| **Expected** | Throws `ConflictError('CORRESPONDING_AUTHOR_CONFLICT')` |

| TC-SVC-05 | Duplicate email on paper rejected |
|---|---|
| **Input** | Paper already has author with `email = test@example.com`, add second with same email |
| **Expected** | Throws `ConflictError('DUPLICATE_AUTHOR_EMAIL')` |

| TC-SVC-06 | Author order conflict rejected |
|---|---|
| **Input** | Paper already has author with `authorOrder = 1`, add second with `authorOrder = 1` |
| **Expected** | Throws `ConflictError('AUTHOR_ORDER_CONFLICT')` |

---

## 4. Backend Integration Tests

### 4.1 Author Profile

**File:** `apps/api/src/modules/author/__tests__/author.integration.test.ts`

| TC-AP-01 | Unauthenticated GET /author/profile → 401 |
| TC-AP-02 | ADMIN GET /author/profile → 403 |
| TC-AP-03 | AUTHOR GET /author/profile → 200 with profile data |
| TC-AP-04 | AUTHOR PATCH /author/profile with valid data → 200 updated profile |
| TC-AP-05 | PATCH /author/profile with invalid ORCID format → 400 VALIDATION_ERROR |
| TC-AP-06 | PATCH /author/profile with biography > 1000 chars → 400 VALIDATION_ERROR |

---

### 4.2 Paper CRUD

**File:** `apps/api/src/modules/papers/__tests__/papers.integration.test.ts`

| TC-PAPER-01 | Unverified email author POST /papers → 403 EMAIL_VERIFICATION_REQUIRED |
|---|---|

| TC-PAPER-02 | Verified AUTHOR POST /papers with valid data → 201 Created |
|---|---|
| **Verify** | Paper code format `JRN-YYYY-NNNN`, status = DRAFT, AuditLog entry created |

| TC-PAPER-03 | POST /papers missing required `title` → 400 VALIDATION_ERROR |

| TC-PAPER-04 | EVALUATOR POST /papers → 403 Forbidden |

| TC-PAPER-05 | ADMIN POST /papers → 403 Forbidden |

| TC-PAPER-06 | GET /papers returns only submitting user's papers (Author A cannot see Author B's papers) |
|---|---|
| **Setup** | Create 2 authors, each with 2 papers |
| **Verify** | Author A gets exactly 2 papers; Author B gets exactly 2 papers |

| TC-PAPER-07 | GET /papers?status=DRAFT filters correctly |

| TC-PAPER-08 | GET /papers/:id → 200 with full paper including authors and versions |

| TC-PAPER-09 | GET /papers/:id for another author's paper → 403 PAPER_ACCESS_DENIED |

| TC-PAPER-10 | PATCH /papers/:id with valid data → 200 updated paper |

| TC-PAPER-11 | PATCH /papers/:id on SUBMITTED paper → 409 PAPER_STATUS_CONFLICT |

| TC-PAPER-12 | DELETE /papers/:id on DRAFT paper → 200 |

| TC-PAPER-13 | DELETE /papers/:id on SUBMITTED paper → 409 PAPER_STATUS_CONFLICT |

| TC-PAPER-14 | DELETE /papers/:id for another author's paper → 403 |

---

### 4.3 Co-Author Management

**File:** `apps/api/src/modules/papers/__tests__/paper-authors.integration.test.ts`

| TC-AUTH-01 | POST /papers/:id/authors with valid data → 201 Created |

| TC-AUTH-02 | POST /papers/:id/authors with duplicate email → 409 DUPLICATE_AUTHOR_EMAIL |

| TC-AUTH-03 | POST /papers/:id/authors with occupied `authorOrder` → 409 AUTHOR_ORDER_CONFLICT |

| TC-AUTH-04 | POST /papers/:id/authors with second `isCorresponding: true` → 409 CORRESPONDING_AUTHOR_CONFLICT |

| TC-AUTH-05 | POST /papers/:id/authors on SUBMITTED paper → 409 PAPER_STATUS_CONFLICT |

| TC-AUTH-06 | GET /papers/:id/authors returns list sorted by `authorOrder ASC` |

| TC-AUTH-07 | PATCH /papers/:id/authors/:aid updates author fields |

| TC-AUTH-08 | DELETE /papers/:id/authors/:aid removes author |

| TC-AUTH-09 | PATCH /papers/:id/authors/:aid/set-corresponding clears previous, sets new |
|---|---|
| **Setup** | Paper with 2 authors; Author 1 is corresponding |
| **Action** | Set Author 2 as corresponding |
| **Verify** | Author 1 `isCorresponding = false`; Author 2 `isCorresponding = true` |

| TC-AUTH-10 | External co-author (no account, `userId = null`) is accepted |
|---|---|
| **Input** | Valid author data, email that does NOT match any User in DB |
| **Verify** | PaperAuthor created with `userId = null` |

| TC-AUTH-11 | Linked co-author (account exists) auto-links `userId` |
|---|---|
| **Input** | Valid author data, email matches existing AUTHOR user |
| **Verify** | PaperAuthor created with `userId = existingUser.id` |

---

### 4.4 Manuscript File Upload

**File:** `apps/api/src/modules/papers/__tests__/paper-files.integration.test.ts`

| TC-FILE-01 | POST /papers/:id/files with valid PDF → 201 Created |
|---|---|
| **Verify** | PaperVersion record created with correct `fileSizeBytes`, non-null `fileChecksum` |

| TC-FILE-02 | POST /papers/:id/files with valid DOCX → 201 Created |

| TC-FILE-03 | POST /papers/:id/files with oversized file (> 25 MB) → 400 FILE_TOO_LARGE |

| TC-FILE-04 | POST /papers/:id/files with executable renamed to .pdf → 400 INVALID_FILE_TYPE |
|---|---|
| **Input** | Buffer with `MZ` (PE) magic bytes, `Content-Type: application/pdf`, filename `paper.pdf` |
| **Verify** | Rejected before writing to disk |

| TC-FILE-05 | POST /papers/:id/files with JPEG renamed to .docx → 400 INVALID_FILE_TYPE |

| TC-FILE-06 | POST /papers/:id/files on SUBMITTED paper → 409 PAPER_STATUS_CONFLICT |

| TC-FILE-07 | GET /papers/:id/versions returns list sorted by versionNumber |

| TC-FILE-08 | Authorized download — AUTHOR downloads own manuscript |
|---|---|
| **Verify** | 200 OK, response is binary stream, `Content-Disposition` header set |

| TC-FILE-09 | Unauthorized download — AUTHOR downloads other author's manuscript → 403 DOWNLOAD_ACCESS_DENIED |

| TC-FILE-10 | ADMIN downloads manuscript → 200 OK (original, not blinded) |

| TC-FILE-11 | EVALUATOR without assignment downloads manuscript → 403 DOWNLOAD_ACCESS_DENIED |

| TC-FILE-12 | Download generates AuditLog entry |

| TC-FILE-13 | Uploaded file checksum is non-null and correct SHA-256 format |
|---|---|
| **Verify** | `fileChecksum` matches SHA-256 hex of uploaded buffer |

---

### 4.5 Pre-Submission Validation

**File:** `apps/api/src/modules/papers/__tests__/paper-submit.integration.test.ts`

| TC-VAL-01 | GET /papers/:id/validate for complete ready draft → isReadyToSubmit: true |
|---|---|
| **Setup** | Draft with title, abstract, subject, keywords, 1 corresponding author, 1 version |
| **Verify** | All check flags true, `blockers = []` |

| TC-VAL-02 | GET /papers/:id/validate for draft missing corresponding author → isReadyToSubmit: false |
|---|---|
| **Verify** | `checks.hasCorrespondingAuthor: false`, appropriate blocker message |

| TC-VAL-03 | GET /papers/:id/validate for draft missing manuscript file |
|---|---|
| **Verify** | `checks.hasManuscriptFile: false`, appropriate blocker message |

---

### 4.6 Paper Submission

| TC-SUB-01 | POST /papers/:id/submit — full happy path |
|---|---|
| **Setup** | Draft with title, abstract, subject, keywords, corresponding author, v1 manuscript |
| **Action** | POST /papers/:id/submit |
| **Verify** | Paper status = SUBMITTED, `submittedAt` set, AuditLog entry with `PAPER_SUBMITTED`, author notification created, admin notifications created |

| TC-SUB-02 | POST /papers/:id/submit twice → 409 SUBMISSION_ALREADY_SUBMITTED |

| TC-SUB-03 | POST /papers/:id/submit without corresponding author → 422 NO_CORRESPONDING_AUTHOR |

| TC-SUB-04 | POST /papers/:id/submit without manuscript file → 422 NO_MANUSCRIPT_UPLOADED |

| TC-SUB-05 | POST /papers/:id/submit for another author's paper → 403 |

| TC-SUB-06 | POST /papers/:id/submit — paper metadata is locked after submission |
|---|---|
| **Action** | Attempt PATCH /papers/:id after submission |
| **Verify** | 409 PAPER_STATUS_CONFLICT |

---

### 4.7 Paper Code Concurrency (Integration)

**File:** `apps/api/src/modules/papers/__tests__/paper-code.integration.test.ts`

| TC-CONC-01 | Concurrent paper creation — no duplicate paper codes |
|---|---|
| **Setup** | Dispatch 20 concurrent `POST /papers` requests from the same author |
| **Verify** | All 20 papers created with unique paper codes. Zero 409/500 responses. All codes follow `JRN-YYYY-NNNN` format. No code gaps that would indicate a race. |

> [!NOTE]
> This test must run against `journal_test_db` with real PostgreSQL advisory locks. It cannot be meaningfully tested with a mocked DB.

---

### 4.8 Authorization Boundary Matrix

**File:** `apps/api/src/modules/papers/__tests__/paper-authorization.integration.test.ts`

This test suite verifies that all 7 Phase 4 endpoint groups enforce role boundaries correctly.

| Endpoint Group | AUTHOR (owner) | AUTHOR (non-owner) | EVALUATOR | ADMIN |
|---|---|---|---|---|
| `POST /author/profile` | — | — | 403 | 403 |
| `GET /author/profile` | 200 | — | 403 | 403 |
| `POST /papers` | 201 | — | 403 | 403 |
| `GET /papers` | 200 (own only) | — | 403 | 403 |
| `GET /papers/:id` | 200 | 403 | 403 | 200* |
| `PATCH /papers/:id` | 200 | 403 | 403 | 403 |
| `DELETE /papers/:id` | 200 | 403 | 403 | 403 |
| `POST /papers/:id/authors` | 201 | 403 | 403 | 403 |
| `POST /papers/:id/files` | 201 | 403 | 403 | 403 |
| `GET .../download` | 200 (original) | 403 | 403 (no assignment) | 200 (original) |
| `POST /papers/:id/submit` | 200 | 403 | 403 | 403 |

> *Admin `GET /papers/:id` access is a Phase 5 feature — in Phase 4, treat as 403 unless specifically added.

---

## 5. Frontend Component Tests

**Testing framework:** Vitest + React Testing Library + MSW (Mock Service Worker) for API mocking

**File location:** `apps/web/src/components/papers/__tests__/`

### 5.1 PaperMetadataForm

| TC-FE-01 | Submit button disabled when required fields empty |
| TC-FE-02 | Title field shows error when < 10 characters |
| TC-FE-03 | Keywords tag input adds and removes tags |
| TC-FE-04 | Maximum 10 keywords enforced — 11th keyword rejected |
| TC-FE-05 | Form submits correct payload structure |

### 5.2 CoAuthorEditor

| TC-FE-06 | Author list renders in correct `authorOrder` sequence |
| TC-FE-07 | Add author form validates required fields before submit |
| TC-FE-08 | Invalid ORCID format shows inline field error |
| TC-FE-09 | Remove author button triggers confirmation prompt |
| TC-FE-10 | Corresponding author badge shown for `isCorresponding = true` |
| TC-FE-11 | API error `DUPLICATE_AUTHOR_EMAIL` shows inline email field error |

### 5.3 ManuscriptUpload

| TC-FE-12 | File picker rejects non-PDF/DOCX files at the browser level (accept attribute) |
| TC-FE-13 | Upload progress bar visible during upload |
| TC-FE-14 | Uploaded file shows version number and size |
| TC-FE-15 | API error `INVALID_FILE_TYPE` shows user-readable error message |
| TC-FE-16 | API error `FILE_TOO_LARGE` shows file size limit message |

### 5.4 SubmissionValidationPanel

| TC-FE-17 | All green checks → Submit button enabled |
| TC-FE-18 | Missing corresponding author check → Submit button disabled |
| TC-FE-19 | Missing manuscript check → Submit button disabled |
| TC-FE-20 | Blocker messages rendered for each failing check |

### 5.5 PaperStatusBadge

| TC-FE-21 | DRAFT renders with neutral/grey color |
| TC-FE-22 | SUBMITTED renders with blue color |
| TC-FE-23 | ACCEPTED renders with green color |
| TC-FE-24 | REJECTED renders with red color |
| TC-FE-25 | REVISION_REQUIRED renders with amber/orange color |

### 5.6 AuthorDashboardPage (Updated)

| TC-FE-26 | Active Submissions metric displays correct count from API |
| TC-FE-27 | Submit New Manuscript button disabled when email unverified |
| TC-FE-28 | Paper list renders PaperCard for each submission |
| TC-FE-29 | Empty state displayed when no submissions exist |

---

## 6. Regression Test Requirements

Before Phase 4 is considered complete, the full Phase 3F test suite must continue to pass:

| Suite | Expected Pass Count |
|---|---|
| `apps/api` backend tests | ≥ 111 (Phase 3F baseline) |
| `apps/web` frontend tests | ≥ 13 (Phase 3F baseline) |
| **Phase 4 new backend tests** | ≥ 60 |
| **Phase 4 new frontend tests** | ≥ 29 |
| **Total target** | ≥ 213 |

> [!IMPORTANT]
> Phase 3F tests must pass with **zero regressions**. If any existing tests fail after Phase 4 implementation, those failures must be fixed before proceeding.

---

## 7. Test Execution Commands

```bash
# Run all backend tests
cd apps/api && npm test

# Run only Phase 4 backend tests
cd apps/api && npm test -- --reporter=verbose papers author

# Run all frontend tests
cd apps/web && npm test

# Run only Phase 4 frontend component tests
cd apps/web && npm test -- --reporter=verbose papers

# Run full test suite from project root
npm test --workspaces
```

---

## 8. Test Data Requirements

### 8.1 Standard Test Users (from Phase 3F, reuse existing factory)

| Role | Fixture | Email Verified |
|---|---|---|
| Author A (primary) | `createTestUser({ role: AUTHOR })` | Yes |
| Author B (non-owner) | `createTestUser({ role: AUTHOR })` | Yes |
| Author C (unverified) | `createTestUser({ role: AUTHOR, isEmailVerified: false })` | No |
| Evaluator | `createTestUser({ role: EVALUATOR })` | Yes |
| Admin | `createTestAdmin()` | Yes |

### 8.2 Test File Buffers

```typescript
// Generate test file buffers
const validPdfBuffer = Buffer.concat([
  Buffer.from([0x25, 0x50, 0x44, 0x46]), // %PDF magic
  Buffer.alloc(1000, 0x00)                // filler bytes
]);

const validDocxBuffer = Buffer.concat([
  Buffer.from([0x50, 0x4B, 0x03, 0x04]), // PK magic
  Buffer.alloc(1000, 0x00)
]);

const invalidExeBuffer = Buffer.concat([
  Buffer.from([0x4D, 0x5A]),              // MZ (Windows PE)
  Buffer.alloc(1000, 0x00)
]);

const oversizedBuffer = Buffer.alloc(26_000_000, 0x00); // 26 MB > 25 MB limit
```

---

## 9. Audit Log Verification

For every test that triggers a state change, verify:

```typescript
// After submission
const auditLog = await prisma.auditLog.findFirst({
  where: {
    action: 'PAPER_SUBMITTED',
    entityType: 'Paper',
    entityId: paper.id,
  },
  orderBy: { createdAt: 'desc' }
});
expect(auditLog).toBeTruthy();
expect(auditLog.userId).toBe(authorUser.id);
expect(auditLog.userRole).toBe('AUTHOR');
expect(auditLog.details).toMatchObject({
  paperCode: expect.stringMatching(/^JRN-\d{4}-\d{4}$/),
  title: expect.any(String),
});
```

---

## 10. Test Coverage Targets

| Module | Target Line Coverage |
|---|---|
| `paper-code.service.ts` | ≥ 95% |
| `papers.service.ts` | ≥ 90% |
| `paper-authors.service.ts` | ≥ 90% |
| `paper-versions.service.ts` | ≥ 85% |
| `papers.repository.ts` | ≥ 80% (via integration) |
| `papers.controller.ts` | ≥ 80% (via integration) |
| File validation logic | 100% (critical security path) |
| Authorization matrix | 100% (all role boundaries) |

> [!TIP]
> Prioritize coverage of security-critical paths (authorization matrix, file validation, paper code uniqueness) over internal utility functions. 100% coverage of these paths is non-negotiable.

