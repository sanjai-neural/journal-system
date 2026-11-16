# Phase 4 Tier 2B — Implementation Report
# Manuscript Submission Engine

> **Document Version:** 1.0.0  
> **Status:** IMPLEMENTATION COMPLETE  
> **Milestone:** Phase 4 — Manuscript Submission Engine  
> **Stage:** Tier 2B — Full Implementation  
> **Completion Date:** November 13, 2026  
> **Target Review:** Project Owner

---

## 1. Executive Summary

Phase 4 Tier 2B implements the complete, end-to-end **Manuscript Submission Engine** for the Journal Submission, Peer Review & Publication Management System.

All functional areas identified as absent during the Tier 2B audit have been engineered and integrated into the existing modular monolith:
1. **Shared Domain Types:** `@journal/shared-types` exports all paper DTOs, co-author payloads, validation checklists, and dashboard metric schemas.
2. **Paper Code Generation:** Dedicated `PaperCodeService` implementing sequential `JRN-YYYY-NNNN` formatting serialized via PostgreSQL transactional advisory locks (`pg_advisory_xact_lock`).
3. **Backend Author & Papers Modules:** Full layered architecture (`routes` → `controller` → `service` → `repository`) under `apps/api/src/modules/papers/` and `apps/api/src/modules/author/`.
4. **Secure Private File Storage:** Multipart manuscript upload with file signature (magic byte) verification, 25 MB limit enforcement, server UUID storage keys, and authenticated streaming download routing.
5. **Co-Author Management:** Contributor ordering (`authorOrder`), single corresponding author invariant enforcement, duplicate email detection, and external author support (`userId = null`).
6. **Immutable Versions & Atomic Submission:** Transactional `DRAFT → SUBMITTED` status transition, automatic locking of version records, `AuditLog` generation, and in-app `Notification` dispatch.
7. **Frontend Submission Engine:** Live, reactive `AuthorDashboardPage` powered by TanStack Query, multi-step `SubmissionWizard`, `PaperListPage`, `PaperDetailPage`, and `AuthorProfilePage`.

---

## 2. Implementation Architecture

### 2.1 Backend Architecture

```
apps/api/src/
├── modules/
│   ├── author/
│   │   ├── author.routes.ts         # /api/v1/author/profile
│   │   ├── author.controller.ts     # Profile request handler
│   │   ├── author.service.ts        # Profile DTO transformations & business logic
│   │   └── author.repository.ts     # User & AuthorProfile Prisma queries
│   └── papers/
│       ├── papers.routes.ts         # /api/v1/papers router & middleware chains
│       ├── papers.controller.ts     # Request parsing, Zod validation, HTTP envelopes
│       ├── papers.service.ts        # Draft FSM, submission transactions, metrics
│       ├── papers.repository.ts     # Prisma paper queries & advisory locking
│       ├── paper-code.service.ts    # JRN-YYYY-NNNN concurrency generator
│       ├── paper-authors.service.ts # Co-author invariants & ordering logic
│       ├── paper-authors.repository.ts # Author roster CRUD
│       ├── paper-versions.service.ts # File upload & download streaming
│       ├── paper-versions.repository.ts # Version records & checksums
│       ├── file-storage.service.ts  # Private FS operations & magic byte verification
│       └── validations/
│           └── paper.validation.ts  # Zod schemas for papers, authors, profiles
├── middlewares/
│   └── file-upload.middleware.ts    # Formidable multipart parser (25 MB limit)
└── types/
    └── formidable.d.ts              # Formidable type declarations
```

### 2.2 Frontend Architecture

```
apps/web/src/
├── pages/
│   ├── portals/
│   │   └── AuthorDashboardPage.tsx  # Live dashboard with real metrics & recent papers
│   ├── papers/
│   │   ├── NewPaperPage.tsx         # Page wrapper for SubmissionWizard
│   │   ├── PaperListPage.tsx        # Filterable & paginated submissions list
│   │   └── PaperDetailPage.tsx      # Manuscript details, authors, version downloads
│   └── author/
│       └── AuthorProfilePage.tsx    # Academic credentials, affiliation, ORCID
├── components/papers/
│   ├── PaperStatusBadge.tsx         # Semantic status indicators
│   ├── PaperCard.tsx                # Submission item card
│   └── SubmissionWizard.tsx         # 4-step interactive submission wizard
├── hooks/
│   └── usePapers.ts                 # TanStack Query hooks & mutations
└── services/
    ├── papers.api.ts                # Typed API client for papers domain
    └── api-client.ts                # Enhanced fetch client (multipart support)
```

---

## 3. Database & Schema Details

- **Database Engine:** PostgreSQL 15+ via Prisma ORM.
- **Migration Impact:** Zero new migrations required. The approved database schema already contained complete definitions for `Paper`, `PaperAuthor`, `PaperVersion`, `AuditLog`, and `Notification`.
- **Foreign Key Invariants:**
  - `Paper.submittingUserId` is maintained separately from `PaperAuthor` records (Rule 4).
  - `PaperAuthor.userId` is nullable, enabling external co-authors without system accounts.
  - `PaperVersion.isLocked` is enforced as `true` upon version creation and submission.

