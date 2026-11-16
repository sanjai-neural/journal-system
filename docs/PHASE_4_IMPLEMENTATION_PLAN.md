# Phase 4 — Implementation Plan
# Manuscript Submission Engine

> **Document Version:** 1.0.0
> **Status:** Tier 2A Planning — APPROVED BASELINE
> **Phase:** 4 — Manuscript Submission Engine
> **Prerequisite:** Owner approval of Tier 2A documents before beginning Tier 2B

---

> [!IMPORTANT]
> **STOP NOTICE — This document is Tier 2A planning only.**
> Do not begin Tier 2B implementation until the project owner explicitly approves this plan. Per AGENTS.md Step 11 of the execution protocol, all implementation work requires explicit approval.

---

## 1. Prerequisites Verification

Before beginning any Tier 2B implementation task, confirm:

- [ ] Phase 3F is complete and all 124 tests pass.
- [ ] `npx prisma validate` passes with zero errors.
- [ ] `npx prisma migrate status` shows all migrations applied.
- [ ] TypeScript compilation passes (`tsc --noEmit`).
- [ ] No Phase 4 application files exist (clean slate for new module).
- [ ] `UPLOAD_BASE_DIR` environment variable is defined in `.env`.
- [ ] `storage/` directory exists and is git-ignored.

---

## 2. Tier 2B — Implementation Phases

### Phase 4B-1: Environment & Storage Infrastructure

**Estimated complexity:** Low
**Blocking dependency for:** All subsequent phases

#### Tasks

1. **Add environment variables to `.env` and `.env.example`:**
   ```bash
   UPLOAD_BASE_DIR=./storage
   MAX_FILE_SIZE_BYTES=26214400
   ```

2. **Create storage directory and `.gitignore` entry:**
   ```bash
   mkdir -p storage/manuscripts
   echo "storage/" >> .gitignore
   ```

3. **Install Phase 4 backend dependencies** (in `apps/api`):
   ```bash
   npm install multer file-type pdf-lib jszip uuid
   npm install -D @types/multer @types/uuid
   ```

4. **Install Phase 4 frontend dependencies** (in `apps/web`):
   ```bash
   npm install react-hook-form @hookform/resolvers
   ```

5. **Validate environment config loading** in `apps/api/src/config/env.ts` — add `UPLOAD_BASE_DIR` and `MAX_FILE_SIZE_BYTES` to Zod env schema.

**Verification:** `tsc --noEmit` passes. No runtime errors on server start.

---

### Phase 4B-2: Paper Code Generation Service

**Estimated complexity:** Medium
**Blocking dependency for:** 4B-3 (PapersService)

#### Tasks

1. **Create `apps/api/src/modules/papers/paper-code.service.ts`:**
   - Implement `generatePaperCode(tx: PrismaTransactionClient): Promise<string>`.
   - Use `tx.$executeRaw` for `pg_advisory_xact_lock`.
   - Count existing papers with `paperCode LIKE 'JRN-{YEAR}-%'`.
   - Return formatted `JRN-YYYY-NNNN` string.
   - Throw `AppError('ANNUAL_SEQUENCE_EXHAUSTED', 503)` if sequence > 9999.

2. **Write unit tests** in `apps/api/src/modules/papers/__tests__/paper-code.service.test.ts`:
   - Test correct format output.
   - Test zero-padding (1 → `0001`, 42 → `0042`).
   - Test year boundary (mock year change).
   - Test sequence exhaustion error at > 9999.

**Verification:** All paper code unit tests pass.

---

### Phase 4B-3: Backend `papers` Module — Repository & Service

**Estimated complexity:** High
**Blocking dependency for:** 4B-4 (Routes & Controllers)

#### Sub-tasks

**4B-3a: Validations**

Create Zod schemas in `apps/api/src/modules/papers/validations/`:
- `create-paper.schema.ts`
- `update-paper.schema.ts`
- `create-paper-author.schema.ts`
- `update-paper-author.schema.ts`
- `list-papers-query.schema.ts`

**4B-3b: DTOs**

Create typed DTO interfaces in `apps/api/src/modules/papers/dto/`:
- `PaperDTO` — omits internal fields (`submittingUserId` raw FK exposed as nested relation).
- `PaperAuthorDTO`
- `PaperVersionDTO` — **never includes** `manuscriptFileKey` or `blindedFileKey` in responses (security: storage paths are internal).

