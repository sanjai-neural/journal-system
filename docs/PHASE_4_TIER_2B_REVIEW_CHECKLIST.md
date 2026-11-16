# Phase 4 Tier 2B — Implementation Audit Checklist
# Manuscript Submission Engine

> **Document Version:** 1.0.0  
> **Status:** OFFICIAL AUDIT CHECKLIST  
> **Milestone:** Phase 4 — Manuscript Submission Engine  
> **Review Stage:** Tier 2B — Implementation Review  
> **Audit Date:** November 13, 2026  
> **Evaluation Outcome:** **FAILED — IMPLEMENTATION NOT INITIATED**

---

## 1. Compliance Legend

- ✅ **PASSED:** Fully implemented, verified in source code, conforms to architectural specifications.
- ⚠️ **PARTIAL / WARNING:** Implemented but contains gaps, architectural deviations, or limitations.
- ❌ **FAILED / NOT IMPLEMENTED:** Completely absent from the codebase or non-functional.
- ⏸️ **DEFERRED:** Explicitly scheduled for a subsequent phase (e.g. Phase 5).

---

## 2. Requirement-by-Requirement Checklist

### 2.1 Backend Architecture & Module Structure

| Req ID | Requirement | Target File / Location | Status | Evidence / Observation |
|---|---|---|---|---|
| **ARCH-01** | Modular Monolith directory structure for papers | `apps/api/src/modules/papers/` | ❌ NOT IMPLEMENTED | Directory does not exist. Only `apps/api/src/modules/auth` exists. |
| **ARCH-02** | Layered architecture (Routes → Controller → Service → Repository) | `apps/api/src/modules/papers/` | ❌ NOT IMPLEMENTED | Zero layered files authored for papers domain. |
| **ARCH-03** | Express Route mounting for `/api/v1/papers` | `apps/api/src/routes/index.ts` | ❌ NOT IMPLEMENTED | Only `/health`, `/auth`, `/admin` are mounted in router. |
| **ARCH-04** | Modular directory structure for author profile | `apps/api/src/modules/author/` | ❌ NOT IMPLEMENTED | Directory does not exist. |
| **ARCH-05** | Express Route mounting for `/api/v1/author` | `apps/api/src/routes/index.ts` | ❌ NOT IMPLEMENTED | Route `/author` is not registered. |
| **ARCH-06** | Shared TypeScript domain types for papers | `packages/shared-types/src/papers.ts` | ❌ NOT IMPLEMENTED | No paper types exported from `@journal/shared-types`. |

---

### 2.2 Author Profile Module

| Req ID | Requirement | API Route | Status | Evidence / Observation |
|---|---|---|---|---|
| **PROF-01** | Author profile retrieval endpoint | `GET /api/v1/author/profile` | ❌ NOT IMPLEMENTED | Route returns 404. No controller or service written. |
| **PROF-02** | Author profile update endpoint (PATCH) | `PATCH /api/v1/author/profile` | ❌ NOT IMPLEMENTED | Route returns 404. No Zod update schema written. |
| **PROF-03** | User-to-AuthorProfile relationship query | `apps/api/src/modules/author/author.repository.ts` | ❌ NOT IMPLEMENTED | Repository does not exist. |
| **PROF-04** | Role authorization: AUTHOR role only | Middleware stack | ❌ NOT IMPLEMENTED | Endpoint not implemented. |
| **PROF-05** | Ownership validation on profile | Service layer | ❌ NOT IMPLEMENTED | Service not implemented. |

---

### 2.3 Manuscript Drafts Management

