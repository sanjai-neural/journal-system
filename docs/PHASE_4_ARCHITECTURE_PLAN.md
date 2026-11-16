# Phase 4 — Architecture Plan
# Manuscript Submission Engine

> **Document Version:** 1.0.0
> **Status:** Tier 2A Planning — APPROVED BASELINE
> **Phase:** 4 — Manuscript Submission Engine
> **Classification:** Internal Engineering Standard

---

## 1. Executive Summary

Phase 4 builds the complete **Author-side manuscript submission workflow** — the first domain-specific business module after the Phase 3 authentication foundation. It enables authors to:

1. Manage their academic profile.
2. Create and edit paper drafts (title, abstract, keywords, subject category).
3. Compose a multi-author roster (internal and external co-authors, corresponding author designation).
4. Upload manuscript files (PDF/DOCX) with integrity verification.
5. Validate submission completeness.
6. Formally submit the manuscript — triggering the Phase 5 editorial workflow.

**What Phase 4 does NOT build:** Peer review, evaluator assignment, editorial decisions, or admin workflows. Those are Phase 5.

**Schema impact:** Zero new Prisma models. Zero new migrations required. All needed models (`Paper`, `PaperAuthor`, `PaperVersion`, `AuditLog`, `Notification`) exist in the current schema.

---

## 2. Author Workflow State Machine

```mermaid
flowchart TD
    A([Author Logs In]) --> B{Email Verified?}
    B -- No --> C[/Email Verification Gate/]
    C --> B
    B -- Yes --> D[Author Dashboard]
    D --> E[Create New Draft\nPOST /papers]
    E --> F[Edit Metadata\nPATCH /papers/:id]
    F --> G[Manage Co-Authors\nPOST/PATCH/DELETE /papers/:id/authors]
    G --> H[Upload Manuscript\nPOST /papers/:id/files]
    H --> I{Re-upload?}
    I -- Yes --> H
    I -- No --> J[Validate Submission\nGET /papers/:id/validate]
    J --> K{All Checks Pass?}
    K -- No --> F
    K -- Yes --> L[Submit Manuscript\nPOST /papers/:id/submit]
    L --> M([Paper Status: SUBMITTED\nPhase 5 Begins])

    D --> N[View All Submissions\nGET /papers]
    N --> O[View Paper Detail\nGET /papers/:id]
    O --> P[Download Manuscript\nGET /papers/:id/versions/:vid/download]

    E --> Q[Delete Draft\nDELETE /papers/:id]
```

### 2.1 Paper Status Transitions (Phase 4 Scope)

```
DRAFT ──────────────────────────────────► SUBMITTED
  ▲                                            │
  │  (edit metadata, add authors,              │  (triggers Phase 5 admin
  │   upload files, re-upload files)           │   screening workflow)
  └────────────────────────────────────────────┘
  (delete draft — only allowed from DRAFT)
```

Phase 4 only manages the `DRAFT → SUBMITTED` transition. All subsequent transitions are Phase 5+.

---

## 3. Module Architecture

### 3.1 Backend Module: `papers`

**Location:** `apps/api/src/modules/papers/`

```
apps/api/src/modules/papers/
├── papers.routes.ts           # Route definitions
├── papers.controller.ts       # Request parsing, response formatting
├── papers.service.ts          # Business logic, FSM validation
├── papers.repository.ts       # Prisma queries, transactions
├── paper-authors.service.ts   # Co-author business logic
├── paper-authors.repository.ts
├── paper-versions.service.ts  # File management, version logic
├── paper-versions.repository.ts
├── paper-code.service.ts      # JRN-YYYY-NNNN generation with advisory lock
├── validations/
│   ├── create-paper.schema.ts
│   ├── update-paper.schema.ts
│   ├── create-paper-author.schema.ts
│   ├── update-paper-author.schema.ts
│   ├── list-papers-query.schema.ts
│   └── upload-manuscript.schema.ts
└── dto/
    ├── paper.dto.ts
    ├── paper-author.dto.ts
    └── paper-version.dto.ts
```

