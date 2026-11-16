# Phase 4 — Database Design
# Manuscript Submission Engine

> **Document Version:** 1.0.0
> **Status:** Tier 2A Planning — APPROVED BASELINE
> **Phase:** 4 — Manuscript Submission Engine
> **Classification:** Internal Engineering Standard
> **Prerequisite Completed:** Phase 3F (124 tests, 100% pass rate)

---

## 1. Schema Audit: Existing Models

> [!IMPORTANT]
> The existing Prisma schema is **already complete** for Phase 4 requirements. No new Prisma models are needed. No new enum values are needed. This section documents the exact current state.

### 1.1 `Paper` Model — Current Schema

```prisma
model Paper {
  id               String      @id @default(uuid()) @db.VarChar(36)
  paperNumber      Int         @unique @default(autoincrement())
  paperCode        String      @unique @db.VarChar(20)
  submittingUserId String      @db.VarChar(36)
  submittingUser   User        @relation("PaperSubmittingUser", fields: [submittingUserId], references: [id], onDelete: Restrict)
  title            String      @db.VarChar(500)
  abstract         String      @db.Text
  subjectCategory  String      @db.VarChar(100)
  keywords         String[]
  status           PaperStatus @default(DRAFT)
  currentVersion   Int         @default(1)
  submittedAt      DateTime?   @db.Timestamptz
  createdAt        DateTime    @default(now()) @db.Timestamptz
  updatedAt        DateTime    @updatedAt @db.Timestamptz

  // Reverse Relations
  authors      PaperAuthor[]
  versions     PaperVersion[]
  reviewRounds ReviewRound[]
  decisions    EditorialDecision[]
  publication  Publication?
  conflicts    ConflictOfInterest[]

  @@index([submittingUserId])
  @@index([status])
  @@index([subjectCategory])
}
```

**Fields available for Phase 4:**

| Field | Type | Purpose |
|---|---|---|
| `id` | UUID | Primary key |
| `paperNumber` | Int (autoincrement) | Internal numeric sequence |
| `paperCode` | String UNIQUE | Human-readable ID (`JRN-YYYY-NNNN`) |
| `submittingUserId` | FK → User | Account owner — DISTINCT from PaperAuthor |
| `title` | String(500) | Paper title |
| `abstract` | Text | Full abstract |
| `subjectCategory` | String(100) | Subject area / discipline |
| `keywords` | String[] | Keyword tags |
| `status` | PaperStatus enum | Current FSM status |
| `currentVersion` | Int | Tracks latest version number |
| `submittedAt` | Timestamptz | Timestamp of first formal submission |
| `createdAt`, `updatedAt` | Timestamptz | Standard audit timestamps |

> [!NOTE]
> `submittingUserId` is intentionally separate from `PaperAuthor` records per AGENTS.md Rule 4. The submitting user account holder is NOT automatically a named author. Authors (including the submitting user) are managed exclusively through `PaperAuthor` records.

---

### 1.2 `PaperAuthor` Model — Current Schema

```prisma
model PaperAuthor {
  id              String               @id @default(uuid()) @db.VarChar(36)
  paperId         String               @db.VarChar(36)
  paper           Paper                @relation(fields: [paperId], references: [id], onDelete: Cascade)
  userId          String?              @db.VarChar(36)
  user            User?                @relation("UserPaperAuthor", fields: [userId], references: [id], onDelete: SetNull)
  authorOrder     Int
  firstName       String               @db.VarChar(100)
  lastName        String               @db.VarChar(100)
  email           String               @db.VarChar(255)
  affiliation     String               @db.VarChar(255)
  country         String               @db.VarChar(100)
  orcid           String?              @db.VarChar(19)
  isCorresponding Boolean              @default(false)
  conflicts       ConflictOfInterest[]

  @@unique([paperId, authorOrder])
  @@unique([id, paperId])
  @@index([email])
  @@index([userId])
}
```

**Key invariants enforced by schema:**

- `@@unique([paperId, authorOrder])` — No two authors can share the same position within one paper.
- `userId` is nullable — External co-authors without system accounts are fully supported.
- `isCorresponding` — Exactly one `true` per paper must be enforced at the **application layer** (not by DB constraint alone), since PostgreSQL partial unique indexes are not natively expressed in Prisma DSL. The service layer must validate this before commit.

> [!CAUTION]
> **Corresponding author invariant is NOT enforced by a database unique constraint in the current schema.** The service layer (`PaperAuthorService`) must reject any attempt to set a second `isCorresponding = true` while another already exists.

---

### 1.3 `PaperVersion` Model — Current Schema