| Req ID | Requirement | API Route | Status | Evidence / Observation |
|---|---|---|---|---|
| **DRAFT-01** | Create paper draft endpoint | `POST /api/v1/papers` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **DRAFT-02** | Metadata validation (title, abstract, category, keywords) | `validations/create-paper.schema.ts` | ❌ NOT IMPLEMENTED | Zod schema does not exist. |
| **DRAFT-03** | Default status set to `DRAFT` | `papers.repository.ts` | ❌ NOT IMPLEMENTED | Repository does not exist. |
| **DRAFT-04** | Account owner set to `submittingUserId` | `papers.repository.ts` | ❌ NOT IMPLEMENTED | Repository does not exist. |
| **DRAFT-05** | List author's papers endpoint | `GET /api/v1/papers` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **DRAFT-06** | Paper status query filter | `GET /api/v1/papers?status=DRAFT` | ❌ NOT IMPLEMENTED | Query handler does not exist. |
| **DRAFT-07** | Get single paper details endpoint | `GET /api/v1/papers/:id` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **DRAFT-08** | Edit draft metadata endpoint | `PATCH /api/v1/papers/:id` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **DRAFT-09** | Enforce `DRAFT` status guard on edit | Service layer assertion | ❌ NOT IMPLEMENTED | Assertion logic not implemented. |
| **DRAFT-10** | Ownership enforcement (`submittingUserId === req.user.id`) | Service layer assertion | ❌ NOT IMPLEMENTED | Assertion logic not implemented. |
| **DRAFT-11** | Delete draft endpoint | `DELETE /api/v1/papers/:id` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **DRAFT-12** | Enforce `DRAFT` status guard on delete | Service layer assertion | ❌ NOT IMPLEMENTED | Assertion logic not implemented. |

---

### 2.4 Co-Author Management

| Req ID | Requirement | API Route / Location | Status | Evidence / Observation |
|---|---|---|---|---|
| **COAUTH-01** | List co-authors endpoint | `GET /api/v1/papers/:id/authors` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **COAUTH-02** | Ordered author roster (`authorOrder ASC`) | Service / Repository | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-03** | Add co-author endpoint | `POST /api/v1/papers/:id/authors` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **COAUTH-04** | External co-authors without account (`userId = null`) | `paper-authors.repository.ts` | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-05** | Linked co-authors (match email to User account) | `paper-authors.service.ts` | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-06** | Duplicate author email validation | `paper-authors.service.ts` | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-07** | Author order conflict detection | `paper-authors.service.ts` | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-08** | Single corresponding author invariant | Service layer validation | ❌ NOT IMPLEMENTED | Not implemented. |
| **COAUTH-09** | Update co-author endpoint | `PATCH /api/v1/papers/:id/authors/:aid` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **COAUTH-10** | Remove co-author endpoint | `DELETE /api/v1/papers/:id/authors/:aid` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **COAUTH-11** | Set corresponding author endpoint | `PATCH .../set-corresponding` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **COAUTH-12** | Separation of `submittingUserId` from `PaperAuthor` | Data architecture | ✅ PASSED | Invariant confirmed in Prisma schema design. |

---

### 2.5 Private File Storage & Manuscript Management

| Req ID | Requirement | API Route / Location | Status | Evidence / Observation |
|---|---|---|---|---|
| **FILE-01** | File upload dependencies installed | `apps/api/package.json` | ❌ NOT IMPLEMENTED | Missing `multer`, `file-type`, `pdf-lib`, `jszip`, `uuid`. |
| **FILE-02** | Multer memory storage middleware | `middlewares/manuscript-upload.middleware.ts` | ❌ NOT IMPLEMENTED | Middleware does not exist. |
| **FILE-03** | Magic byte MIME type verification | Service layer (`file-type` / byte inspect) | ❌ NOT IMPLEMENTED | Magic byte inspection logic does not exist. |
| **FILE-04** | File size limit enforcement (25 MB) | Multer config & error handler | ❌ NOT IMPLEMENTED | Limit handling not implemented. |
| **FILE-05** | Server-generated UUID storage keys | Storage service | ❌ NOT IMPLEMENTED | Key generation logic does not exist. |
| **FILE-06** | Storage directory outside web root | `storage/manuscripts/` | ⚠️ PARTIAL | Directory exists on filesystem with `.gitkeep`, but no write logic exists. |
| **FILE-07** | Path traversal prevention | Filename sanitization | ❌ NOT IMPLEMENTED | Sanitization logic not implemented. |
| **FILE-08** | Upload manuscript file endpoint | `POST /api/v1/papers/:id/files` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **FILE-09** | Blinded copy generation (strip metadata) | File processing service | ❌ NOT IMPLEMENTED | Stripping logic not implemented. |
| **FILE-10** | SHA-256 checksum computation | Storage service | ❌ NOT IMPLEMENTED | Checksum computation not implemented. |
| **FILE-11** | List manuscript versions endpoint | `GET /api/v1/papers/:id/versions` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **FILE-12** | Authenticated streaming download endpoint | `GET .../download` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **FILE-13** | Download authorization matrix (Original vs Blinded) | Download controller | ❌ NOT IMPLEMENTED | Controller not implemented. |
| **FILE-14** | Orphaned file cleanup on transaction failure | File service catch block | ❌ NOT IMPLEMENTED | Cleanup logic not implemented. |