### 3.2 Backend Module: `author`

**Location:** `apps/api/src/modules/author/`

```
apps/api/src/modules/author/
├── author.routes.ts
├── author.controller.ts
├── author.service.ts
├── author.repository.ts
└── validations/
    └── update-author-profile.schema.ts
```

### 3.3 Route Registration

```typescript
// apps/api/src/routes/index.ts additions
router.use('/papers', papersRouter);       // POST, GET /papers
router.use('/papers', paperActionsRouter); // /:paperId/* routes
router.use('/author', authorRouter);       // /author/profile
```

### 3.4 Frontend Module Structure

```
apps/web/src/
├── pages/portals/
│   └── AuthorDashboardPage.tsx       # Enhanced with real data
├── pages/papers/
│   ├── NewPaperPage.tsx              # Create draft wizard
│   ├── PaperDetailPage.tsx           # View/edit paper detail
│   └── PaperListPage.tsx             # Submission history
├── components/papers/
│   ├── SubmissionWizard.tsx          # Multi-step form
│   ├── PaperMetadataForm.tsx         # Title/abstract/subject/keywords
│   ├── CoAuthorEditor.tsx            # Author roster management
│   ├── ManuscriptUpload.tsx          # File upload with progress
│   ├── SubmissionValidationPanel.tsx # Pre-submit check display
│   ├── PaperStatusBadge.tsx          # Visual status indicator
│   ├── PaperCard.tsx                 # List item component
│   └── AuthorProfileForm.tsx         # Profile management
├── hooks/
│   ├── usePapers.ts                  # TanStack Query hooks for paper data
│   ├── usePaperAuthors.ts
│   ├── usePaperVersions.ts
│   └── useAuthorProfile.ts
└── services/
    └── papers.api.ts                 # Typed API client functions
```

---

## 4. Layered Request Flow

```mermaid
sequenceDiagram
    participant UI as React Frontend
    participant MW as Express Middleware
    participant Ctrl as PapersController
    participant Svc as PapersService
    participant Repo as PapersRepository
    participant DB as PostgreSQL
    participant FS as Private Storage

    UI->>MW: POST /api/v1/papers/:id/submit
    MW->>MW: authenticate() — verify JWT
    MW->>MW: requireVerifiedEmail() — check isEmailVerified
    MW->>MW: authorizeRole(AUTHOR) — verify role
    MW->>MW: validateCsrf() — verify X-Requested-With
    MW->>Ctrl: Request passes middleware chain
    Ctrl->>Ctrl: Zod schema validation
    Ctrl->>Svc: submitPaper(paperId, userId)
    Svc->>Repo: beginTransaction()
    Repo->>DB: SELECT Paper FOR UPDATE
    DB-->>Repo: Paper row (locked)
    Repo->>Repo: Assert DRAFT status
    Repo->>Repo: Assert ownership
    Repo->>Repo: Assert corresponding author exists
    Repo->>Repo: Assert version exists
    Repo->>DB: UPDATE Paper status = SUBMITTED
    Repo->>DB: INSERT AuditLog
    Repo->>DB: INSERT Notifications
    DB-->>Repo: Commit
    Repo-->>Svc: Updated Paper
    Svc-->>Ctrl: PaperDTO
    Ctrl-->>UI: 200 { success: true, data: { paperCode, status, submittedAt } }
```

---

## 5. File Storage Security Design

### 5.1 Storage Path Structure

```
{UPLOAD_BASE_DIR}/
└── manuscripts/
    └── {paperId}/
        └── {versionId}/
            ├── manuscript-{uuid}.pdf     (original — author access, admin access)
            └── blinded-{uuid}.pdf        (anonymized — evaluator access)
```

**Environment variables required:**

| Variable | Dev Default | Description |
|---|---|---|
| `UPLOAD_BASE_DIR` | `./storage` | Absolute base path for all manuscript storage |
| `MAX_FILE_SIZE_BYTES` | `26214400` | 25 MB in bytes (25 × 1024 × 1024) |

