# Phase 4 — API Contract
# Manuscript Submission Engine

> **Document Version:** 1.0.0
> **Status:** Tier 2A Planning — APPROVED BASELINE
> **Phase:** 4 — Manuscript Submission Engine
> **Base URL:** `/api/v1`
> **Standard Envelope:** `{ success: boolean, data: T, meta?: object, error?: object }`

---

## 1. Global Standards (Inherited from Project API Contract)

### 1.1 Standard Request Headers

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
X-Requested-With: XMLHttpRequest   (required for state-mutating endpoints — anti-CSRF)
```

For file uploads:
```http
Content-Type: multipart/form-data
```

### 1.2 Middleware Stack (Phase 4 Protected Routes)

All Phase 4 author-facing endpoints apply this middleware chain in order:

```
authenticate → requireVerifiedEmail → authorizeRole(AUTHOR) → validateCsrf (write endpoints only) → controller
```

### 1.3 Standard Error Codes (Phase 4 Specific)

| Code | HTTP Status | Meaning |
|---|---|---|
| `PAPER_NOT_FOUND` | 404 | Paper ID does not exist |
| `PAPER_ACCESS_DENIED` | 403 | Authenticated user does not own this paper |
| `PAPER_STATUS_CONFLICT` | 409 | Operation not permitted in current paper status |
| `AUTHOR_NOT_FOUND` | 404 | PaperAuthor record does not exist |
| `DUPLICATE_AUTHOR_EMAIL` | 409 | A co-author with this email already exists on this paper |
| `AUTHOR_ORDER_CONFLICT` | 409 | Author order position already occupied |
| `CORRESPONDING_AUTHOR_CONFLICT` | 409 | A corresponding author is already set |
| `NO_CORRESPONDING_AUTHOR` | 422 | Cannot submit without a designated corresponding author |
| `NO_MANUSCRIPT_UPLOADED` | 422 | Cannot submit without at least one uploaded manuscript file |
| `INVALID_FILE_TYPE` | 400 | File MIME type not in whitelist (PDF, DOCX only) |
| `FILE_TOO_LARGE` | 400 | File exceeds 25 MB limit |
| `VERSION_NOT_FOUND` | 404 | PaperVersion record does not exist |
| `DOWNLOAD_ACCESS_DENIED` | 403 | User not authorized to download this manuscript |
| `ANNUAL_SEQUENCE_EXHAUSTED` | 503 | Paper code yearly sequence has reached 9999 |
| `SUBMISSION_ALREADY_SUBMITTED` | 409 | Paper has already been submitted |
| `EMAIL_VERIFICATION_REQUIRED` | 403 | Author email not verified — cannot submit |

---

## 2. Author Profile Module (`/api/v1/author`)

### 2.1 Get Author Profile

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/author/profile`
- **Middleware:** `authenticate` → `authorizeRole(AUTHOR)`
- **Request Body:** None
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "userId": "uuid",
    "email": "author@university.edu",
    "salutation": "Dr.",
    "firstName": "Ada",
    "lastName": "Lovelace",
    "affiliation": "University of Science",
    "department": "Computer Science",
    "country": "United Kingdom",
    "orcid": "0000-0002-1825-0097",
    "biography": "...",
    "isEmailVerified": true
  }
}
```

- **Errors:** `401 Unauthorized`, `403 Forbidden`
- **Notes:** Merges `User` + `AuthorProfile` data. If `AuthorProfile` doesn't exist (incomplete registration path), returns null profile fields.

---

### 2.2 Update Author Profile

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `PATCH /api/v1/author/profile`
- **Middleware:** `authenticate` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body (Zod):**

```json
{
  "salutation": "Dr.",
  "firstName": "Ada",
  "lastName": "Lovelace",
  "affiliation": "University of Science",
  "department": "Computer Science",
  "country": "United Kingdom",
  "orcid": "0000-0002-1825-0097",
  "biography": "Research interests include..."
}
```

- **Validation Rules:**
  - All fields optional (PATCH semantics — partial update).
  - `firstName`, `lastName`, `affiliation`, `country`: 2–100 chars if provided.
  - `orcid`: regex `^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$` if provided.
  - `biography`: max 1000 chars.
  - `salutation`: max 20 chars.
- **Response `200 OK`:** Same structure as 2.1.
- **Errors:** `400 VALIDATION_ERROR`

---

## 3. Paper Management Module (`/api/v1/papers`)

### 3.1 Create New Paper Draft

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `POST /api/v1/papers`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body (Zod):**

```json
{
  "title": "Advances in Quantum Error Correction via Topological Qubits",
  "abstract": "This paper investigates...",
  "subjectCategory": "Quantum Computing",
  "keywords": ["quantum computing", "error correction", "topological"]
}
```

- **Validation Rules:**
  - `title`: required, 10–500 chars.
  - `abstract`: required, 50–5000 chars.
  - `subjectCategory`: required, 2–100 chars.
  - `keywords`: required array, 1–10 items, each item 1–60 chars.
- **Business Logic:**
  1. Generate paper code using advisory-lock strategy (`JRN-YYYY-NNNN`).
  2. Create `Paper` with `status = DRAFT`, `submittingUserId = req.user.id`.
  3. Insert `AuditLog` entry (`PAPER_DRAFT_CREATED`).
- **Response `201 Created`:**

```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "paperCode": "JRN-2026-0042",
    "title": "Advances in Quantum Error Correction via Topological Qubits",
    "abstract": "...",
    "subjectCategory": "Quantum Computing",
    "keywords": ["quantum computing", "error correction", "topological"],
    "status": "DRAFT",
    "currentVersion": 1,
    "submittedAt": null,
    "createdAt": "2026-11-13T10:00:00.000Z"
  }
}
```

- **Errors:** `400 VALIDATION_ERROR`, `403 EMAIL_VERIFICATION_REQUIRED`, `503 ANNUAL_SEQUENCE_EXHAUSTED`

---

### 3.2 List Author's Papers

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)`
- **Query Parameters:**