---

### 2.6 Paper Code Generation

| Req ID | Requirement | Implementation Target | Status | Evidence / Observation |
|---|---|---|---|---|
| **CODE-01** | Format `JRN-YYYY-NNNN` | `paper-code.service.ts` | ❌ NOT IMPLEMENTED | Service does not exist. |
| **CODE-02** | PostgreSQL advisory lock concurrency protection | `pg_advisory_xact_lock` | ❌ NOT IMPLEMENTED | Concurrency lock logic not implemented. |
| **CODE-03** | Yearly sequence reset (Year-boundary behavior) | Service query | ❌ NOT IMPLEMENTED | Not implemented. |
| **CODE-04** | Sequence exhaustion handling (> 9999) | Service exception handler | ❌ NOT IMPLEMENTED | Not implemented. |
| **CODE-05** | Database `@unique` constraint on `paperCode` | `schema.prisma` | ✅ PASSED | Present in Prisma schema (`paperCode String @unique`). |

---

### 2.7 Manuscript Submission Workflow

| Req ID | Requirement | API Route / Location | Status | Evidence / Observation |
|---|---|---|---|---|
| **SUB-01** | Pre-submission validation endpoint | `GET /api/v1/papers/:id/validate` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **SUB-02** | Validation checklist execution (title, authors, files, email) | Service layer | ❌ NOT IMPLEMENTED | Checklist logic does not exist. |
| **SUB-03** | Submit manuscript endpoint | `POST /api/v1/papers/:id/submit` | ❌ NOT IMPLEMENTED | Route returns 404. |
| **SUB-04** | Atomic submission transaction (`prisma.$transaction`) | Repository / Service | ❌ NOT IMPLEMENTED | Transaction logic not implemented. |
| **SUB-05** | Row-level locking (`SELECT FOR UPDATE`) | Repository query | ❌ NOT IMPLEMENTED | Row lock logic not implemented. |
| **SUB-06** | Duplicate submission rejection (`409 Conflict`) | Status guard | ❌ NOT IMPLEMENTED | Status guard not implemented. |
| **SUB-07** | FSM status transition: `DRAFT → SUBMITTED` | Transaction update | ❌ NOT IMPLEMENTED | Transition logic not implemented. |
| **SUB-08** | Record `submittedAt` timestamp | Transaction update | ❌ NOT IMPLEMENTED | Not implemented. |
| **SUB-09** | System `AuditLog` entry created (`PAPER_SUBMITTED`) | Transaction insert | ❌ NOT IMPLEMENTED | Audit logging not implemented. |
| **SUB-10** | In-app `Notification` generated for author and admins | Transaction insert | ❌ NOT IMPLEMENTED | Notification creation not implemented. |

---

### 2.8 Immutable Manuscript Versions

| Req ID | Requirement | Implementation Target | Status | Evidence / Observation |
|---|---|---|---|---|
| **VER-01** | Version number generation (`versionNumber Int`) | Repository logic | ❌ NOT IMPLEMENTED | Not implemented. |
| **VER-02** | Version immutability (`isLocked = true`) | Schema & Service | ⚠️ PARTIAL | Schema default exists, but no version records are created. |
| **VER-03** | Composite unique constraint `(paperId, versionNumber)` | `schema.prisma` | ✅ PASSED | Verified in Prisma schema. |
| **VER-04** | Prevention of version updates after submission | FSM & DB Triggers | ⚠️ PARTIAL | DB trigger exists from Phase 2B, but runtime integration untested. |

---

### 2.9 Frontend Author Portal & Submission Wizard