> [!CAUTION]
> `UPLOAD_BASE_DIR` must be set to a path **outside the Express static serving root**. The storage directory must never be mounted as a static file serving directory.

### 5.2 Upload Processing Pipeline

```mermaid
flowchart TD
    A[Incoming multipart/form-data] --> B[Multer: buffer to memory, max 25MB]
    B --> C{Size check: > 25MB?}
    C -- Yes --> D[400 FILE_TOO_LARGE]
    C -- No --> E[Read first 12 bytes for magic number]
    E --> F{Magic bytes match PDF or DOCX?}
    F -- No --> G[400 INVALID_FILE_TYPE]
    F -- Yes --> H[Compute SHA-256 checksum of full buffer]
    H --> I[Generate UUID filename]
    I --> J[Write original to disk at manuscriptFileKey path]
    J --> K[Generate blinded copy\nStrip PDF/DOCX metadata headers\nWrite to blindedFileKey path]
    K --> L{DB transaction success?}
    L -- No --> M[Delete both files from disk\nReturn 500]
    L -- Yes --> N[201 Created — version record]
```

### 5.3 MIME Validation (Magic Bytes)

```typescript
// Magic byte constants
const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46]); // %PDF
const DOCX_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04]); // PK..

function validateMagicBytes(buffer: Buffer): 'pdf' | 'docx' | null {
  if (buffer.slice(0, 4).equals(PDF_MAGIC)) return 'pdf';
  if (buffer.slice(0, 4).equals(DOCX_MAGIC)) return 'docx';
  return null;
}
```

### 5.4 Blinded Copy Generation

For Phase 4, the blinded copy strategy for PDF:
- Use `pdf-lib` or `hummus-recipe` to strip XMP metadata, document info dictionary fields (Author, Creator, Subject).
- Write stripped PDF to `blindedFileKey` path.

For DOCX:
- Use `jszip` to open the DOCX (ZIP) archive and remove `docProps/core.xml` (which contains Creator, LastModifiedBy) and `docProps/app.xml`.
- Rewrite the ZIP to `blindedFileKey` path.

> [!NOTE]
> The blinded file generation is a **best-effort anonymization** layer for Phase 4. The authoritative double-blind guarantee is enforced at the API layer (evaluators only receive `blindedFileKey`, never `manuscriptFileKey`). Advanced metadata stripping can be improved iteratively.

### 5.5 Filename Sanitization Rules

```typescript
function sanitizeFilename(originalName: string, ext: string): string {
  // Always use server-generated UUID — original filename is stored nowhere
  return `manuscript-${uuidv4()}.${ext}`;
}
```

The original user-provided filename is **never stored** and never used as a path component. This eliminates all path traversal and filename injection vectors.

### 5.6 Download Streaming

```typescript
// Authorized streaming controller (pseudocode)
async function downloadManuscript(req, res) {
  const { paperId, versionId } = req.params;
  const version = await repo.findVersion(versionId, paperId);
  if (!version) return res.status(404).json(notFoundError());

  const fileKey = resolveFileKey(req.user, version, paper);
  const filePath = path.join(UPLOAD_BASE_DIR, fileKey);

  // Verify file exists before streaming
  if (!fs.existsSync(filePath)) return res.status(404).json(notFoundError());

  await auditLog('MANUSCRIPT_DOWNLOADED', versionId, req.user);

  res.setHeader('Content-Type', mimeTypeForExtension(fileKey));
  res.setHeader('Content-Disposition', `attachment; filename="manuscript-v${version.versionNumber}.pdf"`);
  fs.createReadStream(filePath).pipe(res);
}
```

---

## 6. Paper Code Generation: Concurrency Design

### 6.1 Algorithm with Advisory Lock