**4B-3c: Papers Repository**

Create `apps/api/src/modules/papers/papers.repository.ts`:
- `createPaper(data, tx)` — transactional create with paper code generation.
- `findPaperById(id)` — with authors and versions included.
- `findPaperByIdAndOwner(id, userId)` — ownership-scoped lookup.
- `listPapersByOwner(userId, filters, pagination)` — with author count aggregation.
- `updatePaperMetadata(id, data, tx)` — DRAFT-only.
- `deletePaper(id, tx)` — DRAFT-only.
- `submitPaper(id, tx)` — sets status = SUBMITTED, submittedAt = NOW().

**4B-3d: PaperAuthor Repository**

Create `apps/api/src/modules/papers/paper-authors.repository.ts`:
- `addAuthor(paperId, data, tx)`.
- `findAuthorById(authorId, paperId)`.
- `updateAuthor(authorId, data, tx)`.
- `removeAuthor(authorId, tx)`.
- `setCorrespondingAuthor(authorId, paperId, tx)` — atomically clears all, sets one.
- `findCorrespondingAuthor(paperId)`.
- `findAuthorByEmail(paperId, email)`.

**4B-3e: PaperVersion Repository**

Create `apps/api/src/modules/papers/paper-versions.repository.ts`:
- `createVersion(paperId, data, tx)` — creates locked version record.
- `findVersionById(versionId, paperId)`.
- `findLatestVersion(paperId)`.
- `listVersions(paperId)`.

**4B-3f: Papers Service**

Create `apps/api/src/modules/papers/papers.service.ts`:
- `createDraft(userId, data)` — calls `generatePaperCode` within transaction.
- `updateDraft(paperId, userId, data)` — asserts DRAFT + ownership.
- `deleteDraft(paperId, userId)` — asserts DRAFT + ownership, deletes file artifacts.
- `submitPaper(paperId, userId)` — full submission transaction (see API Contract §6.2).
- `getPaper(paperId, userId)` — ownership-scoped.
- `listPapers(userId, query)`.
- `validateSubmission(paperId, userId)` — returns validation checklist without mutation.

**4B-3g: PaperAuthor Service**

Create `apps/api/src/modules/papers/paper-authors.service.ts`:
- `addAuthor(paperId, userId, data)` — all business rule validations.
- `updateAuthor(paperId, authorId, userId, data)`.
- `removeAuthor(paperId, authorId, userId)`.
- `setCorrespondingAuthor(paperId, authorId, userId)`.

**4B-3h: File Service**

Create `apps/api/src/modules/papers/paper-versions.service.ts`:
- `uploadManuscript(paperId, userId, fileBuffer, originalMime, changeSummary)`:
  - Magic byte validation.
  - SHA-256 checksum computation.
  - Original file write.
  - Blinded file generation (strip metadata).
  - DB transaction (create `PaperVersion`, update `Paper.currentVersion`).
  - Orphaned file cleanup on transaction failure.
- `downloadManuscript(paperId, versionId, requestingUser)`:
  - Authorization check.
  - Resolve correct file key.
  - Return `{ filePath, mimeType, versionNumber }` for streaming.

**Verification:** `tsc --noEmit` passes. No compilation errors.

---

### Phase 4B-4: Multer Upload Middleware

**Estimated complexity:** Medium
**Blocking dependency for:** 4B-5 (Routes)

#### Tasks

1. **Create `apps/api/src/middlewares/manuscript-upload.middleware.ts`:**
   - Configure `multer` with `memoryStorage()` (buffer in memory for magic byte validation).
   - Set `limits.fileSize = MAX_FILE_SIZE_BYTES`.
   - Accept only the `manuscript` field.
   - Custom file filter that rejects non-PDF/DOCX MIME types by declared Content-Type (secondary check; magic bytes are the authoritative check in the service).

2. **Error handler for multer errors** in the main Express error middleware — translate `MulterError` codes to standard API error envelopes:
   - `LIMIT_FILE_SIZE` → `400 FILE_TOO_LARGE`.
   - `LIMIT_UNEXPECTED_FILE` → `400 UNEXPECTED_FIELD`.

**Verification:** Manual test with oversized file returns `400`. Incorrect field name returns `400`.