```prisma
model PaperVersion {
  id                String   @id @default(uuid()) @db.VarChar(36)
  paperId           String   @db.VarChar(36)
  paper             Paper    @relation(fields: [paperId], references: [id], onDelete: Restrict)
  versionNumber     Int
  manuscriptFileKey String   @db.VarChar(500)
  blindedFileKey    String   @db.VarChar(500)
  rebuttalFileKey   String?  @db.VarChar(500)
  changeSummary     String?  @db.Text
  fileSizeBytes     BigInt
  fileChecksum      String   @db.VarChar(64)
  isLocked          Boolean  @default(true)
  createdAt         DateTime @default(now()) @db.Timestamptz

  // Reverse Relations
  reviewRounds ReviewRound[]

  @@unique([paperId, versionNumber])
  @@unique([id, paperId])
  @@index([paperId])
}
```

**Key design decisions:**

| Field | Purpose |
|---|---|
| `manuscriptFileKey` | Storage key for the **original** (non-anonymized) manuscript |
| `blindedFileKey` | Storage key for the **anonymized** version served to evaluators |
| `rebuttalFileKey` | Optional rebuttal/response letter for revision rounds |
| `fileSizeBytes` | BigInt — supports files up to petabyte scale |
| `fileChecksum` | SHA-256 hex digest (64 chars) for integrity verification |
| `isLocked` | `true` by default — versions are immutable on creation (AGENTS.md Rule 12) |
| `changeSummary` | Optional text summary of changes in revision versions |

> [!WARNING]
> `PaperVersion.isLocked = true` on creation means **all versions are locked immediately**. The application should NOT rely on toggling `isLocked` to false for editing — draft manuscript handling occurs at the `Paper` level (DRAFT status), not by unlocking version records.

---

## 2. Schema Gap Analysis

After comparing the existing schema against Phase 4 requirements:

| Requirement | Covered by existing schema? | Notes |
|---|---|---|
| Paper CRUD (title, abstract, keywords, subject) | ✅ Yes | All fields exist on `Paper` |
| Subject category / discipline | ✅ Yes | `subjectCategory` VARCHAR(100) |
| Multi-author management | ✅ Yes | `PaperAuthor` model complete |
| External co-authors (no account) | ✅ Yes | `userId` nullable on `PaperAuthor` |
| Corresponding author flag | ✅ Yes | `isCorresponding` on `PaperAuthor` |
| Author ordering | ✅ Yes | `authorOrder` with unique constraint |
| Manuscript file upload (original) | ✅ Yes | `manuscriptFileKey` on `PaperVersion` |
| Anonymized manuscript for reviewers | ✅ Yes | `blindedFileKey` on `PaperVersion` |
| Rebuttal/response letter | ✅ Yes | `rebuttalFileKey` optional |
| File integrity checksum | ✅ Yes | `fileChecksum` SHA-256 |
| File size tracking | ✅ Yes | `fileSizeBytes` BigInt |
| Immutable versioning | ✅ Yes | `isLocked = true` + unique constraint |
| Paper code (JRN-YYYY-NNNN) | ✅ Yes | `paperCode` UNIQUE VARCHAR(20) |
| Submission timestamp | ✅ Yes | `submittedAt` |
| Full status FSM | ✅ Yes | `PaperStatus` enum complete |
| Audit trail | ✅ Yes | `AuditLog` model complete |

**Conclusion: Zero new Prisma migrations are required for Phase 4 Tier 2B implementation.**

---

## 3. Entity Relationship Diagram

```mermaid
erDiagram
    User {
        string id PK
        string email
        string role
        boolean isEmailVerified
    }
    AuthorProfile {
        string id PK
        string userId FK
        string firstName
        string lastName
        string affiliation
        string country
        string orcid
    }
    Paper {
        string id PK
        int paperNumber
        string paperCode
        string submittingUserId FK
        string title
        string abstract
        string subjectCategory
        string[] keywords
        PaperStatus status
        int currentVersion
        datetime submittedAt
    }
    PaperAuthor {
        string id PK
        string paperId FK
        string userId FK_nullable
        int authorOrder
        string firstName
        string lastName
        string email
        string affiliation
        boolean isCorresponding
        string orcid
    }
    PaperVersion {
        string id PK
        string paperId FK
        int versionNumber
        string manuscriptFileKey
        string blindedFileKey
        string rebuttalFileKey
        BigInt fileSizeBytes
        string fileChecksum
        boolean isLocked
    }
    AuditLog {
        string id PK
        string userId FK_nullable
        string action
        string entityType
        string entityId
        json details
    }

    User ||--o{ Paper : "submits (submittingUserId)"
    User ||--o| AuthorProfile : "has profile"
    Paper ||--o{ PaperAuthor : "has authors"
    Paper ||--o{ PaperVersion : "has versions"
    User }o--o{ PaperAuthor : "linked account (nullable)"
    User ||--o{ AuditLog : "generates"
    Paper ||--o{ AuditLog : "generates"
```