```
?status=DRAFT&page=1&pageSize=20&sortBy=createdAt&sortOrder=desc
```

- **Validation Rules:**
  - `status`: optional, must be a valid `PaperStatus` enum value if provided.
  - `page`: optional integer ≥ 1 (default 1).
  - `pageSize`: optional integer 1–100 (default 20).
  - `sortBy`: optional, one of `createdAt | updatedAt | submittedAt | title` (default `createdAt`).
  - `sortOrder`: optional, `asc | desc` (default `desc`).
- **Business Logic:** Returns only papers where `submittingUserId = req.user.id`.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "paperCode": "JRN-2026-0042",
      "title": "...",
      "subjectCategory": "Quantum Computing",
      "status": "DRAFT",
      "currentVersion": 1,
      "authorCount": 3,
      "submittedAt": null,
      "createdAt": "2026-11-13T10:00:00.000Z",
      "updatedAt": "2026-11-13T12:00:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "totalCount": 5,
    "totalPages": 1
  }
}
```

---

### 3.3 Get Paper Details

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers/:paperId`
- **Middleware:** `authenticate` → `authorizeRole(AUTHOR)`
- **Business Logic:** Returns paper only if `submittingUserId = req.user.id`.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "paperCode": "JRN-2026-0042",
    "title": "...",
    "abstract": "...",
    "subjectCategory": "Quantum Computing",
    "keywords": ["quantum computing"],
    "status": "DRAFT",
    "currentVersion": 1,
    "submittedAt": null,
    "createdAt": "...",
    "updatedAt": "...",
    "authors": [
      {
        "id": "uuid",
        "authorOrder": 1,
        "firstName": "Ada",
        "lastName": "Lovelace",
        "email": "ada@university.edu",
        "affiliation": "University of Science",
        "country": "United Kingdom",
        "orcid": "0000-0002-1825-0097",
        "isCorresponding": true,
        "userId": "uuid-or-null"
      }
    ],
    "versions": [
      {
        "id": "uuid",
        "versionNumber": 1,
        "fileSizeBytes": "2457862",
        "fileChecksum": "sha256hex...",
        "changeSummary": null,
        "createdAt": "..."
      }
    ]
  }
}
```

- **Errors:** `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`

---

### 3.4 Update Paper Draft Metadata

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `PATCH /api/v1/papers/:paperId`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body (Zod):**

```json
{
  "title": "Updated title...",
  "abstract": "Updated abstract...",
  "subjectCategory": "Machine Learning",
  "keywords": ["ml", "deep learning"]
}
```

- **Validation Rules:**
  - All fields optional (PATCH semantics).
  - Same constraints as 3.1 when provided.
- **Business Logic:**
  - Assert `Paper.status === 'DRAFT'` → else `409 PAPER_STATUS_CONFLICT`.
  - Assert `Paper.submittingUserId === req.user.id` → else `403 PAPER_ACCESS_DENIED`.
  - Insert `AuditLog` entry (`PAPER_METADATA_UPDATED`).
- **Response `200 OK`:** Full paper object (same schema as 3.3).
- **Errors:** `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`, `409 PAPER_STATUS_CONFLICT`

---

### 3.5 Delete Paper Draft

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `DELETE /api/v1/papers/:paperId`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Business Logic:**
  - Assert `Paper.status === 'DRAFT'` → else `409 PAPER_STATUS_CONFLICT` (cannot delete submitted papers).
  - Assert `Paper.submittingUserId === req.user.id` → else `403 PAPER_ACCESS_DENIED`.
  - Delete associated `PaperVersion` file artifacts from disk storage.
  - Hard delete `Paper` record (cascades to `PaperAuthor`, `PaperVersion` via schema `onDelete: Cascade / Restrict`).
  - Insert `AuditLog` entry (`PAPER_DRAFT_DELETED`).
- **Response `200 OK`:**

```json
{
  "success": true,
  "message": "Draft manuscript deleted successfully."
}
```

- **Errors:** `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`, `409 PAPER_STATUS_CONFLICT`

---

## 4. Co-Author Management Module (`/api/v1/papers/:paperId/authors`)

### 4.1 List Paper Authors

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers/:paperId/authors`
- **Middleware:** `authenticate` → `authorizeRole(AUTHOR)`
- **Business Logic:** Ownership check on paper. Returns authors sorted by `authorOrder ASC`.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "authorOrder": 1,
      "firstName": "Ada",
      "lastName": "Lovelace",
      "email": "ada@university.edu",
      "affiliation": "University of Science",
      "country": "United Kingdom",
      "orcid": "0000-0002-1825-0097",
      "isCorresponding": true,
      "userId": "uuid-or-null"
    }
  ]
}
```

---

### 4.2 Add Co-Author

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `POST /api/v1/papers/:paperId/authors`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body (Zod):**

```json
{
  "firstName": "Charles",
  "lastName": "Babbage",
  "email": "charles@mechanics.ac.uk",
  "affiliation": "Royal Society of London",
  "country": "United Kingdom",
  "orcid": "0000-0001-0000-0001",
  "isCorresponding": false,
  "authorOrder": 2
}
```

- **Validation Rules:**
  - `firstName`, `lastName`: required, 1–100 chars.
  - `email`: required, valid email format.
  - `affiliation`: required, 2–255 chars.
  - `country`: required, 2–100 chars.
  - `orcid`: optional, regex `^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$`.
  - `isCorresponding`: required boolean.
  - `authorOrder`: required positive integer.
- **Business Logic:**
  1. Assert `Paper.status === 'DRAFT'`.
  2. Assert `Paper.submittingUserId === req.user.id`.
  3. Assert no existing `PaperAuthor` with same `email` on this paper → `409 DUPLICATE_AUTHOR_EMAIL`.
  4. Assert `authorOrder` position not already occupied → `409 AUTHOR_ORDER_CONFLICT`.
  5. If `isCorresponding = true`, assert no existing corresponding author → `409 CORRESPONDING_AUTHOR_CONFLICT`.
  6. If `email` matches an existing `User` account, link `userId`.
  7. Insert `PaperAuthor`.
  8. Insert `AuditLog` (`CO_AUTHOR_ADDED`).
- **Response `201 Created`:** Full `PaperAuthor` object.
- **Errors:** `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`, `409 PAPER_STATUS_CONFLICT`, `409 DUPLICATE_AUTHOR_EMAIL`, `409 AUTHOR_ORDER_CONFLICT`, `409 CORRESPONDING_AUTHOR_CONFLICT`

---

### 4.3 Update Co-Author

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `PATCH /api/v1/papers/:paperId/authors/:authorId`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body (Zod):** Same fields as 4.2, all optional.
- **Business Logic:**
  - Assert `Paper.status === 'DRAFT'`.
  - Assert ownership.
  - If changing `email`, assert no duplicate.
  - If changing `authorOrder`, assert position not occupied.
  - If changing `isCorresponding` to `true`, assert no other corresponding author.
  - Insert `AuditLog` (`CO_AUTHOR_UPDATED`).
- **Response `200 OK`:** Full updated `PaperAuthor` object.

---

### 4.4 Remove Co-Author

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `DELETE /api/v1/papers/:paperId/authors/:authorId`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Business Logic:**
  - Assert `Paper.status === 'DRAFT'`.
  - Assert ownership.
  - Delete `PaperAuthor` record.
  - Insert `AuditLog` (`CO_AUTHOR_REMOVED`).
- **Response `200 OK`:**

```json
{ "success": true, "message": "Co-author removed successfully." }
```

---

### 4.5 Set Corresponding Author

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `PATCH /api/v1/papers/:paperId/authors/:authorId/set-corresponding`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body:** None required.
- **Business Logic (atomic transaction):**
  1. Assert `Paper.status === 'DRAFT'`.
  2. Assert ownership.
  3. `UPDATE PaperAuthor SET isCorresponding = false WHERE paperId = :paperId` (clear all).
  4. `UPDATE PaperAuthor SET isCorresponding = true WHERE id = :authorId`.
  5. Insert `AuditLog` (`CORRESPONDING_AUTHOR_SET`).
- **Response `200 OK`:** Updated author list.

---

## 5. Manuscript File Module (`/api/v1/papers/:paperId/files`)

### 5.1 Upload Manuscript File

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `POST /api/v1/papers/:paperId/files`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf` → `multerUpload`
- **Content-Type:** `multipart/form-data`
- **Form Fields:**