---

### Phase 4B-5: Backend Routes & Controllers

**Estimated complexity:** Medium
**Blocking dependency for:** 4B-6 (Frontend)

#### Tasks

1. **Create `apps/api/src/modules/papers/papers.routes.ts`** — full route table per API Contract.
2. **Create `apps/api/src/modules/papers/papers.controller.ts`** — request parsing, Zod validation, service delegation, response formatting.
3. **Create `apps/api/src/modules/author/author.routes.ts`** and `author.controller.ts`.
4. **Register routes in `apps/api/src/routes/index.ts`:**
   ```typescript
   router.use('/papers', papersRouter);
   router.use('/author', authorRouter);
   ```
5. **Create `apps/api/src/routes/papers.routes.ts`** — mount `/:paperId/authors/*` and `/:paperId/files/*` sub-routers.

**Verification:** `curl http://localhost:3001/api/v1/papers` returns 401 (not 404). All routes registered.

---

### Phase 4B-6: Backend `author` Module

**Estimated complexity:** Low

#### Tasks

1. **Create `apps/api/src/modules/author/author.service.ts`:**
   - `getProfile(userId)` — merges `User` + `AuthorProfile`.
   - `updateProfile(userId, data)` — partial update with Zod validation.

2. **Create `apps/api/src/modules/author/author.repository.ts`:**
   - `findProfile(userId)`.
   - `upsertProfile(userId, data)`.

**Verification:** `GET /api/v1/author/profile` returns profile for authenticated author.

---

### Phase 4B-7: Frontend — API Client Layer

**Estimated complexity:** Low
**Blocking dependency for:** 4B-8 (UI components)

#### Tasks

1. **Create `apps/web/src/services/papers.api.ts`:**
   - Typed functions wrapping `apiClient` for all paper endpoints.
   - Return typed `PaperDTO`, `PaperAuthorDTO`, `PaperVersionDTO`.

2. **Create `apps/web/src/hooks/usePapers.ts`**, `usePaperAuthors.ts`, `usePaperVersions.ts`, `useAuthorProfile.ts` — TanStack Query hooks with correct query keys and cache invalidation strategy.

**Verification:** TypeScript compilation passes. Mock API tests pass.

---

### Phase 4B-8: Frontend — UI Components

**Estimated complexity:** High

#### Sub-tasks (in order)

**4B-8a: Shared Components**
- `PaperStatusBadge.tsx` — colored badge per status.
- `PaperCard.tsx` — submission list item.
- `AuthorProfileForm.tsx` — profile edit form.

**4B-8b: Co-Author Components**
- `CoAuthorEditor.tsx` — full CRUD roster with drag-to-reorder.
- `CoAuthorForm.tsx` — add/edit author modal.
- `CorrespondingAuthorSelect.tsx` — set corresponding author action.

**4B-8c: Manuscript Upload**
- `ManuscriptUpload.tsx` — file picker, type validation, progress bar, version display.

**4B-8d: Submission Wizard**
- `PaperMetadataForm.tsx` — Step 1 form.
- `SubmissionValidationPanel.tsx` — Step 4 checklist.
- `SubmissionWizard.tsx` — 4-step wizard container.

**4B-8e: Pages**
- `AuthorDashboardPage.tsx` — replace static zeroes with live TanStack Query data.
- `PaperListPage.tsx` — paginated submission list with status filter.
- `PaperDetailPage.tsx` — full paper view with author list and version history.
- `NewPaperPage.tsx` — wraps `SubmissionWizard`.

**4B-8f: Routing**
- Register new routes in `apps/web/src/router.tsx` (or equivalent router file).

**Verification:** `vite build` passes. No TypeScript errors.

---

### Phase 4B-9: Notification Wiring

**Estimated complexity:** Low

#### Tasks

1. On paper submission, generate `Notification` records in the submission transaction for:
   - Submitting author: "Your manuscript has been submitted. Paper code: JRN-2026-XXXX."
   - All ADMIN users: "New manuscript submitted for review: JRN-2026-XXXX — {title}."

2. The existing `Notification` model is complete — no schema changes needed.

> [!NOTE]
> Email notifications (SMTP) are out of Phase 4 scope unless the existing email service (from Phase 3D) is already wired. In-app notifications are sufficient for Phase 4 completion.