---

## 4. Paper Code Generation Design

### 4.1 Format
```
JRN-YYYY-NNNN
```
- `JRN` — Journal prefix (static).
- `YYYY` — 4-digit year at time of paper creation.
- `NNNN` — Zero-padded 4-digit sequence number, **per year**, starting at 0001.

**Examples:** `JRN-2026-0001`, `JRN-2026-0042`, `JRN-2027-0001`

### 4.2 Concurrency-Safe Generation Strategy

**Chosen approach: Advisory Lock + MAX(paperNumber) + Retry**

Rationale: Prisma does not natively support PostgreSQL sequences per year. Creating one sequence per year would require raw SQL DDL executed outside Prisma migrations. The advisory lock + retry approach is portable, deterministic, and testable using existing Prisma infrastructure.

**Algorithm:**

```
BEGIN TRANSACTION
  1. Acquire PostgreSQL advisory lock on hash("paper_code_generation")
  2. SELECT COUNT(*) FROM "Paper" WHERE "paperCode" LIKE 'JRN-{YEAR}-%'
     → sequence = COUNT + 1
  3. IF sequence > 9999 THEN
       RELEASE LOCK; THROW SequenceExhaustedError
  4. code = `JRN-${YEAR}-${sequence.toString().padStart(4, '0')}`
  5. INSERT Paper with paperCode = code
  6. IF unique constraint violation THEN
       RELEASE LOCK; RETRY (max 3 retries)
  7. RELEASE LOCK; COMMIT
```

**Advisory lock key:** `pg_advisory_xact_lock(hashtext('paper_code_gen_' || YEAR))`
- Lock is transaction-scoped — released automatically on commit or rollback.
- Serializes all paper creation within the same year at the DB level.
- Cross-process safe (all Node.js instances share the same PostgreSQL advisory lock space).

**Sequence exhaustion (> 9999 papers/year):**
- Return HTTP 503 with error code `ANNUAL_SEQUENCE_EXHAUSTED`.
- Alert should be triggered well before this limit (e.g., at 9000).
- Future extension: extend to `NNNNN` (5 digits) via a migration that widens `paperCode VARCHAR(20)`.

### 4.3 paperNumber vs paperCode

| Field | Type | Purpose |
|---|---|---|
| `paperNumber` | Int (autoincrement) | Internal, monotonically increasing global sequence (never resets) |
| `paperCode` | String | Human-readable, year-scoped, public-facing ID |

---

## 5. File Storage Design

### 5.1 Storage Key Structure

```
manuscripts/{paperId}/{versionId}/manuscript-{uuid}.{ext}
manuscripts/{paperId}/{versionId}/blinded-{uuid}.{ext}
manuscripts/{paperId}/{versionId}/rebuttal-{uuid}.{ext}
```

- Base directory: `UPLOAD_BASE_DIR` environment variable (e.g., `./storage/manuscripts` in development, an S3 bucket path in production).
- UUIDs prevent path collisions and enumeration attacks.
- Extensions are derived from validated MIME type — not from the original filename.

### 5.2 File Integrity

Each uploaded file must have its SHA-256 checksum computed server-side and stored in `PaperVersion.fileChecksum` immediately on upload. This enables:
- Tamper detection during download.
- Deduplication detection if the same file is re-uploaded.

### 5.3 Allowed MIME Types

| Format | MIME Type | Magic Bytes |
|---|---|---|
| PDF | `application/pdf` | `%PDF` (25 50 44 46) |
| DOCX | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | PK magic (50 4B 03 04) |

> [!CAUTION]
> File extension alone is **never** trusted. The `file-type` package must validate magic bytes for every upload. Files with mismatched extensions (e.g., `.pdf` containing an executable) must be rejected with `400 INVALID_FILE_TYPE`.

### 5.4 Download Authorization Matrix

| Requester Role | Owns Paper? | Active Assignment? | File Served |
|---|---|---|---|
| AUTHOR | Yes | — | `manuscriptFileKey` (original) |
| AUTHOR | No | — | 403 FORBIDDEN |
| EVALUATOR | — | ACCEPTED/IN_PROGRESS/SUBMITTED | `blindedFileKey` (anonymized) |
| EVALUATOR | — | No active assignment | 403 FORBIDDEN |
| ADMIN | — | — | `manuscriptFileKey` (original) |