```typescript
async function generatePaperCode(prisma: PrismaClient): Promise<string> {
  const year = new Date().getFullYear();
  const lockKey = hashtext(`paper_code_gen_${year}`); // deterministic integer

  return prisma.$transaction(async (tx) => {
    // Acquire transaction-scoped advisory lock
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

    // Count existing papers for this year
    const count = await tx.paper.count({
      where: { paperCode: { startsWith: `JRN-${year}-` } }
    });

    const sequence = count + 1;
    if (sequence > 9999) {
      throw new Error('ANNUAL_SEQUENCE_EXHAUSTED');
    }

    const code = `JRN-${year}-${String(sequence).padStart(4, '0')}`;
    return code;
    // Lock released automatically on transaction commit
  });
}
```

### 6.2 Concurrency Guarantee

| Scenario | Outcome |
|---|---|
| Two requests arrive simultaneously | Advisory lock serializes them. First gets N+1, second gets N+2. |
| Transaction rolls back after lock acquired | Lock released on rollback. No sequence gap risk (count recalculates on retry). |
| Node.js restarts mid-sequence | Stateless — recalculates from DB count. No persistent counter needed. |
| Year boundary (Dec 31 → Jan 1) | New year produces new code range (JRN-2027-0001). No coordination needed. |

> [!NOTE]
> This design is intentionally simple and stateless. It does NOT use PostgreSQL sequences because sequences require raw DDL outside Prisma migrations. The count-based approach is fully manageable with standard Prisma queries.

---

## 7. Author Ownership Enforcement

Every API endpoint that accesses or modifies a paper applies the following check in the service layer **before any data mutation**:

```typescript
async function assertPaperOwnership(paperId: string, userId: string): Promise<Paper> {
  const paper = await repo.findPaper(paperId);
  if (!paper) throw new NotFoundError('PAPER_NOT_FOUND');
  if (paper.submittingUserId !== userId) throw new ForbiddenError('PAPER_ACCESS_DENIED');
  return paper;
}
```

**This check is performed in the service layer, not only the route level.** It cannot be bypassed by route manipulation.

---

## 8. DRAFT Status Guard

All write operations on a paper (edit metadata, add author, upload file, delete) must assert:

```typescript
async function assertDraftStatus(paper: Paper): Promise<void> {
  if (paper.status !== PaperStatus.DRAFT) {
    throw new ConflictError('PAPER_STATUS_CONFLICT',
      `Operation not permitted. Paper is currently in status: ${paper.status}`);
  }
}
```

This prevents editing after submission, which would corrupt the immutable review audit chain.

---

## 9. Frontend Architecture

### 9.1 State Management Strategy

- **Server state:** All paper data fetched and cached via TanStack Query.
- **Local form state:** React Hook Form for multi-step submission wizard.
- **Optimistic updates:** Not used for submission — confirmation of DB state is required.
- **Cache invalidation:** `usePapers()` query invalidated on paper create/update/delete/submit.

### 9.2 SubmissionWizard Component

Multi-step wizard with 4 steps:

```
Step 1: Paper Metadata
  - Title (required)
  - Abstract (required)
  - Subject Category (required, dropdown from predefined list)
  - Keywords (required, tag input, 1–10 keywords)

Step 2: Author Roster
  - Add/edit/remove co-authors
  - Drag-to-reorder author positions
  - Set corresponding author
  - View linked account status

Step 3: Manuscript Upload
  - File picker (PDF/DOCX only)
  - Upload progress indicator
  - File details: size, checksum, version number
  - Re-upload button

Step 4: Review & Submit
  - Pre-submission validation checklist
  - Paper summary
  - Final submit button
  - Confirmation modal before submit
```

### 9.3 Route Structure (Frontend)

```
/author/dashboard          → AuthorDashboardPage (enhanced with real data)
/author/profile            → AuthorProfilePage
/author/papers             → PaperListPage
/author/papers/new         → NewPaperPage (SubmissionWizard)
/author/papers/:paperId    → PaperDetailPage
```

### 9.4 Error Handling Strategy