---

## 3. Implementation Order Summary

```mermaid
flowchart TD
    A[4B-1: Env & Storage Infrastructure] --> B[4B-2: Paper Code Service]
    B --> C[4B-3: Backend Repositories & Services]
    C --> D[4B-4: Multer Upload Middleware]
    D --> E[4B-5: Routes & Controllers]
    E --> F[4B-6: Author Module]
    E --> G[4B-7: Frontend API Client]
    G --> H[4B-8: UI Components]
    H --> I[4B-9: Notification Wiring]
    F --> I
```

---

## 4. Files to Create (Tier 2B)

### Backend (`apps/api`)

```
apps/api/src/
├── modules/
│   ├── papers/
│   │   ├── papers.routes.ts               [NEW]
│   │   ├── papers.controller.ts           [NEW]
│   │   ├── papers.service.ts              [NEW]
│   │   ├── papers.repository.ts           [NEW]
│   │   ├── paper-authors.service.ts       [NEW]
│   │   ├── paper-authors.repository.ts    [NEW]
│   │   ├── paper-versions.service.ts      [NEW]
│   │   ├── paper-versions.repository.ts   [NEW]
│   │   ├── paper-code.service.ts          [NEW]
│   │   ├── validations/
│   │   │   ├── create-paper.schema.ts     [NEW]
│   │   │   ├── update-paper.schema.ts     [NEW]
│   │   │   ├── create-paper-author.schema.ts [NEW]
│   │   │   ├── update-paper-author.schema.ts [NEW]
│   │   │   └── list-papers-query.schema.ts   [NEW]
│   │   └── dto/
│   │       ├── paper.dto.ts               [NEW]
│   │       ├── paper-author.dto.ts        [NEW]
│   │       └── paper-version.dto.ts       [NEW]
│   └── author/
│       ├── author.routes.ts               [NEW]
│       ├── author.controller.ts           [NEW]
│       ├── author.service.ts              [NEW]
│       ├── author.repository.ts           [NEW]
│       └── validations/
│           └── update-author-profile.schema.ts [NEW]
├── middlewares/
│   └── manuscript-upload.middleware.ts    [NEW]
└── routes/
    └── index.ts                           [MODIFIED — add paper & author routes]
```

### Frontend (`apps/web`)

```
apps/web/src/
├── pages/
│   ├── portals/
│   │   └── AuthorDashboardPage.tsx        [MODIFIED — replace static data with API]
│   └── papers/
│       ├── NewPaperPage.tsx               [NEW]
│       ├── PaperDetailPage.tsx            [NEW]
│       └── PaperListPage.tsx              [NEW]
├── components/papers/
│   ├── SubmissionWizard.tsx               [NEW]
│   ├── PaperMetadataForm.tsx              [NEW]
│   ├── CoAuthorEditor.tsx                 [NEW]
│   ├── CoAuthorForm.tsx                   [NEW]
│   ├── ManuscriptUpload.tsx               [NEW]
│   ├── SubmissionValidationPanel.tsx      [NEW]
│   ├── PaperStatusBadge.tsx               [NEW]
│   ├── PaperCard.tsx                      [NEW]
│   └── AuthorProfileForm.tsx              [NEW]
├── hooks/
│   ├── usePapers.ts                       [NEW]
│   ├── usePaperAuthors.ts                 [NEW]
│   ├── usePaperVersions.ts                [NEW]
│   └── useAuthorProfile.ts                [NEW]
└── services/
    └── papers.api.ts                      [NEW]
```

---

## 5. Files NOT to Modify (Tier 2B)

> [!CAUTION]
> The following files are out of Phase 4 scope. Do not modify:

- `apps/api/prisma/schema.prisma` — No schema changes needed.
- `apps/api/prisma/migrations/` — No new migrations.
- `apps/api/src/modules/auth/` — Auth module is complete.
- `apps/api/src/routes/admin.routes.ts` — Admin routes are Phase 5+.
- `apps/web/src/pages/portals/AdminDashboardPage.tsx`
- `apps/web/src/pages/portals/EvaluatorDashboardPage.tsx`
- Any existing test files — only add new test files.

---

## 6. Risk Register