---

## 6. Transaction Boundaries

### 6.1 Paper Submission Transaction

The `POST /papers/:paperId/submit` endpoint must execute the following atomically:

```
prisma.$transaction([
  1. SELECT Paper WHERE id = paperId FOR UPDATE (row lock)
  2. ASSERT Paper.status === 'DRAFT'
  3. ASSERT Paper has at least 1 PaperAuthor with isCorresponding = true
  4. ASSERT Paper has at least 1 PaperVersion (uploaded manuscript)
  5. UPDATE Paper SET status = 'SUBMITTED', submittedAt = NOW()
  6. INSERT AuditLog { action: 'PAPER_SUBMITTED', entityType: 'Paper', entityId: paperId, ... }
  7. INSERT Notification { userId: submittingUserId, type: 'PAPER_SUBMITTED', ... }
  8. INSERT Notification { admin users, type: 'PAPER_SUBMITTED', ... }
])
```

**If any step fails:** Full rollback, no partial state.

### 6.2 Paper Draft Update Transaction

Metadata edits (title, abstract, keywords, subject) are single-row updates and do not require multi-step transactions. However, they must:
1. Assert `Paper.status === 'DRAFT'` before any write.
2. Assert `Paper.submittingUserId === req.user.id` for ownership.
3. Generate an `AuditLog` entry.

### 6.3 Manuscript Upload Transaction

File upload creates a new `PaperVersion` record. Must execute atomically:
```
prisma.$transaction([
  1. SELECT Paper WHERE id = paperId FOR UPDATE
  2. ASSERT Paper.status === 'DRAFT'
  3. ASSERT Paper.submittingUserId === req.user.id
  4. Compute versionNumber = currentMaxVersion + 1
  5. Store file to disk (outside transaction — file I/O before record creation)
  6. INSERT PaperVersion { versionNumber, manuscriptFileKey, blindedFileKey, ... }
  7. UPDATE Paper SET currentVersion = versionNumber
  8. INSERT AuditLog { action: 'MANUSCRIPT_UPLOADED', ... }
])
```

> [!WARNING]
> File I/O must happen **before** the transaction. If the DB transaction fails, the orphaned file on disk must be cleaned up synchronously in a catch block. If the cleanup also fails, log the orphaned path for manual remediation. Never let a DB transaction block on file I/O.

---

## 7. Indexing Strategy

| Index | Table | Fields | Rationale |
|---|---|---|---|
| Existing | `Paper` | `submittingUserId` | Author's paper list queries |
| Existing | `Paper` | `status` | Admin screening / filter queries |
| Existing | `Paper` | `subjectCategory` | Evaluator matching queries (Phase 5) |
| Existing | `PaperAuthor` | `email` | Conflict of interest lookups |
| Existing | `PaperAuthor` | `userId` | Linked account lookups |
| Existing | `PaperVersion` | `paperId` | Version list queries |
| To add via migration | `PaperAuthor` | `(paperId, isCorresponding)` | Corresponding author lookup |

> [!NOTE]
> The `(paperId, isCorresponding)` partial index is the only additional index to consider. It is a **performance index** only — the corresponding author business rule is enforced at the service layer, not via a unique constraint.

---

## 8. Migration Plan

**Migration required for Phase 4: None.**

The existing schema is fully sufficient for Phase 4. If the `(paperId, isCorresponding)` performance index is desired, it can be added via a non-destructive additive migration:

```sql
-- Migration: add_paper_author_corresponding_index
-- Non-destructive additive operation. Zero downtime.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaperAuthor_paperId_isCorresponding_idx"
  ON "PaperAuthor" ("paperId", "isCorresponding");
```

This migration **does not alter any existing data** and can be applied at any point.

---

## 9. Data Integrity Verification Checklist

Before Tier 2B implementation begins, the following must be confirmed in the development database:

- [ ] `Paper` table exists with all Phase 4 required fields.
- [ ] `PaperAuthor` table exists with nullable `userId`, `authorOrder`, `isCorresponding`.
- [ ] `PaperVersion` table exists with `manuscriptFileKey`, `blindedFileKey`, `fileChecksum`, `fileSizeBytes`, `isLocked`.
- [ ] `PaperStatus` enum contains `DRAFT` and `SUBMITTED`.
- [ ] `AuditLog` table is append-only (PostgreSQL trigger preventing UPDATE/DELETE).
- [ ] `@@unique([paperId, versionNumber])` constraint on `PaperVersion`.
- [ ] `@@unique([paperId, authorOrder])` constraint on `PaperAuthor`.
- [ ] `paperCode` has `@unique` constraint on `Paper`.