| Error Code | Frontend Behavior |
|---|---|
| `401 Unauthorized` | Redirect to login via existing AuthContext |
| `403 EMAIL_VERIFICATION_REQUIRED` | Show email verification banner |
| `403 PAPER_ACCESS_DENIED` | Show 403 page |
| `409 PAPER_STATUS_CONFLICT` | Toast: "Paper is no longer a draft and cannot be edited." |
| `409 DUPLICATE_AUTHOR_EMAIL` | Inline field error on email input |
| `422 NO_CORRESPONDING_AUTHOR` | Highlight co-author panel with error |
| `422 NO_MANUSCRIPT_UPLOADED` | Highlight upload panel with error |
| `400 INVALID_FILE_TYPE` | File picker error: "Only PDF and DOCX files are accepted." |
| `400 FILE_TOO_LARGE` | File picker error: "File exceeds 25 MB limit." |
| `503 ANNUAL_SEQUENCE_EXHAUSTED` | Toast: "System error — please contact the editorial office." |

---

## 10. Security Checklist

| Control | Implementation |
|---|---|
| **Authentication** | JWT `authenticate` middleware on all routes |
| **Email verification gate** | `requireVerifiedEmail` middleware before submission endpoints |
| **Role enforcement** | `authorizeRole(AUTHOR)` middleware |
| **CSRF protection** | `validateCsrf` on all state-mutating endpoints |
| **Ownership enforcement** | `assertPaperOwnership()` in service layer for every paper access |
| **Status guard** | `assertDraftStatus()` before every draft mutation |
| **Input validation** | Zod schemas on all request bodies, params, queries |
| **File type validation** | Magic byte validation via `file-type` or manual byte comparison |
| **File size limit** | Multer `limits.fileSize = 25,000,000` bytes |
| **Filename sanitization** | UUID-generated server-side — original filename discarded |
| **Path traversal prevention** | No user-supplied path components in storage keys |
| **Private file storage** | Files outside web root — served only via authenticated streaming route |
| **Download authorization** | Per-request role and ownership check before every stream |
| **Blinded manuscript** | Evaluators receive only `blindedFileKey`, never `manuscriptFileKey` |
| **Concurrency** | Advisory lock prevents duplicate paper codes |
| **Transaction atomicity** | Multi-entity operations wrapped in `prisma.$transaction` |
| **Audit trail** | Every state change and file event generates `AuditLog` entry |
| **SQL injection** | Prisma parameterized queries only — no raw string interpolation |

---

## 11. Environment Variables

```bash
# File storage
UPLOAD_BASE_DIR=./storage           # Absolute path outside web root
MAX_FILE_SIZE_BYTES=26214400        # 25 MB

# (Inherited from Phase 3)
DATABASE_URL=postgresql://...
JWT_SECRET=...
REFRESH_TOKEN_SECRET=...
```

---

## 12. Architecture Decision Log

| Decision | Choice | Rationale |
|---|---|---|
| Paper code generation | Advisory lock + DB count | No raw DDL required; stateless; PostgreSQL-portable |
| File anonymization approach | Strip PDF/DOCX metadata headers | Lightweight; sufficient for Phase 4; can be enhanced in Phase 5 |
| Blinded file generation timing | At upload time | Ensures blinded copy is always available; avoids on-demand generation latency |
| Version numbering | Integer sequence per paper | Simple, unambiguous, matches AGENTS.md Rule 12 |
| File storage | Local filesystem with UUID keys | Matches existing schema (`manuscriptFileKey` VARCHAR(500)); S3 adapter planned for production |
| Author roster ordering | `authorOrder` integer field | Explicit ordering prevents ambiguity; drag-to-reorder on frontend |
| Corresponding author enforcement | Application layer (not DB constraint) | Prisma DSL does not support partial unique indexes; service-layer guard is authoritative |
| File buffer vs stream upload | Buffer in memory for Multer | Required for magic byte validation before disk write; acceptable for 25 MB limit |