| Req ID | Requirement | Component / Page | Status | Evidence / Observation |
|---|---|---|---|---|
| **FE-01** | Frontend form dependencies installed | `apps/web/package.json` | ❌ NOT IMPLEMENTED | Missing `react-hook-form`, `@hookform/resolvers`. |
| **FE-02** | Author Dashboard live metrics | `AuthorDashboardPage.tsx` | ❌ NOT IMPLEMENTED | Hardcoded zeroes (`0`) rendered in all 4 metric cards. |
| **FE-03** | Author Dashboard paper list | `AuthorDashboardPage.tsx` | ❌ NOT IMPLEMENTED | Displays static empty state; no query or table. |
| **FE-04** | Submit New Manuscript button navigation | `AuthorDashboardPage.tsx` | ❌ NOT IMPLEMENTED | Button lacks `onClick` handler or router link. |
| **FE-05** | Multi-step Submission Wizard container | `SubmissionWizard.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-06** | Step 1: Paper Metadata Form | `PaperMetadataForm.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-07** | Step 2: Co-Author Editor Roster | `CoAuthorEditor.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-08** | Step 3: Manuscript Upload component | `ManuscriptUpload.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-09** | Step 4: Submission Validation Panel | `SubmissionValidationPanel.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-10** | Paper status badge component | `PaperStatusBadge.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-11** | Submission list item card | `PaperCard.tsx` | ❌ NOT IMPLEMENTED | Component does not exist. |
| **FE-12** | New Paper submission page | `pages/papers/NewPaperPage.tsx` | ❌ NOT IMPLEMENTED | Page does not exist. |
| **FE-13** | Paper detail / tracking page | `pages/papers/PaperDetailPage.tsx` | ❌ NOT IMPLEMENTED | Page does not exist. |
| **FE-14** | Submissions list page | `pages/papers/PaperListPage.tsx` | ❌ NOT IMPLEMENTED | Page does not exist. |
| **FE-15** | TanStack Query paper hooks | `hooks/usePapers.ts` | ❌ NOT IMPLEMENTED | Hook does not exist. |
| **FE-16** | Typed Paper API client service | `services/papers.api.ts` | ❌ NOT IMPLEMENTED | Service does not exist. |
| **FE-17** | Application router registration | `apps/web/src/App.tsx` | ❌ NOT IMPLEMENTED | Routes `/author/papers/*` not registered. |

---

### 2.10 Automated Testing & Verification

| Req ID | Requirement | Test Suite / Location | Status | Evidence / Observation |
|---|---|---|---|---|
| **TEST-01** | PaperCodeService unit tests (format, pad, exhaustion) | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-02** | Magic byte validation unit tests (PDF, DOCX, spoofing) | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-03** | PapersService business logic unit tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-04** | Author profile integration tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-05** | Paper CRUD & ownership integration tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-06** | Co-author roster & ordering integration tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-07** | File upload & size limit integration tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-08** | Authorized file download integration tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-09** | Paper submission happy path & atomicity tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-10** | Paper code concurrency integration tests (20 concurrent requests) | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-11** | Full role authorization boundary matrix tests | `apps/api/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-12** | Frontend component & wizard unit tests | `apps/web/tests/` | ❌ NOT IMPLEMENTED | 0 tests authored. |
| **TEST-13** | Regression verification: Phase 3F tests pass | Vitest test runners | ⚠️ PARTIAL | Frontend 13 tests pass. Backend tests blocked by sandbox socket isolation. |
| **TEST-14** | Code formatting check | `npm run format:check` | ❌ FAILED | 32 unformatted files detected. |
| **TEST-15** | Linter verification | `npm run lint` | ⚠️ WARNING | Placeholder `echo` scripts; genuine linter not executed. |

---

## 3. Audit Summary Statistics

| Category | Total Requirements | Passed | Partial / Warning | Failed / Not Implemented |
|---|---|---|---|---|
| **Backend Architecture** | 6 | 0 | 0 | 6 |
| **Author Profile Module** | 5 | 0 | 0 | 5 |
| **Manuscript Drafts** | 12 | 0 | 0 | 12 |
| **Co-Author Management** | 12 | 1 | 0 | 11 |
| **Private File Storage** | 14 | 0 | 1 | 13 |
| **Paper Code Generation** | 5 | 1 | 0 | 4 |
| **Manuscript Submission** | 10 | 0 | 0 | 10 |
| **Immutable Versions** | 4 | 1 | 2 | 1 |
| **Frontend Author Portal** | 17 | 0 | 0 | 17 |
| **Automated Testing** | 15 | 0 | 2 | 13 |
| **TOTAL** | **100** | **3 (3%)** | **5 (5%)** | **92 (92%)** |

---

## 4. Auditor Conclusion

Out of 100 concrete Phase 4 implementation requirements across backend, frontend, security, and verification, **only 3 requirements (Prisma schema structures pre-existing from Phase 2B) pass.**

**92 requirements are completely un-implemented.**

Phase 4 Tier 2B cannot be approved. The development must proceed with the sequential implementation outlined in the consolidated correction plan.