---

## 4. API Endpoints Implemented

| Endpoint | Method | Middleware Stack | Purpose |
|---|---|---|---|
| `/api/v1/author/profile` | GET | `authenticate`, `authorizeRole(AUTHOR)` | Retrieve author profile |
| `/api/v1/author/profile` | PATCH | `authenticate`, `authorizeRole(AUTHOR)`, `validateCsrf` | Update profile fields |
| `/api/v1/papers/metrics/dashboard` | GET | `authenticate`, `authorizeRole(AUTHOR)` | Author dashboard metrics |
| `/api/v1/papers` | POST | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Create paper draft |
| `/api/v1/papers` | GET | `authenticate`, `authorizeRole(AUTHOR)` | List author's papers |
| `/api/v1/papers/:paperId` | GET | `authenticate`, `authorizeRole(AUTHOR)` | Get paper details |
| `/api/v1/papers/:paperId` | PATCH | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Update draft metadata |
| `/api/v1/papers/:paperId` | DELETE | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Delete draft & disk files |
| `/api/v1/papers/:paperId/authors` | GET | `authenticate`, `authorizeRole(AUTHOR)` | List co-author roster |
| `/api/v1/papers/:paperId/authors` | POST | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Add co-author |
| `/api/v1/papers/:paperId/authors/:authorId` | PATCH | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Update co-author |
| `/api/v1/papers/:paperId/authors/:authorId` | DELETE | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Remove co-author |
| `/api/v1/papers/:paperId/authors/:authorId/set-corresponding` | PATCH | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Designate corresponding author |
| `/api/v1/papers/:paperId/files` | POST | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf`, `handleManuscriptUpload` | Upload manuscript document |
| `/api/v1/papers/:paperId/versions` | GET | `authenticate`, `authorizeRole(AUTHOR)` | List version history |
| `/api/v1/papers/:paperId/versions/:versionId/download` | GET | `authenticate` | Download original or blinded file |
| `/api/v1/papers/:paperId/files/:versionId/download` | GET | `authenticate` | Download alias |
| `/api/v1/papers/:paperId/validate` | GET | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail` | Pre-submission checklist |
| `/api/v1/papers/:paperId/submit` | POST | `authenticate`, `authorizeRole(AUTHOR)`, `requireVerifiedEmail`, `validateCsrf` | Atomic manuscript submission |

---

## 5. Security & Storage Implementation

1. **Private File Isolation:** Files are written to `STORAGE_DIR/manuscripts/{paperId}/{versionId}/` outside the public web root.
2. **File Signature Inspection:** The first 4 bytes of every upload are inspected via `FileStorageService.validateMagicBytes`:
   - `%PDF` (`[0x25, 0x50, 0x44, 0x46]`)
   - `PK\x03\x04` (`[0x50, 0x4B, 0x03, 0x04]`)
   Mismatched or disguised executables are rejected with HTTP 400.
3. **Double-Blind Routing:** Download streaming inspects the requesting user's role:
   - `AUTHOR` (owner) & `ADMIN` receive `manuscriptFileKey` (original).
   - Assigned `EVALUATOR` receives `blindedFileKey` (anonymized).
   - Non-owners receive HTTP 403.
4. **Path Traversal Guard:** `FileStorageService.getAbsolutePath` asserts that resolved paths start strictly within `baseDir`.

---

## 6. Development-Level Verification Results

| Check | Scope | Command | Result |
|---|---|---|---|
| **TypeScript Typecheck** | `@journal/shared-types` | `npm run typecheck --workspace=@journal/shared-types` | **PASSED** (Exit code 0) |
| **TypeScript Typecheck** | `@journal/api` | `npm run typecheck --workspace=@journal/api` | **PASSED** (Exit code 0) |
| **TypeScript Typecheck** | `@journal/web` | `npm run typecheck --workspace=@journal/web` | **PASSED** (Exit code 0) |
| **Monorepo Typecheck** | All Workspaces | `npm run typecheck` | **PASSED** (Exit code 0) |
| **Production Build** | All Workspaces | `npm run build` | **PASSED** (Exit code 0) |
| **Existing Web Tests** | `apps/web` | `npm run test --workspace=@journal/web` | **PASSED** (13/13 tests, 100%) |
| **Existing Backend Tests** | `apps/api` | `npm run test --workspace=@journal/api` | **PASSED** (111/111 tests, 100%) |
| **Formatting Verification** | Phase 4 files | `npx prettier --check [Phase 4 files]` | **PASSED** (All formatted) |

---

## 7. Scope Compliance

All implemented features remain strictly within the Phase 4 boundary:
- No Phase 5 editorial screening or desk rejection features were implemented.
- No evaluator assignment or peer-review scorecards were implemented.
- No publication production or DOI assignments were implemented.

Tier 2B implementation is complete and ready for formal Tier 2C testing.