```
manuscript: <file>           (required — PDF or DOCX, max 25 MB)
changeSummary: "..."         (optional string — required for version 2+, max 2000 chars)
```

- **Validation Rules:**
  - `manuscript` file: required, max 25,000,000 bytes (25 MB), MIME validated via magic bytes.
  - `changeSummary`: optional for v1, recommended for v2+, max 2000 chars.
- **Business Logic (atomic transaction after file write):**
  1. Assert `Paper.status === 'DRAFT'`.
  2. Assert `Paper.submittingUserId === req.user.id`.
  3. Validate MIME type (magic bytes check using `file-type` package).
  4. Compute SHA-256 checksum of file bytes.
  5. Generate storage key: `manuscripts/{paperId}/{newVersionId}/manuscript-{uuid}.{ext}`.
  6. Write file to disk at `UPLOAD_BASE_DIR/{storageKey}`.
  7. Generate `blindedFileKey` (anonymized copy — strip author metadata from PDF/DOCX headers, store separately).
  8. `BEGIN TRANSACTION`:
     - Compute `versionNumber = Paper.currentVersion`.  *(New upload replaces draft version; for submission workflow, only the most recent version is used.)*
     - `INSERT PaperVersion { paperId, versionNumber, manuscriptFileKey, blindedFileKey, fileChecksum, fileSizeBytes, isLocked: true }`.
     - `UPDATE Paper SET currentVersion = versionNumber, updatedAt = NOW()`.
     - `INSERT AuditLog { action: 'MANUSCRIPT_UPLOADED' }`.
  9. On transaction failure: delete orphaned files from disk.
