# Database Architecture & Relational Design Document
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.6.0  
> **Status:** Refined Architectural Blueprint & Database Specification. 1.4.0 refreshes `Publication` and adds the journal
> archive (sections 4.13 and 4.19–4.22). 1.5.0 adds editorial direct publication (sections 4.5, 4.8 and 4.12). 1.6.0
> (2026-12-09) records that `JournalSettings` (§4.19) was dropped and multi-journal/conference/step-up/evaluator-continuity
> added a dozen entities this document does not describe in full (§4.19a points to the schema and each feature's own design
> doc rather than re-deriving columns here). Sections 4.1–4.18, 4.20–4.26 have not been re-checked against later migrations;
> `apps/api/prisma/schema.prisma` and the migrations remain the authority.  
> **Database Engine:** PostgreSQL 15+  
> **ORM & Migration Tool:** Prisma ORM  
> **Classification:** Relational Schema & Integrity Specification

---

## 1. Executive Summary & Design Principles

The database design provides a resilient, relational foundation for academic peer-review management. It strictly enforces:
1. **Academic Confidentiality & Double-Blind Partitioning:** Logical separation of author attribution and reviewer evaluations.
2. **Reviewer Slot & Reassignment Architecture:** Exactly two evaluator positions (Slot 1 and Slot 2) per review round, preserving historical assignments while enforcing single-active-assignment integrity per slot via PostgreSQL partial unique indexes.
3. **Submitting User vs. Co-Author Decoupling:** Dedicated `submittingUserId` for system account ownership; `PaperAuthor` supports multiple authors, external co-authors without system accounts (`userId` nullable), and exactly one corresponding author per paper via partial unique indexing and service checks.
4. **Composite Relational Integrity:** Manuscript revisions create immutable version snapshots ($v1, v2, \dots, vn$). Composite foreign key constraints ensure review rounds can only evaluate versions that strictly belong to the same paper.
5. **Decoupled Workflow States & Recommendation Independence:** Complete separation between `PaperStatus`, `AssignmentStatus`, `ReviewRecommendation`, and `EditorialDecisionType`.
6. **Append-Only Editorial Decision History:** Multi-decision history per round with self-referencing overrides, non-empty justification logging, and a single active decision enforced by partial unique indexes.
7. **Permanent Audit & Immutability:** Write-once tables (`AuditLog`, `EditorialDecision`, submitted `Review`, locked `PaperVersion`) guarded by `RESTRICT` deletion rules and PostgreSQL immutability triggers.

---