| Risk | Severity | Likelihood | Mitigation |
|---|---|---|---|
| Advisory lock causing deadlocks if held too long | Medium | Low | Transaction is short — only a count query and an insert. Lock timeout set to connection default. |
| Orphaned files on disk if DB transaction fails | Medium | Medium | Try-catch in file service wraps file writes; cleanup executed in catch block; orphan log maintained. |
| PDF/DOCX metadata stripping producing corrupted files | High | Low | Test blinded files against reference samples in test suite. Fall back to returning original with warning if stripping fails. |
| `multer` memory buffer causing OOM for large files | Medium | Low | 25 MB limit set in multer config. Node.js has sufficient heap for concurrent uploads at this size. |
| `isCorresponding` invariant broken by concurrent requests | Medium | Low | Service layer reads authors within the same transaction before setting. Advisory lock not needed — race is benign (last writer wins, service validates after lock). |
| Sequential paper codes revealing submission volume | Low | Certain | Acceptable by design. Paper codes are intentionally public identifiers. |

---

## 7. Environment & Configuration Changes

### New `.env` Variables (add to `.env.example` with safe dummy values)

```bash
# Phase 4 — Manuscript Storage
UPLOAD_BASE_DIR=./storage
MAX_FILE_SIZE_BYTES=26214400
```

### New npm Dependencies

**Backend (`apps/api`):**

| Package | Version | Purpose |
|---|---|---|
| `multer` | ^1.4.5 | Multipart form-data file upload handling |
| `file-type` | ^19.x | Magic byte MIME type validation |
| `pdf-lib` | ^1.17.1 | PDF metadata stripping for blinded copies |
| `jszip` | ^3.10.1 | DOCX (ZIP) manipulation for blinded copies |
| `uuid` | ^9.x | UUID generation for storage keys |
| `@types/multer` | ^1.x | TypeScript types for multer |
| `@types/uuid` | ^9.x | TypeScript types for uuid |

**Frontend (`apps/web`):**

| Package | Version | Purpose |
|---|---|---|
| `react-hook-form` | ^7.x | Multi-step wizard form state management |
| `@hookform/resolvers` | ^3.x | Zod resolver for React Hook Form |

---

## 8. Acceptance Criteria for Tier 2B Completion

Before moving to Tier 2C (testing), all of the following must be true:

- [ ] `tsc --noEmit` passes with zero errors in both `apps/api` and `apps/web`.
- [ ] `vite build` completes without errors.
- [ ] All existing 124 Phase 3F tests continue to pass (zero regressions).
- [ ] `GET /api/v1/author/profile` returns profile data for an authenticated AUTHOR.
- [ ] `POST /api/v1/papers` creates a draft with a correctly formatted paper code.
- [ ] `POST /api/v1/papers/:id/authors` adds a co-author to a draft.
- [ ] `POST /api/v1/papers/:id/files` uploads a PDF and returns version details.
- [ ] `GET /api/v1/papers/:id/versions/:vid/download` streams the file.
- [ ] `POST /api/v1/papers/:id/submit` transitions paper to SUBMITTED status.
- [ ] A second `POST /api/v1/papers/:id/submit` returns `409 SUBMISSION_ALREADY_SUBMITTED`.
- [ ] An EVALUATOR or ADMIN token on `POST /api/v1/papers` returns `403`.
- [ ] An AUTHOR accessing another author's paper returns `403`.
- [ ] Uploading a `.txt` file renamed to `.pdf` returns `400 INVALID_FILE_TYPE`.
- [ ] Uploading a 26 MB file returns `400 FILE_TOO_LARGE`.
- [ ] `AuditLog` entries are created for all paper lifecycle events.

---

## 9. STOP — Tier 2B Requires Owner Approval

> [!IMPORTANT]
> **Implementation (Tier 2B) must not begin until the project owner reviews and explicitly approves the Phase 4 Tier 2A planning documents:**
> 1. `docs/PHASE_4_DATABASE_DESIGN.md`
> 2. `docs/PHASE_4_API_CONTRACT.md`
> 3. `docs/PHASE_4_ARCHITECTURE_PLAN.md`
> 4. `docs/PHASE_4_IMPLEMENTATION_PLAN.md` (this document)
> 5. `docs/PHASE_4_TEST_STRATEGY.md`
>
> Per AGENTS.md Step 11: **Always STOP and await explicit user approval before proceeding to subsequent phases.**