- **Response `201 Created`:**

```json
{
  "success": true,
  "data": {
    "versionId": "uuid",
    "versionNumber": 1,
    "fileSizeBytes": "2457862",
    "fileChecksum": "sha256...",
    "createdAt": "2026-11-13T10:00:00.000Z"
  }
}
```

- **Errors:** `400 INVALID_FILE_TYPE`, `400 FILE_TOO_LARGE`, `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`, `409 PAPER_STATUS_CONFLICT`

> [!NOTE]
> Phase 4 scope: Uploading a new manuscript file creates a new `PaperVersion` record. The version number increments only when the paper advances through submission/revision cycles (Phase 5+). In Phase 4, uploading replaces the draft manuscript for the current draft cycle.

---

### 5.2 List Manuscript Versions

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers/:paperId/versions`
- **Middleware:** `authenticate` → `authorizeRole(AUTHOR)`
- **Business Logic:** Ownership check on paper. Returns all `PaperVersion` records sorted by `versionNumber ASC`.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "versionNumber": 1,
      "fileSizeBytes": "2457862",
      "fileChecksum": "sha256hex...",
      "changeSummary": null,
      "isLocked": true,
      "createdAt": "..."
    }
  ]
}
```

---

### 5.3 Download Manuscript

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers/:paperId/versions/:versionId/download`
- **Middleware:** `authenticate` (no CSRF — read-only GET)
- **Business Logic:**
  1. Load `PaperVersion` by `versionId`, assert `paperId` matches.
  2. Determine requester role:
     - `ADMIN` → serve `manuscriptFileKey` (original).
     - `AUTHOR` where `paper.submittingUserId === req.user.id` → serve `manuscriptFileKey` (original).
     - `EVALUATOR` with active `ReviewAssignment` on this paper's current round → serve `blindedFileKey` (anonymized).
     - All other cases → `403 DOWNLOAD_ACCESS_DENIED`.
  3. Stream file from disk using `fs.createReadStream()`.
  4. Set appropriate `Content-Type` and `Content-Disposition: attachment; filename="manuscript-{versionNumber}.pdf"` headers.
  5. Insert `AuditLog` entry (`MANUSCRIPT_DOWNLOADED`).
- **Response `200 OK`:** Binary file stream.
- **Errors:** `404 VERSION_NOT_FOUND`, `403 DOWNLOAD_ACCESS_DENIED`

---

## 6. Paper Submission Module

### 6.1 Pre-Submission Validation

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `GET /api/v1/papers/:paperId/validate`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)`
- **Business Logic:** Performs all pre-submission checks without mutating state.
- **Response `200 OK`:**