## 2. Complete Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    User ||--o| AuthorProfile : "has profile"
    User ||--o| EvaluatorExpertise : "has expertise"
    User ||--o{ UserSession : "has sessions"
    User ||--o{ AuthToken : "has verification and reset tokens"
    User ||--o{ Paper : "submits as account owner (submittingUserId)"
    User ||--o{ PaperAuthor : "linked to optional profile (userId)"
    User ||--o{ ReviewAssignment : "assigned to evaluate (evaluatorId)"
    User ||--o{ EditorialDecision : "issues decision as editor (editorId)"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "triggers action (userId)"
    User ||--o{ ConflictOfInterest : "declares conflict (evaluatorId)"

    Paper ||--|{ PaperAuthor : "has authors (1..N)"
    Paper ||--|{ PaperVersion : "has immutable versions (1..N)"
    Paper ||--o{ ReviewRound : "undergoes rounds (1..N)"
    Paper ||--o{ EditorialDecision : "receives decisions"
    Paper ||--o| Publication : "published as (0..1)"
    Volume ||--o{ Issue : "contains"
    Issue |o--o{ Publication : "lists in order (0..N)"
    Issue ||--o{ ReleaseEmail : "release e-mail outbox"
    Publication ||--o{ ReleaseEmail : "announced by"
    Paper ||--o{ ConflictOfInterest : "subject of conflict"

    PaperVersion ||--o{ ReviewRound : "evaluated in (composite FK: id, paperId)"

    PaperAuthor ||--o{ ConflictOfInterest : "referenced in (optional paperAuthorId)"

    ReviewRound ||--|{ ReviewAssignment : "contains exactly 2 slots (1..N historical)"
    ReviewRound ||--o{ EditorialDecision : "concludes with (1..N history, 1 active)"

    ReviewAssignment ||--o| Review : "produces (0..1)"
    ReviewAssignment ||--o| InvitationToken : "invitation linked via (0..1)"

    Review ||--|{ ReviewScore : "scored across 6 criteria (6 exactly)"

    UserSession ||--o| UserSession : "rotated to successor (replacedBySessionId)"

    EditorialDecision ||--o| EditorialDecision : "overrides previous (previousDecisionId)"

    User ||--o{ Conference : "creates (createdById)"
    Conference ||--|{ ConferenceTrack : "has tracks (1..N)"
    Conference ||--o{ ConferenceFile : "has files (CFP, guidelines, template)"
    Conference ||--o{ ConferenceDeadlineExtension : "grants extensions"
    Conference ||--o{ Paper : "receives submissions (conferenceId)"
    ConferenceTrack ||--o{ Paper : "classifies (composite FK: id, conferenceId)"
    User ||--o{ ConferenceDeadlineExtension : "may be extended individually (authorUserId)"
```

---

## 3. Enumerated Types (Enums)

```sql
-- Role definitions
CREATE TYPE "UserRole" AS ENUM ('AUTHOR', 'EVALUATOR', 'ADMIN');

-- Paper lifecycle status
CREATE TYPE "PaperStatus" AS ENUM (
  'DRAFT',
  'SUBMITTED',
  'ADMIN_SCREENING',
  'DESK_REJECTED',
  'AWAITING_REVIEWER_ASSIGNMENT',
  'UNDER_REVIEW',
  'REVIEWS_COMPLETED',
  'DECISION_PENDING',
  'REVISION_REQUIRED',
  'REVISION_SUBMITTED',
  'ACCEPTED',
  'REJECTED',
  'IN_PRODUCTION',
  'PUBLISHED',
  'WITHDRAWAL_REQUESTED',
  'WITHDRAWN'
);

-- Evaluator assignment status
CREATE TYPE "AssignmentStatus" AS ENUM (
  'INVITED',
  'ACCEPTED',
  'DECLINED',
  'IN_PROGRESS',
  'SUBMITTED',
  'CANCELLED'
);

-- Evaluator recommendation (independent review outcome)
CREATE TYPE "ReviewRecommendation" AS ENUM (
  'ACCEPT',
  'MINOR_REVISION',
  'MAJOR_REVISION',
  'REJECT'
);

-- Admin editorial decision verdict
CREATE TYPE "EditorialDecisionType" AS ENUM (
  'ACCEPT',
  'MINOR_REVISION',
  'MAJOR_REVISION',
  'REJECT'
);

-- Review evaluation criteria (standard 6 criteria, scored 1 to 5)
CREATE TYPE "ScoreCriterion" AS ENUM (
  'RESEARCH_ORIGINALITY',
  'TECHNICAL_QUALITY',
  'METHODOLOGY',
  'RESULTS_ANALYSIS',
  'WRITING_PRESENTATION',
  'REFERENCES_CITATIONS'
);

-- Review round status
CREATE TYPE "RoundStatus" AS ENUM (
  'PENDING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED'  -- closed unfinished by editorial direct publication
);

-- Invitation token purpose
CREATE TYPE "InvitationPurpose" AS ENUM (
  'EVALUATOR_REGISTRATION',
  'REVIEW_INVITATION'
);

-- Notification types
CREATE TYPE "NotificationType" AS ENUM (
  'PAPER_SUBMITTED',
  'DESK_SCREENING_UPDATE',
  'REVIEW_INVITATION',
  'REVIEW_SUBMITTED',
  'REVISION_REQUESTED',
  'REVISION_SUBMITTED',
  'EDITORIAL_DECISION',
  'PAPER_PUBLISHED',
  'ASSIGNMENT_REMINDER',
  'ASSIGNMENT_UPDATE',
  'WITHDRAWAL_UPDATE',
  'ARCHIVE_UPDATE'
);

-- Editorial direct publication
CREATE TYPE "ReviewPath" AS ENUM ('PEER_REVIEWED', 'EDITORIAL_DIRECT');
CREATE TYPE "DecisionBasis" AS ENUM ('PEER_REVIEW', 'EDITORIAL_DIRECT');
CREATE TYPE "ArticleType" AS ENUM ('RESEARCH', 'EDITORIAL', 'INVITED', 'COMMENTARY', 'PROCEEDINGS', 'CORRECTION', 'OTHER');

-- Journal archive
CREATE TYPE "PublicationFrequency" AS ENUM ('MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL', 'CONTINUOUS');
CREATE TYPE "VolumeStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');
CREATE TYPE "IssueStatus" AS ENUM ('DRAFT', 'OPEN', 'SCHEDULED', 'RELEASED', 'CLOSED');
CREATE TYPE "ReleaseEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- Authentication token types
CREATE TYPE "AuthTokenType" AS ENUM (
  'EMAIL_VERIFICATION',
  'PASSWORD_RESET'
);

-- Conference submission (AGENTS.md §3.4, phases C1+C2)
CREATE TYPE "SubmissionTarget" AS ENUM ('JOURNAL', 'CONFERENCE');
CREATE TYPE "ConferenceStatus" AS ENUM (
  'DRAFT', 'PUBLISHED', 'SUBMISSIONS_CLOSED', 'IN_REVIEW', 'DECISIONS_RELEASED',
  'CAMERA_READY', 'CONFERENCE_HELD', 'PROCEEDINGS_PUBLISHED', 'ARCHIVED'
);
CREATE TYPE "ConferenceFileKind" AS ENUM ('CALL_FOR_PAPERS', 'GUIDELINES', 'TEMPLATE', 'OTHER');
CREATE TYPE "AttendanceMode" AS ENUM ('IN_PERSON', 'VIRTUAL', 'HYBRID');
```

---

## 4. Entity Schema Specifications

### 4.1. `User` Entity
Central identity model for Authors, Evaluators, and Editors/Admins.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key (UUIDv4) |
| `email` | `VARCHAR(255)` | No | — | Unique, Indexed, Normalized Lowercase |
| `passwordHash` | `VARCHAR(255)` | No | — | Argon2id or Bcrypt hash (min 12 rounds) |
| `role` | `UserRole` | No | `'AUTHOR'` | RBAC system role |
| `isEmailVerified` | `BOOLEAN` | No | `FALSE` | Email verification flag |
| `emailVerifiedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp of verification (NULL for legacy) |
| `isActive` | `BOOLEAN` | No | `TRUE` | Soft deactivation toggle |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Creation timestamp |
| `updatedAt` | `TIMESTAMPTZ` | No | `NOW()` | Modification timestamp |

- **Indexes & Constraints:**
  - `UNIQUE INDEX idx_users_email (email)`
  - `INDEX idx_users_role (role)`
  - **Email Verification Consistency Check:**
    ```sql
    CHECK ("isEmailVerified" = TRUE OR "emailVerifiedAt" IS NULL)
    ```
    *Guarantees that unverified accounts can never possess a verification timestamp, while safely permitting legacy pre-verified accounts to retain NULL.*
- **Deletion Rule:** `RESTRICT` on all foreign key references. Users cannot be deleted once linked to papers, reviews, or audit records. Deactivation via `isActive = FALSE`.
- **Admin Provisioning Governance:** Admin accounts must never be created through public registration. Initial administrator accounts are provisioned exclusively via a secure bootstrap CLI (`npm run admin:bootstrap`) using environment variables. Database migrations must define schema only and must never contain credentials or seed data.

---

### 4.2. `AuthorProfile` Entity
Academic profile details for submitting researchers.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `User(id)` |
| `salutation` | `VARCHAR(20)` | Yes | `NULL` | Dr., Prof., Mr., Ms. |
| `firstName` | `VARCHAR(100)` | No | — | Author's first name |
| `lastName` | `VARCHAR(100)` | No | — | Author's last name |
| `affiliation` | `VARCHAR(255)` | No | — | Primary University or Institution |
| `department` | `VARCHAR(255)` | Yes | `NULL` | Department or Research Faculty |
| `country` | `VARCHAR(100)` | No | — | Country of institutional affiliation |
| `orcid` | `VARCHAR(19)` | Yes | `NULL` | Formatted ORCID (e.g., `0000-0002-1825-0097`) |
| `biography` | `TEXT` | Yes | `NULL` | Academic biographical statement |

- **Indexes:**
  - `UNIQUE INDEX idx_author_profiles_userId (userId)`
  - `INDEX idx_author_profiles_affiliation (affiliation)`
- **Deletion Rule:** `CASCADE` if parent `User` is removed prior to paper submission.

---

### 4.3. `EvaluatorExpertise` Entity
Subject-matter tags and capacity rules for peer reviewers.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `User(id)` |
| `discipline` | `VARCHAR(100)` | No | — | Primary scientific discipline |
| `specializations` | `TEXT[]` | No | `'{}'` | Array of keywords / research topics |
| `maxActiveReviews`| `INTEGER` | No | `3` | Maximum concurrent assignments allowed |
| `isAvailable` | `BOOLEAN` | No | `TRUE` | Reviewer availability flag |

- **Indexes:**
  - `UNIQUE INDEX idx_evaluator_expertise_userId (userId)`
  - `INDEX idx_evaluator_expertise_discipline (discipline)`
- **Deletion Rule:** `CASCADE` on `User(id)`.

---

### 4.4. `InvitationToken` Entity
Cryptographically secure single-use tokens for evaluator onboarding and review invitations.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `email` | `VARCHAR(255)` | No | — | Target recipient email |
| `tokenHash` | `VARCHAR(255)` | No | — | Unique SHA-256 token hash |
| `purpose` | `InvitationPurpose`| No | — | `'EVALUATOR_REGISTRATION'` or `'REVIEW_INVITATION'` |
| `assignmentId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `ReviewAssignment(id)` |
| `expiresAt` | `TIMESTAMPTZ` | No | — | Expiration timestamp (e.g. 7 days) |
| `usedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Consumption timestamp |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Generation timestamp |

- **Indexes:**
  - `UNIQUE INDEX idx_invitation_tokens_tokenHash (tokenHash)`
  - `INDEX idx_invitation_tokens_email (email)`
  - `INDEX idx_invitation_tokens_assignmentId (assignmentId)`
- **Deletion Rule:** `SET NULL` on `ReviewAssignment`.

---

### 4.5. `Paper` Entity
The core research manuscript submission container.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperNumber` | `INTEGER` | No | Generated | Monotonic sequence integer (1001, 1002...) |
| `paperCode` | `VARCHAR(20)` | No | — | Unique human-friendly code (e.g., `'JRN-2026-0001'`) |
| `submittingUserId`| `VARCHAR(36)` | No | — | FK $\to$ `User(id)` (Account owner managing submission) |
| `title` | `VARCHAR(500)` | No | — | Full manuscript title |
| `abstract` | `TEXT` | No | — | Research abstract (100–3000 chars) |
| `subjectCategory`| `VARCHAR(100)` | **Yes** | — | Academic discipline classification. Nullable since a conference paper uses `trackId` instead (exactly one of the two is set — `chk_paper_subject_category_required_for_journal`) |
| `keywords` | `TEXT[]` | No | `'{}'` | Array of 3–8 research keywords |
| `status` | `PaperStatus` | No | `'DRAFT'` | FSM lifecycle state |
| `submissionTarget` | `SubmissionTarget` | No | `'JOURNAL'` | AGENTS.md §3.4 (phases C1+C2). `chk_paper_conference_target` requires `conferenceId`/`trackId` set together iff `CONFERENCE`. Checked once at creation; never changes afterwards (no route offers it) |
| `conferenceId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `Conference(id)` `RESTRICT`; set only for a conference paper |
| `trackId` | `VARCHAR(36)` | Yes | `NULL` | Composite FK $\to$ `ConferenceTrack(id, conferenceId)` `RESTRICT` (same pattern as `PaperVersion`/`ReviewRound`'s composite FKs below) |
| `conferenceSequence` | `INTEGER` | Yes | `NULL` | The `NNNN` part of a conference paper's code (`ACRONYMYY-NNNN`), assigned under a per-conference `pg_advisory_xact_lock` (collision-safe under concurrency) |
| `reviewPath` | `ReviewPath` | No | `'PEER_REVIEWED'` | Drives the public notice. `trg_guard_paper_review_path`: a paper cannot be created on the direct path; it moves there once, before production, only with a current direct decision; never back |
| `articleType` | `ArticleType` | Yes | `NULL` | Optional |
| `currentVersion` | `INTEGER` | No | `1` | Monotonically incrementing version count ($1, 2, \dots$) |
| `submittedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp of initial formal submission |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Initial draft creation timestamp |
| `updatedAt` | `TIMESTAMPTZ` | No | `NOW()` | Last modified timestamp |

- **Indexes & Constraints:**
  - `UNIQUE INDEX idx_papers_paperCode (paperCode)`
  - `UNIQUE INDEX idx_papers_paperNumber (paperNumber)`
  - `INDEX idx_papers_submittingUserId (submittingUserId)`
  - `INDEX idx_papers_status (status)`
  - `INDEX (reviewPath)`
  - `trg_guard_paper_publication_gate`: besides the status order, entering `IN_PRODUCTION` or `PUBLISHED` requires
    `fn_publication_evidence_ok` (Rule 14, section 4.12).
  - `INDEX idx_papers_subjectCategory (subjectCategory)`
  - `INDEX (submissionTarget)`, `INDEX (conferenceId)`, `INDEX (trackId, conferenceId)`
  - `fn_guard_conference_paper_status` / `trg_guard_conference_paper_status`: refuses any status beyond
    `AWAITING_REVIEWER_ASSIGNMENT` for a `CONFERENCE` paper in this phase — the database-level third layer behind
    the service guard and every journal-only route's own check (AGENTS.md §3.4; section 6.3 below)
- **Deletion Rule:** `RESTRICT`. Papers cannot be hard-deleted once submitted; withdrawals transition status to `WITHDRAWN`.

---

### 4.6. `PaperAuthor` Entity
Multi-author contributor order, affiliations, and contact details.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `userId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `User(id)` (Nullable for co-authors without account) |
| `authorOrder` | `INTEGER` | No | — | Contributor sequence order on manuscript (1, 2, 3...) |
| `firstName` | `VARCHAR(100)` | No | — | Author given name |
| `lastName` | `VARCHAR(100)` | No | — | Author family name |
| `email` | `VARCHAR(255)` | No | — | Contact email address |
| `affiliation` | `VARCHAR(255)` | No | — | Institutional affiliation |
| `country` | `VARCHAR(100)` | No | — | Country of institution |
| `orcid` | `VARCHAR(19)` | Yes | `NULL` | ORCID identifier |
| `isCorresponding`| `BOOLEAN` | No | `FALSE` | Corresponding author flag |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_paper_author_order (paperId, authorOrder)`
  - `INDEX idx_paper_author_email (email)`
  - `INDEX idx_paper_author_userId (userId)`
  - **Single Corresponding Author Partial Unique Index:**
    ```sql
    CREATE UNIQUE INDEX idx_one_corresponding_author_per_paper 
    ON "PaperAuthor" ("paperId") 
    WHERE "isCorresponding" = TRUE;
    ```
- **Service Enforcement:** The backend service enforces that `COUNT(PaperAuthor WHERE isCorresponding = TRUE) === 1` before a paper can transition from `DRAFT` to `SUBMITTED`.
- **Deletion Rule:** `CASCADE` on `Paper(id)` while in `DRAFT`; `RESTRICT` once submitted.

---

### 4.7. `PaperVersion` Entity
Immutable snapshot of manuscript files, rebuttal letters, and version metadata.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `versionNumber` | `INTEGER` | No | — | Monotonically incrementing ($1, 2, 3\dots$) |
| `manuscriptFileKey`| `VARCHAR(500)`| No | — | Storage path to original full manuscript file |
| `blindedFileKey` | `VARCHAR(500)`| No | — | Storage path to anonymized manuscript file |
| `rebuttalFileKey` | `VARCHAR(500)`| Yes | `NULL` | Storage path to author response letter ($v \ge 2$) |
| `changeSummary` | `TEXT` | Yes | `NULL` | Author summary of modifications ($v \ge 2$) |
| `fileSizeBytes` | `BIGINT` | No | — | File size in bytes |
| `fileChecksum` | `VARCHAR(64)` | No | — | SHA-256 integrity hash |
| `isLocked` | `BOOLEAN` | No | `TRUE` | Write-once immutability lock |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Version upload timestamp |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_paper_versions_paper_version (paperId, versionNumber)`
  - `UNIQUE INDEX idx_paper_versions_id_paper (id, paperId)` *(Required for composite foreign key from `ReviewRound`)*
  - `INDEX idx_paper_versions_paperId (paperId)`
- **Deletion Rule:** `RESTRICT`. Versions cannot be deleted or overwritten once created.
- **Storage Key Privacy:** File keys (`manuscriptFileKey`, `blindedFileKey`, `rebuttalFileKey`) are private server disk paths and are **never** exposed in API responses. Clients receive opaque identifiers and authenticated streaming URLs.

---

### 4.8. `ReviewRound` Entity
Coordinates review cycles, binding a specific `PaperVersion` to assignments and decisions.
- **Domain Rule:** Every review round evaluates **exactly one manuscript version** (`paperVersionId`). A single `PaperVersion` may be associated with multiple review rounds if a re-evaluation is initiated without file changes.
- **Assignment Quorum:** In the standard MVP workflow, each review round assigns **exactly two distinct evaluator positions (Slot 1 and Slot 2)**.
- **Cross-Paper Foreign Key Protection:** To prevent a review round belonging to Paper A from referencing a version belonging to Paper B, `ReviewRound` enforces a composite foreign key referencing `PaperVersion(id, paperId)`.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `paperVersionId` | `VARCHAR(36)` | No | — | FK $\to$ `PaperVersion(id)` |
| `roundNumber` | `INTEGER` | No | `1` | Review round sequence ($1, 2, \dots$) |
| `status` | `RoundStatus` | No | `'PENDING'` | Round lifecycle state |
| `targetDeadline` | `TIMESTAMPTZ` | No | — | Target completion date for round |
| `startedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Round initiation timestamp |
| `completedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Round conclusion timestamp |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_review_rounds_paper_round (paperId, roundNumber)`
  - `INDEX idx_review_rounds_paperVersionId (paperVersionId)`
  - **Composite Foreign Key (PostgreSQL DDL):**
    ```sql
    ALTER TABLE "ReviewRound" 
    ADD CONSTRAINT fk_review_round_paper_version 
    FOREIGN KEY ("paperVersionId", "paperId") 
    REFERENCES "PaperVersion"("id", "paperId") 
    ON DELETE RESTRICT;
    ```
- **Deletion Rule:** `RESTRICT`.

---

### 4.9. `ReviewAssignment` Entity
Manages individual evaluator invitations, slot allocations, and review progress per review round.
- **Domain Rule:** The standard review round requires exactly two distinct evaluator positions (Slot 1 and Slot 2). If an evaluator declines, a replacement evaluator is assigned to that same slot number. The declined assignment remains in the database for complete historical traceability, while the partial unique index ensures only one *active* assignment exists for that slot at any given time.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `reviewRoundId` | `VARCHAR(36)` | No | — | FK $\to$ `ReviewRound(id)` |
| `evaluatorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `slotNumber` | `SMALLINT` | No | — | Evaluator slot: `1` or `2` (`CHECK (slotNumber IN (1, 2))`) |
| `status` | `AssignmentStatus`| No | `'INVITED'` | Current assignment status |
| `invitedAt` | `TIMESTAMPTZ` | No | `NOW()` | Invitation dispatch timestamp |
| `respondedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Acceptance or decline timestamp |
| `deadlineAt` | `TIMESTAMPTZ` | No | — | Review submission deadline |
| `declineReason` | `TEXT` | Yes | `NULL` | Optional reason if declined |
| `cancelledAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp if cancelled by editor |

- **Constraints & Partial Indexes:**
  - `INDEX idx_review_assignment_evaluatorId (evaluatorId)`
  - `INDEX idx_review_assignment_status (status)`
  - **Unique Evaluator per Review Round:**
    ```sql
    CREATE UNIQUE INDEX idx_unique_evaluator_per_round 
    ON "ReviewAssignment" ("reviewRoundId", "evaluatorId");
    ```
  - **Single Active Assignment per Slot:**
    ```sql
    CREATE UNIQUE INDEX idx_active_assignment_per_slot 
    ON "ReviewAssignment" ("reviewRoundId", "slotNumber") 
    WHERE status IN ('INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');
    ```
    *Note: Declined (`DECLINED`) and cancelled (`CANCELLED`) assignments are excluded by this `WHERE` clause, permitting the editor to assign a replacement evaluator to the exact same `slotNumber` without destroying historical records.*
- **Slot Completion Transaction Validation:**
  When transitioning a `ReviewRound` to `IN_PROGRESS` and `Paper` to `UNDER_REVIEW`, the service transaction validates that:
  1. Exactly two active assignments exist (`slotNumber = 1` and `slotNumber = 2`).
  2. Both assignments have status in `('ACCEPTED', 'IN_PROGRESS', 'SUBMITTED')`.
- **Deletion Rule:** `RESTRICT`. Historical assignments are preserved.

---

### 4.10. `Review` Entity
The submitted evaluation report authored by an independent evaluator.
- **Relational Derivation:** In accordance with normalized relational integrity, both the reviewer identity and the evaluated `PaperVersion` are derived authoritatively via `Review` $\to$ `ReviewAssignment(evaluatorId)` $\to$ `User` and `Review` $\to$ `ReviewAssignment` $\to$ `ReviewRound` $\to$ `PaperVersion`. This eliminates redundant keys and guarantees that reviewer identity and evaluated version can never diverge from assignment records.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `assignmentId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `ReviewAssignment(id)` |
| `recommendation` | `ReviewRecommendation`| No | — | Evaluator's formal recommendation |
| `commentsForAuthor`| `TEXT` | No | — | Sanitized remarks shared with author |
| `confidentialComments`| `TEXT`| Yes | `NULL` | Remarks visible strictly to Editors |
| `submittedAt` | `TIMESTAMPTZ` | No | `NOW()` | Submission timestamp |
| `isLocked` | `BOOLEAN` | No | `TRUE` | Locked post-submission |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_reviews_assignmentId (assignmentId)`
- **Deletion Rule:** `RESTRICT`. Reviews cannot be deleted or modified once submitted.

---

### 4.11. `ReviewScore` Entity
Structured multi-criteria quantitative evaluation records. Exactly 6 criteria scored on a 1 to 5 integer scale.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `reviewId` | `VARCHAR(36)` | No | — | FK $\to$ `Review(id)` |
| `criterion` | `ScoreCriterion`| No | — | Evaluated dimension (6 standardized enum values) |
| `score` | `SMALLINT` | No | — | Integer scale 1 to 5 (`CHECK (score >= 1 AND score <= 5)`) |
| `remarks` | `VARCHAR(500)` | Yes | `NULL` | Optional specific comment on criterion |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_review_scores_criterion (reviewId, criterion)`
- **Service Completeness Validation:** Review submission requires that all 6 criteria (`RESEARCH_ORIGINALITY`, `TECHNICAL_QUALITY`, `METHODOLOGY`, `RESULTS_ANALYSIS`, `WRITING_PRESENTATION`, `REFERENCES_CITATIONS`) are scored between 1 and 5 before the review record can be locked.
- **Deletion Rule:** `CASCADE` on parent `Review(id)`.

---

### 4.12. `EditorialDecision` Entity
Authoritative editorial verdicts issued by the Editor-in-Chief or Managing Editor.
- **Domain Rule:** A review round has a 1:N relationship with `EditorialDecision`. When an editor issues a decision, it becomes the active decision. If the decision is later overridden by administrative authority, the new decision record is appended with `isOverride = TRUE`, referencing `previousDecisionId` and recording a mandatory justification. Partial unique indexing ensures exactly one active (`isCurrent = TRUE`) decision exists per round.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `reviewRoundId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `ReviewRound(id)`; `NULL` only for an editorial-direct decision |
| `basis` | `DecisionBasis` | No | `'PEER_REVIEW'` | What the decision rests on |
| `directReason` | `TEXT` | Yes | `NULL` | Admin-only reason of a direct acceptance (25–2000 characters) |
| `editorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `decisionType` | `EditorialDecisionType`| No | — | Formal editorial verdict |
| `decisionLetter` | `TEXT` | No | — | Official notification text to author |
| `revisionDeadline`| `TIMESTAMPTZ` | Yes | `NULL` | Due date if revision requested |
| `isCurrent` | `BOOLEAN` | No | `TRUE` | Single active decision per round flag |
| `isOverride` | `BOOLEAN` | No | `FALSE` | Override flag |
| `previousDecisionId`| `VARCHAR(36)`| Yes | `NULL` | Self-referencing FK $\to$ `EditorialDecision(id)` |
| `overrideReason` | `TEXT` | Yes | `NULL` | Mandatory reason if `isOverride = TRUE` |
| `renderedAt` | `TIMESTAMPTZ` | No | `NOW()` | Decision timestamp |

- **Constraints & Partial Indexes:**
  - `INDEX idx_editorial_decisions_paperId (paperId)`
  - `INDEX idx_editorial_decisions_editorId (editorId)`
  - `INDEX idx_editorial_decisions_previous (previousDecisionId)`
  - **Single Current Decision per Round:**
    ```sql
    CREATE UNIQUE INDEX idx_current_decision_per_round 
    ON "EditorialDecision" ("reviewRoundId") 
    WHERE "isCurrent" = TRUE;
    ```
  - **Check Constraint on Override Reason:**
    ```sql
    CHECK (
      (isOverride = FALSE AND overrideReason IS NULL) OR 
      (isOverride = TRUE AND overrideReason IS NOT NULL AND length(trim(overrideReason)) >= 20)
    )
    ```
  - `chk_editorial_decision_basis`: a peer-review decision has a round and no direct reason; a direct decision has no
    round, is an `ACCEPT`, is not an override and has a reason of 25–2000 characters.
  - `idx_current_direct_decision_per_paper`: one current direct decision per paper.
  - `trg_guard_editorial_decision` now compares the round id null-safely and protects `basis` and `directReason`; the
    only permitted change is still `isCurrent` true $\to$ false.
  - **Publication evidence** (`fn_publication_evidence_ok`, mirrored by `publication-evidence.ts`): the latest current
    decision is an `ACCEPT` whose basis matches `Paper.reviewPath`; a peer-reviewed paper also has a `COMPLETED` round
    with two `SUBMITTED` assignments holding locked reviews.
- **Override Transaction Logic:**
  1. Set `isCurrent = FALSE` on the existing active decision for `reviewRoundId`.
  2. Insert new `EditorialDecision` with `isCurrent = TRUE`, `isOverride = TRUE`, `previousDecisionId = oldDecision.id`, and `overrideReason`.
  3. Update `Paper.status` and append detailed diff to `AuditLog`.
- **Deletion Rule:** `RESTRICT`. All decisions are permanent, immutable audit records.

---

### 4.13. `Publication` Entity
Production and archive record of an accepted manuscript (one per paper).
- **Domain Rules:**
  - A row exists only for an accepted-or-later paper; a paper enters `IN_PRODUCTION` only from `ACCEPTED` and
    `PUBLISHED` only from `IN_PRODUCTION` (triggers, Rule 14).
  - `doi` is optional and unique. Citation metrics are not stored.
  - Volume and issue are records (`Issue` $\to$ `Volume`), not typed numbers.
  - **Public** means: `publishedAt` is set **and** (`isOnlineFirst` **or** the issue is released). A retracted article
    that was public stays as a notice without full text. One module (`modules/archive/visibility.ts`) holds this rule.
  - Retraction needs a timestamp and a written reason.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | UUID | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `Paper(id)` `RESTRICT` |
| `doi` | `VARCHAR(100)` | Yes | `NULL` | Optional unique Digital Object Identifier |
| `volume` | `INTEGER` | Yes | `NULL` | **Deprecated** (`legacyVolume` in Prisma). The old typed number, kept as history |
| `issue` | `INTEGER` | Yes | `NULL` | **Deprecated** (`legacyIssue` in Prisma) |
| `legacyBackfilledAt` | `TIMESTAMPTZ` | Yes | `NULL` | Set when the backfill attached the row to an issue |
| `issueId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `Issue(id)` `RESTRICT` |
| `orderInIssue` | `INTEGER` | Yes | `NULL` | Position in the issue, from 1 |
| `isOnlineFirst` | `BOOLEAN` | No | `FALSE` | Public before, or without, its issue |
| `cameraReadyPageCount` | `INTEGER` | Yes | `NULL` | Pages of the camera-ready PDF; `NULL` if unknown |
| `articleNumber` | `VARCHAR(50)` | Yes | `NULL` | Article sequence number / identifier |
| `startPage` | `INTEGER` | Yes | `NULL` | Starting page number |
| `endPage` | `INTEGER` | Yes | `NULL` | Ending page number |
| `cameraReadyFileKey` | `VARCHAR(500)` | Yes | `NULL` | Private storage key of the final PDF |
| `publishedAt` | `TIMESTAMPTZ` | Yes | `NULL` | When it was published; `NULL` while in production |
| `isUnpublished` | `BOOLEAN` | No | `FALSE` | Retraction flag |
| `unpublishReason` | `TEXT` | Yes | `NULL` | Mandatory reason if retracted |
| `unpublishedAt` | `TIMESTAMPTZ` | Yes | `NULL` | When it was retracted |
| `createdAt`, `updatedAt` | `TIMESTAMPTZ` | No | `NOW()` | `updatedAt` is the stale-edit check of the metadata form |

- **Constraints & Indexes:**
  - Unique: `paperId`; `doi`.
  - `uq_publication_issue_order`: `UNIQUE (issueId, orderInIssue) DEFERRABLE INITIALLY IMMEDIATE`, so a reorder can swap
    positions inside one transaction. Prisma cannot express it: use `prisma migrate deploy`, not `migrate dev`.
  - `chk_publication_order_needs_issue`: a position needs an issue and is positive.
  - `chk_publication_published_requires_file`: a published row has a camera-ready file.
  - Indexes: `(volume, issue)` (legacy), `(issueId)`, `(publishedAt)`.
  - **Check Constraint on Unpublish:**
    ```sql
    CHECK (
      (isUnpublished = FALSE AND unpublishReason IS NULL AND unpublishedAt IS NULL) OR
      (isUnpublished = TRUE AND unpublishReason IS NOT NULL AND length(trim(unpublishReason)) >= 20 AND unpublishedAt IS NOT NULL)
    )
    ```
  - `trg_guard_released_issue_contents`: once an issue is released, its articles cannot be removed, moved or reordered,
    and no article can be inserted or moved into it.
- **Deletion Rule:** `RESTRICT`. Published works are permanent.

---

### 4.14. `ConflictOfInterest` Entity
Identifies and prevents conflicting reviewer assignments. Accommodates both registered user authors (`authorId`) and external co-authors (`paperAuthorId`) who do not have system accounts.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `evaluatorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `paperId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `Paper(id)` |
| `authorId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `User(id)` (account holder) |
| `paperAuthorId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `PaperAuthor(id)` (co-author attribution) |
| `reason` | `VARCHAR(255)` | No | — | Reason (e.g. Co-author, Same Institution) |
| `declaredAt` | `TIMESTAMPTZ` | No | `NOW()` | Declaration timestamp |

- **Indexes & Constraints:**
  - `UNIQUE INDEX idx_coi_evaluator_paper (evaluatorId, paperId)`
  - `INDEX idx_coi_evaluator (evaluatorId)`
  - `INDEX idx_coi_paper (paperId)`
  - `INDEX idx_coi_paperAuthorId (paperAuthorId)`
  - **Author Consistency Check Constraint:**
    ```sql
    CHECK ("paperAuthorId" IS NULL OR "paperId" IS NOT NULL)
    ```
  - **Composite Foreign Key on PaperAuthor:**
    ```sql
    FOREIGN KEY ("paperAuthorId", "paperId") 
    REFERENCES "PaperAuthor"("id", "paperId") 
    ON DELETE SET NULL ON UPDATE CASCADE
    ```
    *Guarantees that when a conflict is declared against a co-author, the co-author belongs strictly to the specified paper.*
- **Deletion Rule:** `CASCADE` on `User` or `Paper`; `SET NULL` on `PaperAuthor`.

---

### 4.15. `Notification` Entity
User-facing transactional notifications.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `title` | `VARCHAR(255)` | No | — | Short alert headline |
| `message` | `TEXT` | No | — | Detailed notification content |
| `type` | `NotificationType`| No | — | Categorical classification |
| `actionUrl` | `VARCHAR(500)` | Yes | `NULL` | Deep link to UI route |
| `isRead` | `BOOLEAN` | No | `FALSE` | Read status |
| `readAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp when read |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Timestamp sent |

- **Indexes:**
  - `INDEX idx_notifications_user_unread (userId, isRead, createdAt DESC)`
- **Deletion Rule:** `CASCADE` on `User(id)`.

---

### 4.16. `AuditLog` Entity
Immutable forensic audit trail of all significant mutations.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `User(id)` (NULL for system events) |
| `userRole` | `VARCHAR(50)` | No | — | Role of actor at execution time |
| `action` | `VARCHAR(100)` | No | — | e.g. `'SUBMIT_PAPER'`, `'OVERRIDE_DECISION'` |
| `entityType` | `VARCHAR(100)` | No | — | e.g. `'Paper'`, `'EditorialDecision'` |
| `entityId` | `VARCHAR(36)` | No | — | Target entity ID |
| `details` | `JSONB` | No | `'{}'` | JSON state before/after, diffs, notes |
| `ipAddress` | `VARCHAR(45)` | Yes | `NULL` | Client IPv4/IPv6 address |
| `userAgent` | `VARCHAR(500)` | Yes | `NULL` | Client User-Agent string |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Append-only timestamp |

- **Indexes:**
  - `INDEX idx_audit_log_entity (entityType, entityId)`
  - `INDEX idx_audit_log_user (userId)`
  - `INDEX idx_audit_log_created (createdAt DESC)`
- **Deletion Rule:** `NO ACTION` / Hard deletes strictly disabled. Write-only table.

---

### 4.17. `UserSession` Entity
Server-side refresh token tracking with 1:1 rotation chains and lineage-based revocation.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `refreshTokenHash`| `VARCHAR(255)`| No | — | Unique, SHA-256 hash of refresh token |
| `familyId` | `VARCHAR(36)` | No | — | Lineage group identifier for rotation chains |
| `replacedBySessionId`| `VARCHAR(36)`| Yes | `NULL` | Unique FK $\to$ `UserSession(id)` (1:1 successor) |
| `ipAddress` | `VARCHAR(45)` | Yes | `NULL` | Origin IP |
| `userAgent` | `VARCHAR(500)` | Yes | `NULL` | Client browser string |
| `isRevoked` | `BOOLEAN` | No | `FALSE` | Revocation status |
| `expiresAt` | `TIMESTAMPTZ` | No | — | Expiration timestamp |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Session login timestamp |

- **Indexes & Constraints:**
  - `UNIQUE INDEX idx_user_sessions_refreshTokenHash (refreshTokenHash)`
  - `UNIQUE INDEX idx_user_sessions_replacedBySessionId (replacedBySessionId)`
  - `INDEX idx_user_sessions_userId_isRevoked (userId, isRevoked)`
  - `INDEX idx_user_sessions_familyId (familyId)`
  - **Self-Replacement Check Constraint:**
    ```sql
    CHECK ("replacedBySessionId" IS NULL OR "replacedBySessionId" <> "id")
    ```
- **Session Rotation & Replay Semantics:** Each active predecessor points to at most one successor. If an already-revoked session token is replayed, the system looks up its `familyId` and revokes all sessions in that family.
- **Deletion Rule:** `CASCADE` on `User(id)`; `SET NULL` on `replacedBySessionId`.

---

### 4.18. `AuthToken` Entity
Dedicated table strictly storing cryptographic hashes of single-use authentication tokens (email verification and password recovery).

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `type` | `AuthTokenType`| No | — | `'EMAIL_VERIFICATION'` or `'PASSWORD_RESET'` |
| `tokenHash` | `VARCHAR(255)` | No | — | Unique SHA-256 token hash |
| `expiresAt` | `TIMESTAMPTZ` | No | — | Expiry timestamp |
| `usedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Single-use consumption timestamp |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Creation timestamp |

- **Indexes & Constraints:**
  - `UNIQUE INDEX idx_auth_tokens_tokenHash (tokenHash)` (Unique btree index; no redundant index)
  - `INDEX idx_auth_tokens_user_type (userId, type)`
- **Deletion Rule:** `CASCADE` on `User(id)`.

---

### 4.19. `JournalSettings` Entity — REMOVED (2026-12-08, multi-journal chunk 5)
This section described a single-row singleton (`CHECK (id = 1)`) holding the one journal's name,
ISSNs, DOI prefix, license and contact details. It no longer exists: migration
`20261208083000_drop_journal_settings` dropped the table after its columns were verified
field-for-field migrated onto the new `Journal` entity (§4.19a) for the default journal row. See
AGENTS.md §3.6 and `docs/MULTI_JOURNAL_PROGRESS.md` (chunk 5). `Journal` is the only source of a
journal's identity and metadata now; nothing in the codebase reads or writes `JournalSettings`.

### 4.19a. Entities added by multi-journal and conferences — not yet written up here
Sections 4.20–4.22 below (`Volume`, `Issue`, `ReleaseEmail`) predate multi-journal and describe the
single-journal shape of those tables; each now additionally carries a `journalId` foreign key
(`Volume` unique on `(journalId, number)`; `Issue`'s is denormalized, with a composite FK to its
Volume) and is scoped to its journal everywhere it is read. The following entities exist in
`apps/api/prisma/schema.prisma` and are **not** described anywhere in this document — read the
schema directly, plus the design doc named, for their exact columns and constraints, rather than
trusting a summary here that could drift again:

| Entity | Purpose | Authoritative design doc |
| :--- | :--- | :--- |
| `Journal` | One journal's identity (slug, shortName — both immutable once referenced — name, ISSNs, DOI prefix, license, contact). Replaces `JournalSettings`. | `docs/MULTI_JOURNAL_DESIGN.md` |
| `JournalSubjectCategory` | Per-journal subject-area list; a paper's subject area is one of its own journal's active categories. | `docs/MULTI_JOURNAL_DESIGN.md` |
| `EvaluatorApplication` | Public "become an evaluator" application queue (PENDING/APPROVED/REJECTED), reviewed by an admin, approval creates the normal invitation. | `docs/COMPLETION_ROADMAP_AND_PROMPTS.md` Phase C |
| `Conference`, `ConferenceTrack`, `ConferenceFile`, `ConferenceDeadlineExtension` | A conference's identity, tracks, call-for-papers/files, and per-author or conference-wide deadline extensions. | `docs/CONFERENCE_DESIGN.md` |
| `ConferenceCommitteeMember` | Per-conference Program Committee roster (distinct from global evaluator status); only `ACCEPTED` members are assignable. | `docs/CONFERENCE_REVIEW_DESIGN.md` |
| `ConferenceDecision`, `ConferenceDecisionEmail` | Recorded ACCEPT/REJECT decision per conference paper, kept secret until the chair's batch release; the release e-mail outbox (claim-before-send, retryable). | `docs/CONFERENCE_C3_PROGRESS.md` |
| `ReviewPanelMember` | The evaluator-continuity panel: which two evaluators are the "current panel" for a paper across rounds, with replacement history (`replacedById`, `replaceReason`). | `docs/EVALUATOR_CONTINUITY_DESIGN.md` |
| `ReviewQualityRating` | Admin-only 1–5 rating of a submitted review's quality; never visible to authors or evaluators. | `docs/COMPLETION_ROADMAP_AND_PROMPTS.md` Phase D1 |
| `ReviewDraft` | An evaluator's in-progress, unsubmitted review (autosave), distinct from the submitted `Review`. | — |
| `AdminTwoFactor`, `AdminRecoveryCode` | An admin's TOTP secret (encrypted) and one-time recovery codes. | `docs/STEP_UP_DESIGN.md` |

Fields added to existing entities, also not reflected in their sections below: `UserSession` gained
`stepUpVerifiedAt` (§6.6 of ARCHITECTURE.md); `Review` gained `readyToPublish` (nullable boolean,
evaluator-continuity advisory signal); `EditorialDecision` gained `decisionBasis`
(`PEER_REVIEWED` / `EDITORIAL_DIRECT`, Rule 14(b)); `Paper` gained `submissionTarget`, `conferenceId`,
`trackId`, `conferenceSequence`, `journalId`, `requestedIssueId`, `subjectCategoryId`, and
`subjectCategory` (the old free-text column) became nullable.

---

### 4.20. `Volume` Entity
| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `number` | `INTEGER` | No | Unique, `CHECK > 0` |
| `year` | `INTEGER` | No | `CHECK` 1800–2999 |
| `title` | `VARCHAR(255)` | Yes | |
| `status` | `VolumeStatus` | No | `DRAFT` $\to$ `OPEN` $\to$ `CLOSED` |
| `version` | `INTEGER` | No | Optimistic concurrency |

`trg_guard_volume_identity`: once a volume has a released issue, `number` and `year` cannot change.
**Deletion:** only while it has no issue (`RESTRICT`).

---

### 4.21. `Issue` Entity
| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `volumeId` | `VARCHAR(36)` | No | FK $\to$ `Volume(id)` `RESTRICT` |
| `number` | `INTEGER` | No | `CHECK > 0`; unique with `volumeId` |
| `status` | `IssueStatus` | No | See the transitions below |
| `title`, `description`, `editorialNote`, `guestEditors` | text | Yes | |
| `isSpecialIssue` | `BOOLEAN` | No | |
| `coverImageKey` | `VARCHAR(500)` | Yes | Private storage key |
| `plannedReleaseAt` | `TIMESTAMPTZ` | Yes | Editors' note only; releases nothing |
| `scheduledReleaseAt` | `TIMESTAMPTZ` | Yes | Required while `SCHEDULED` |
| `releasedAt`, `releasedById` | | Yes | Set once, at release (`releasedById` is `NULL` for the scheduler) |
| `releaseFailureReason`, `releaseFailedAt` | | Yes | Why the last scheduled release did not happen |
| `releaseAttempts` | `INTEGER` | No | Unexpected scheduler errors since scheduling |
| `version` | `INTEGER` | No | Optimistic concurrency |

- Indexes: `UNIQUE (volumeId, number)`, `(status, scheduledReleaseAt)`, `(releasedAt)`.
- Checks: `chk_issue_released_at` (a `RELEASED` issue has a date; `DRAFT`, `OPEN` and `SCHEDULED` have none),
  `chk_issue_scheduled_has_date`.
- Transitions: `DRAFT` $\to$ `OPEN`; `OPEN` $\leftrightarrow$ `SCHEDULED`; `OPEN`/`SCHEDULED` $\to$ `RELEASED`
  $\to$ `CLOSED` (stays public); an empty `DRAFT`/`OPEN` issue $\to$ `CLOSED` (never public).
- `trg_guard_issue_lifecycle`: a released issue keeps its release date, volume and number, can only be closed and cannot
  be deleted; an issue closed before release cannot be reopened or released.

---

### 4.22. `ReleaseEmail` Entity
The outbox of release e-mails: one row per article of a released issue (`UNIQUE (issueId, publicationId)`), written in
the release transaction. A sender claims a row (`claimedAt`) before sending and a claimed row is never sent again.

| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `issueId`, `publicationId` | `VARCHAR(36)` | No | FKs, `RESTRICT` |
| `recipient`, `recipientName` | `VARCHAR(255)` | No | The corresponding author at release time |
| `status` | `ReleaseEmailStatus` | No | `PENDING` $\to$ `SENT` or `FAILED` |
| `createdAt` | `TIMESTAMPTZ` | No | |
| `claimedAt`, `sentAt` | `TIMESTAMPTZ` | Yes | |
| `error` | `TEXT` | Yes | |

Partial index `idx_release_email_unclaimed` on `(createdAt) WHERE claimedAt IS NULL`.

---

### 4.23. `Conference` Entity
AGENTS.md §3.4 (phases C1+C2). Reuses the journal's `Paper` for its submissions; a conference paper is never promoted
past `AWAITING_REVIEWER_ASSIGNMENT` until the later conference phases (C3–C5) are designed and approved.

| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `slug` | `VARCHAR(100)` | No | Unique (public URL). Locked once a paper exists, and also once the conference leaves `DRAFT` |
| `name` | `VARCHAR(255)` | No | |
| `acronym` | `VARCHAR(20)` | No | 2–12 uppercase letters (`chk_conference_acronym_format`); unique together with `editionYear`. Locked once a paper exists |
| `editionYear` | `INTEGER` | No | Locked once a paper exists |
| `description` | `TEXT` | No | |
| `venue` | `TEXT` | Yes | Required by the publish checklist unless `attendanceMode = VIRTUAL` |
| `attendanceMode` | `AttendanceMode` | No | Default `IN_PERSON` |
| `city`, `country`, `website` | | Yes | |
| `contactEmail` | `VARCHAR(255)` | No | |
| `timezone` | `VARCHAR(50)` | No | A real IANA zone (API validates by constructing `Intl.DateTimeFormat`, not the incomplete `Intl.supportedValuesOf('timeZone')` list — that list omits common aliases such as `Asia/Kolkata`) |
| `startDate`, `endDate` | `TIMESTAMPTZ` | Yes | |
| `submissionDeadline` | `TIMESTAMPTZ` | No | The base deadline; an author's *effective* deadline is this or any later non-revoked `ConferenceDeadlineExtension`, whichever is later |
| `reviewDeadline`, `notificationDate`, `cameraReadyDeadline`, `registrationDeadline` | `TIMESTAMPTZ` | Yes | Pairwise ordered with every other date on the row — `chk_conference_deadline_order` checks all 15 pairs, not just the adjacent ones |
| `status` | `ConferenceStatus` | No | `DRAFT → PUBLISHED → SUBMISSIONS_CLOSED` (⟷ `PUBLISHED`) `→ …→ ARCHIVED`; only `DRAFT`/`PUBLISHED`/`SUBMISSIONS_CLOSED` may move to `ARCHIVED` directly |
| `version` | `INTEGER` | No | Optimistic concurrency |
| `createdById` | `VARCHAR(36)` | No | FK $\to$ `User(id)` `RESTRICT` |

- Indexes: `UNIQUE (acronym, editionYear)`, `(status)`.
- `fn_guard_conference_identity` / `trg_guard_conference_identity`: the database-level backstop behind the service's
  own check — rejects an `UPDATE` of `acronym`, `editionYear` or `slug` once any paper exists, or of `slug` once the
  conference has left `DRAFT`, even if the service-layer guard were ever bypassed (mutation-checked:
  `docs/CONFERENCE_PROGRESS.md`).
- **Deletion Rule:** `RESTRICT` at the FK level; the service additionally refuses deletion of any non-`DRAFT` or
  non-empty (any paper) conference. Deleting an empty `DRAFT` conference removes its tracks, files and extensions in
  the same transaction; stored files are deleted after commit (not before, so a failed transaction never orphans a
  deleted-looking record with its file still referenced).

---

### 4.24. `ConferenceTrack` Entity
| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `conferenceId` | `VARCHAR(36)` | No | FK $\to$ `Conference(id)` `RESTRICT` |
| `name` | `VARCHAR(255)` | No | Unique per conference |
| `description` | `TEXT` | Yes | |
| `topics` | `TEXT[]` | No | |
| `displayOrder` | `INTEGER` | No | Default 0; set in bulk by the reorder endpoint |
| `isActive` | `BOOLEAN` | No | Default true. Deactivating (or deleting) a track still referenced by a `DRAFT`/`SUBMITTED`/`ADMIN_SCREENING`/`AWAITING_REVIEWER_ASSIGNMENT` paper is refused by the service (`409 TRACK_IN_USE`) |

- Indexes: `UNIQUE (conferenceId, name)`, `UNIQUE (id, conferenceId)` (the composite-FK target `Paper.trackId` points
  at, the same pattern `PaperVersion`/`ReviewRound` already use elsewhere in this schema), `(conferenceId, displayOrder)`.
- **Deletion Rule:** `RESTRICT` while any paper references it.

---

### 4.25. `ConferenceFile` Entity
Call for papers, guidelines, template or other conference-level document — never a manuscript; private storage, the
same streaming-download pipeline as every other file in this system (Rule 17).

| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `conferenceId` | `VARCHAR(36)` | No | FK $\to$ `Conference(id)` `RESTRICT` |
| `kind` | `ConferenceFileKind` | No | `CALL_FOR_PAPERS`/`GUIDELINES`/`OTHER` must be PDF; `TEMPLATE` may also be a real DOCX (OOXML structure checked, magic bytes, not the extension) |
| `title` | `VARCHAR(255)` | No | |
| `fileKey` | `VARCHAR(500)` | No | Private storage key, never a public path |
| `fileName`, `sizeBytes`, `contentType` | | No | |
| `uploadedById` | `VARCHAR(36)` | No | FK $\to$ `User(id)` `RESTRICT` |

- Index: `(conferenceId, kind)`.
- **Deletion Rule:** deleting the record also deletes the stored bytes (after commit).

---

### 4.26. `ConferenceDeadlineExtension` Entity
A conference-wide (`authorUserId` `NULL`) or per-author submission-deadline extension. An author's effective deadline
is the latest matching, non-revoked extension's `newSubmissionDeadline`, or the conference's own base deadline if
later or if no extension applies (amendment E, `docs/CONFERENCE_DESIGN.md`).

| Column | Data Type | Nullable | Constraints & Description |
| :--- | :--- | :---: | :--- |
| `id` | `VARCHAR(36)` | No | Primary Key |
| `conferenceId` | `VARCHAR(36)` | No | FK $\to$ `Conference(id)` `RESTRICT` |
| `authorUserId` | `VARCHAR(36)` | Yes | FK $\to$ `User(id)` `SET NULL`; `NULL` = conference-wide |
| `newSubmissionDeadline` | `TIMESTAMPTZ` | No | Must be later than the base deadline and no later than `reviewDeadline`/`notificationDate` if either is set |
| `reason` | `VARCHAR(1000)` | No | $\geq$ 25 characters (`chk_conference_extension_reason`); shown only to administrators |
| `revokedAt`, `revokedById`, `revokedReason` | | Yes | Revoking is never retroactive: a paper already submitted under the extension stands |
| `createdById` | `VARCHAR(36)` | No | FK $\to$ `User(id)` `RESTRICT` |

- **Deletion Rule:** never hard-deleted; revoked in place, keeping the full history (same immutable-history pattern as
  `EditorialDecision`, section 4.12).

---

## 5. PostgreSQL Custom Migration DDL (Partial Indexes & Composite Keys)

While Prisma manages the base table schemas and relations, advanced constraints (partial unique indexes, composite foreign keys, and check constraints) are applied via versioned PostgreSQL migration scripts:

```sql
-- 1. Enforce single corresponding author per paper
CREATE UNIQUE INDEX idx_one_corresponding_author_per_paper 
ON "PaperAuthor" ("paperId") 
WHERE "isCorresponding" = TRUE;

-- 2. Enforce composite integrity: ReviewRound paperVersionId must belong to same paperId
ALTER TABLE "ReviewRound" 
ADD CONSTRAINT fk_review_round_paper_version 
FOREIGN KEY ("paperVersionId", "paperId") 
REFERENCES "PaperVersion"("id", "paperId") 
ON DELETE RESTRICT;

-- 3. Enforce single active assignment per slot in ReviewRound
CREATE UNIQUE INDEX idx_active_assignment_per_slot 
ON "ReviewAssignment" ("reviewRoundId", "slotNumber") 
WHERE status IN ('INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

-- 4. Enforce unique evaluator per review round
CREATE UNIQUE INDEX idx_unique_evaluator_per_round 
ON "ReviewAssignment" ("reviewRoundId", "evaluatorId");

-- 5. Enforce single current decision per review round
CREATE UNIQUE INDEX idx_current_decision_per_round 
ON "EditorialDecision" ("reviewRoundId") 
WHERE "isCurrent" = TRUE;

-- 6. Enforce slotNumber between 1 and 2
ALTER TABLE "ReviewAssignment" 
ADD CONSTRAINT chk_review_assignment_slot 
CHECK ("slotNumber" IN (1, 2));

-- 7. Enforce score between 1 and 5
ALTER TABLE "ReviewScore" 
ADD CONSTRAINT chk_review_score_range 
CHECK ("score" >= 1 AND "score" <= 5);

-- 8. Enforce override reason requirement
ALTER TABLE "EditorialDecision" 
ADD CONSTRAINT chk_editorial_decision_override 
CHECK (
  ("isOverride" = FALSE AND "overrideReason" IS NULL) OR 
  ("isOverride" = TRUE AND "overrideReason" IS NOT NULL AND length(trim("overrideReason")) >= 20)
);

-- 9. Enforce unpublish reason requirement
ALTER TABLE "Publication" 
ADD CONSTRAINT chk_publication_unpublish 
CHECK (
  ("isUnpublished" = FALSE AND "unpublishReason" IS NULL AND "unpublishedAt" IS NULL) OR
  ("isUnpublished" = TRUE AND "unpublishReason" IS NOT NULL AND length(trim("unpublishReason")) >= 20 AND "unpublishedAt" IS NOT NULL)
);

-- Journal archive constraints and triggers: see sections 4.13 and 4.19-4.22 and the
-- migrations 20261126090000, 20261126090200 and 20261126090300.

-- 10. Enforce email verification consistency on User
ALTER TABLE "User" 
ADD CONSTRAINT chk_user_email_verified_consistency 
CHECK ("isEmailVerified" = TRUE OR "emailVerifiedAt" IS NULL);

-- 11. Enforce session anti-self-replacement on UserSession
ALTER TABLE "UserSession" 
ADD CONSTRAINT chk_session_not_self_replacing 
CHECK ("replacedBySessionId" IS NULL OR "replacedBySessionId" <> "id");
```

---

## 6. Immutability, Deletion Policies & PostgreSQL Triggers

### 6.1. Deletion Matrix
| Entity | Soft Delete Mechanism | Hard Delete Permitted? | Foreign Key Deletion Rule |
| :--- | :--- | :---: | :--- |
| `User` | `isActive = FALSE` | ❌ Never | `RESTRICT` on all paper, review, audit references |
| `Paper` | `status = 'WITHDRAWN'` | ❌ Never (once submitted) | `RESTRICT` on versions, rounds, decisions |
| `PaperAuthor` | — | Only in `DRAFT` | `CASCADE` on `Paper` in draft; `RESTRICT` post-submit |
| `PaperVersion` | Immutable ($v1, v2\dots$) | ❌ Never | `RESTRICT` |
| `ReviewRound` | — | ❌ Never | `RESTRICT` |
| `ReviewAssignment` | `status = 'CANCELLED' / 'DECLINED'` | ❌ Never | `RESTRICT` |
| `Review` | `isLocked = TRUE` | ❌ Never | `RESTRICT` |
| `EditorialDecision` | `isCurrent = FALSE` (historical) | ❌ Never | `RESTRICT` |
| `Publication` | `isUnpublished = TRUE` (retracted)| ❌ Never | `RESTRICT` |
| `Volume` | `status = 'CLOSED'` | Only while it has no issue | `RESTRICT` |
| `Issue` | `status = 'CLOSED'` | Only if never released and empty | `RESTRICT` |
| `ReleaseEmail` | — | ❌ Never | `RESTRICT` |
| `AuthToken` | `usedAt IS NOT NULL` | ❌ Never (Audit record) | `CASCADE` on `User(id)` |
| `AuditLog` | Append-only forensic log | ❌ Never | `NO ACTION` / No deletes |

### 6.2. PostgreSQL Immutability Triggers
To guarantee database-level immutability beyond application software bugs, PostgreSQL triggers enforce write-once guarantees:

```sql
-- Trigger 1: Guard locked PaperVersion from update or deletion
CREATE OR REPLACE FUNCTION fn_prevent_locked_version_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."isLocked" = TRUE THEN
    RAISE EXCEPTION 'Immutable error: PaperVersion % is locked and cannot be updated or deleted.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_paper_version
BEFORE UPDATE OR DELETE ON "PaperVersion"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_locked_version_mutation();

-- Trigger 2: Guard submitted Review from modification
CREATE OR REPLACE FUNCTION fn_prevent_submitted_review_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."isLocked" = TRUE THEN
    RAISE EXCEPTION 'Immutable error: Review % has been submitted and locked. Modifications are forbidden.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_review
BEFORE UPDATE OR DELETE ON "Review"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_submitted_review_mutation();

-- Trigger 3: Write-only AuditLog
CREATE OR REPLACE FUNCTION fn_audit_log_append_only()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Security error: AuditLog table is append-only. UPDATE and DELETE operations are strictly prohibited.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_log_write_only
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION fn_audit_log_append_only();
```

### 6.3. PostgreSQL Process Integrity Triggers
To enforce core academic governance rules at the database engine level (independent of application layer checks), custom PostgreSQL triggers guard review completeness and round initiation:

```sql
-- Trigger 4: Verify all 6 scoring criteria exist before review lock
CREATE OR REPLACE FUNCTION fn_verify_review_score_completeness()
RETURNS TRIGGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF NEW."isLocked" = TRUE AND (OLD."isLocked" = FALSE) THEN
    SELECT count(DISTINCT "criterion") INTO v_count 
    FROM "ReviewScore" 
    WHERE "reviewId" = NEW.id;

    IF v_count <> 6 THEN
      RAISE EXCEPTION 'Review completeness violation: A review cannot be locked or submitted until all 6 criteria are scored. Current count: %.', v_count;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_verify_review_completeness
BEFORE UPDATE ON "Review"
FOR EACH ROW EXECUTE FUNCTION fn_verify_review_score_completeness();

-- Trigger 5: Verify both Slot 1 and Slot 2 are accepted before round starts
CREATE OR REPLACE FUNCTION fn_verify_review_round_start()
RETURNS TRIGGER AS $$
DECLARE
  v_slot1_accepted INTEGER;
  v_slot2_accepted INTEGER;
BEGIN
  IF NEW.status = 'IN_PROGRESS' AND OLD.status <> 'IN_PROGRESS' THEN
    SELECT count(*) INTO v_slot1_accepted
    FROM "ReviewAssignment"
    WHERE "reviewRoundId" = NEW.id
      AND "slotNumber" = 1
      AND status IN ('ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

    SELECT count(*) INTO v_slot2_accepted
    FROM "ReviewAssignment"
    WHERE "reviewRoundId" = NEW.id
      AND "slotNumber" = 2
      AND status IN ('ACCEPTED', 'IN_PROGRESS', 'SUBMITTED');

    IF v_slot1_accepted = 0 OR v_slot2_accepted = 0 THEN
      RAISE EXCEPTION 'Review round start violation: ReviewRound % cannot transition to IN_PROGRESS until both Slot 1 and Slot 2 have accepted assignments. Slot 1 valid: %, Slot 2 valid: %.', NEW.id, v_slot1_accepted, v_slot2_accepted;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_verify_review_round_start
BEFORE UPDATE ON "ReviewRound"
FOR EACH ROW EXECUTE FUNCTION fn_verify_review_round_start();

-- Trigger 6: Conference identity lock (AGENTS.md §3.4) — database-level backstop behind the service check
CREATE OR REPLACE FUNCTION fn_guard_conference_identity() RETURNS TRIGGER AS $$
DECLARE
  v_paper_count INTEGER;
BEGIN
  SELECT count(*) INTO v_paper_count FROM "Paper" WHERE "conferenceId" = OLD.id;
  IF v_paper_count > 0 AND (NEW.acronym <> OLD.acronym OR NEW."editionYear" <> OLD."editionYear" OR NEW.slug <> OLD.slug) THEN
    RAISE EXCEPTION 'Conference acronym cannot change once a paper has been submitted to it';
  END IF;
  IF OLD.status <> 'DRAFT' AND NEW.slug <> OLD.slug THEN
    RAISE EXCEPTION 'The conference slug cannot change once it has left draft';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_conference_identity
BEFORE UPDATE ON "Conference"
FOR EACH ROW EXECUTE FUNCTION fn_guard_conference_identity();

-- Trigger 7: a conference paper may never reach a journal-only status in this phase (third defence layer,
-- behind the route-level guard and the status-machine backstop — AGENTS.md §3.4)
CREATE OR REPLACE FUNCTION fn_guard_conference_paper_status() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."submissionTarget" = 'CONFERENCE' AND NEW.status NOT IN (
    'DRAFT', 'SUBMITTED', 'ADMIN_SCREENING', 'DESK_REJECTED', 'AWAITING_REVIEWER_ASSIGNMENT',
    'WITHDRAWAL_REQUESTED', 'WITHDRAWN'
  ) THEN
    RAISE EXCEPTION 'Conference papers cannot yet enter status %: later conference phases are not built', NEW.status;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_conference_paper_status
BEFORE INSERT OR UPDATE ON "Paper"
FOR EACH ROW EXECUTE FUNCTION fn_guard_conference_paper_status();
```

Both conference triggers were mutation-checked (removed, the corresponding service-layer guard removed too, request
still rejected by the database with the trigger's own exception, then restored) — see `docs/CONFERENCE_PROGRESS.md`.

---

## 7. Verification Against Business Rules

1. **Reviewer Slot & Reassignment Architecture:** Exactly 2 slots per round. Declined assignments stay in history; partial unique index on active statuses ensures only one active assignment per slot; replacement assigns to the vacated slot.
2. **Submitting User vs. Co-Authors:** `submittingUserId` represents the account managing the submission; `PaperAuthor` handles multi-author ordering, optional `userId` for co-authors without accounts, and partial unique index ensures exactly one corresponding author per paper.
3. **Paper Version & Round Composite Integrity:** A review round evaluates exactly one `PaperVersion`. Composite foreign key on `(paperVersionId, paperId)` guarantees the version strictly belongs to the round's paper.
4. **Structured 6-Criteria Scoring:** Exactly 6 standardized criteria (`RESEARCH_ORIGINALITY`, `TECHNICAL_QUALITY`, `METHODOLOGY`, `RESULTS_ANALYSIS`, `WRITING_PRESENTATION`, `REFERENCES_CITATIONS`), scored 1 to 5 with database CHECK constraint.
5. **Decoupled Recommendations & Editorial Decisions:** `Review.recommendation` (`ReviewRecommendation`) is structurally separate from `EditorialDecision.decisionType` (`EditorialDecisionType`).
6. **Append-Only Editorial Decisions:** Multiple decisions per round supported via `isCurrent` partial unique index. Overrides link to `previousDecisionId` and require $\ge 20$ chars non-empty `overrideReason`.
7. **Production & Publication Refinements:** Only `ACCEPTED` papers can be published, with peer-review evidence or an editorial-direct decision (Rule 14); `doi` is optional; unpublishing/retraction is recorded with reason and audit trail; `citationCount` removed from MVP.
8. **Private Storage & Immutability:** Storage file paths are never exposed in API responses; database triggers prevent alteration of locked versions, submitted reviews, and audit logs.
9. **Conference submission, phases C1+C2 (AGENTS.md §3.4):** a conference paper is a `Paper` with `submissionTarget = CONFERENCE`, screened exactly like a journal paper, then refused by three independent layers (the route-level guard, the status-machine backstop, and `trg_guard_conference_paper_status`) from reaching any journal-only status until phases C3–C5 are designed and approved. `Conference` identity (`acronym`/`editionYear`/`slug`) is locked once any paper exists, enforced by both the service and `trg_guard_conference_identity`. `subjectCategory` and `trackId` are mutually exclusive by `chk_paper_subject_category_required_for_journal`.