```json
{
  "success": true,
  "data": {
    "isReadyToSubmit": false,
    "checks": {
      "hasTitle": true,
      "hasAbstract": true,
      "hasSubjectCategory": true,
      "hasKeywords": true,
      "hasAtLeastOneAuthor": true,
      "hasCorrespondingAuthor": false,
      "hasManuscriptFile": true,
      "emailVerified": true,
      "isDraft": true
    },
    "blockers": ["hasCorrespondingAuthor: A corresponding author must be designated before submission."]
  }
}
```

---

### 6.2 Submit Manuscript

- **Status:** PLANNED (Phase 4)
- **Method / URL:** `POST /api/v1/papers/:paperId/submit`
- **Middleware:** `authenticate` → `requireVerifiedEmail` → `authorizeRole(AUTHOR)` → `validateCsrf`
- **Request Body:** None required.
- **Business Logic (all within prisma.$transaction):**
  1. Lock row: `SELECT Paper WHERE id = :paperId FOR UPDATE`.
  2. Assert `Paper.status === 'DRAFT'` → `409 SUBMISSION_ALREADY_SUBMITTED` if already submitted.
  3. Assert `Paper.submittingUserId === req.user.id` → `403 PAPER_ACCESS_DENIED`.
  4. Assert `Paper.title`, `Paper.abstract`, `Paper.subjectCategory`, `Paper.keywords` are present.
  5. Assert at least one `PaperAuthor` with `isCorresponding = true` → `422 NO_CORRESPONDING_AUTHOR`.
  6. Assert at least one `PaperVersion` exists → `422 NO_MANUSCRIPT_UPLOADED`.
  7. `UPDATE Paper SET status = 'SUBMITTED', submittedAt = NOW()`.
  8. `INSERT AuditLog { action: 'PAPER_SUBMITTED', entityType: 'Paper', entityId: paperId, details: { paperCode, title, authorCount, versionCount } }`.
  9. `INSERT Notification` for submitting author (confirmation).
  10. `INSERT Notification` for all ADMIN users (new submission alert).
- **Response `200 OK`:**

```json
{
  "success": true,
  "message": "Manuscript submitted successfully. You will receive a confirmation email shortly.",
  "data": {
    "paperCode": "JRN-2026-0042",
    "status": "SUBMITTED",
    "submittedAt": "2026-11-13T10:00:00.000Z"
  }
}
```

- **Errors:** `404 PAPER_NOT_FOUND`, `403 PAPER_ACCESS_DENIED`, `403 EMAIL_VERIFICATION_REQUIRED`, `409 SUBMISSION_ALREADY_SUBMITTED`, `409 PAPER_STATUS_CONFLICT`, `422 NO_CORRESPONDING_AUTHOR`, `422 NO_MANUSCRIPT_UPLOADED`

---

## 7. AuditLog Actions (Phase 4)

| Action Constant | Entity Type | Trigger |
|---|---|---|
| `PAPER_DRAFT_CREATED` | `Paper` | POST /papers |
| `PAPER_METADATA_UPDATED` | `Paper` | PATCH /papers/:id |
| `PAPER_DRAFT_DELETED` | `Paper` | DELETE /papers/:id |
| `CO_AUTHOR_ADDED` | `PaperAuthor` | POST /papers/:id/authors |
| `CO_AUTHOR_UPDATED` | `PaperAuthor` | PATCH /papers/:id/authors/:aid |
| `CO_AUTHOR_REMOVED` | `PaperAuthor` | DELETE /papers/:id/authors/:aid |
| `CORRESPONDING_AUTHOR_SET` | `PaperAuthor` | PATCH .../set-corresponding |
| `MANUSCRIPT_UPLOADED` | `PaperVersion` | POST /papers/:id/files |
| `MANUSCRIPT_DOWNLOADED` | `PaperVersion` | GET .../download |
| `PAPER_SUBMITTED` | `Paper` | POST /papers/:id/submit |
| `AUTHOR_PROFILE_UPDATED` | `AuthorProfile` | PATCH /author/profile |

---

## 8. Zod Schema Reference

```typescript
// Paper creation / update
const CreatePaperSchema = z.object({
  title: z.string().min(10).max(500),
  abstract: z.string().min(50).max(5000),
  subjectCategory: z.string().min(2).max(100),
  keywords: z.array(z.string().min(1).max(60)).min(1).max(10),
});

// Co-author creation
const CreatePaperAuthorSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  email: z.string().email(),
  affiliation: z.string().min(2).max(255),
  country: z.string().min(2).max(100),
  orcid: z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/).optional(),
  isCorresponding: z.boolean(),
  authorOrder: z.number().int().positive(),
});

// Author profile update
const UpdateAuthorProfileSchema = z.object({
  salutation: z.string().max(20).optional(),
  firstName: z.string().min(2).max(100).optional(),
  lastName: z.string().min(2).max(100).optional(),
  affiliation: z.string().min(2).max(255).optional(),
  department: z.string().max(255).optional(),
  country: z.string().min(2).max(100).optional(),
  orcid: z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/).optional(),
  biography: z.string().max(1000).optional(),
});

// List papers query
const ListPapersQuerySchema = z.object({
  status: z.nativeEnum(PaperStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(['createdAt', 'updatedAt', 'submittedAt', 'title']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});
```

