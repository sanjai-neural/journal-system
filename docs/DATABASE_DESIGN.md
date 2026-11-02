# Database Architecture & Relational Design Document
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.0.0  
> **Status:** Final Architectural Blueprint (Step B)  
> **Database Engine:** PostgreSQL 15+  
> **ORM & Migration Tool:** Prisma ORM  
> **Classification:** Relational Schema Specification

---

## 1. Executive Summary & Design Principles

The database design provides a resilient, relational foundation for academic peer-review management. It strictly enforces:
1. **Academic Confidentiality:** Logical partitioning of author and reviewer information.
2. **Immutable Versioning:** Manuscript revisions are stored as discrete, append-only version rows ($v1, v2, \dots, vn$).
3. **Decoupled Workflow States:** Independent tracking of Paper Status, Assignment Status, Reviewer Recommendations, and Editorial Decisions.
4. **Permanent Audit & History:** Reviews, decisions, and audit entries are immutable and never hard-deleted.
5. **Relational Referential Integrity:** Foreign keys, composite unique constraints, and high-performance composite indexes ensure consistency and query performance.

---

## 2. Complete Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    User ||--o| AuthorProfile : "has profile"
    User ||--o| EvaluatorExpertise : "has expertise"
    User ||--o{ UserSession : "has sessions"
    User ||--o{ Paper : "submits as primary author"
    User ||--o{ ReviewAssignment : "assigned to evaluate"
    User ||--o{ EditorialDecision : "issues decision as editor"
    User ||--o{ Notification : "receives"
    User ||--o{ AuditLog : "triggers action"
    User ||--o{ ConflictOfInterest : "declares conflict"

    Paper ||--|{ PaperAuthor : "has co-authors"
    Paper ||--|{ PaperVersion : "has immutable versions"
    Paper ||--o{ ReviewRound : "undergoes rounds"
    Paper ||--o{ EditorialDecision : "receives decisions"
    Paper ||--o| Publication : "published as"
    Paper ||--o{ ConflictOfInterest : "subject of conflict"

    PaperVersion ||--o{ ReviewRound : "evaluated in (1 version to N rounds)"
    PaperVersion ||--o{ Review : "referenced by"

    ReviewRound ||--|{ ReviewAssignment : "contains assignments"
    ReviewRound ||--o| EditorialDecision : "concludes with"

    ReviewAssignment ||--o| Review : "produces"
    ReviewAssignment ||--o| InvitationToken : "invitation linked via"

    Review ||--|{ ReviewScore : "scored across criteria"

    EditorialDecision ||--o| EditorialDecision : "overrides previous"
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

-- Evaluator recommendation
CREATE TYPE "ReviewRecommendation" AS ENUM (
  'ACCEPT',
  'MINOR_REVISION',
  'MAJOR_REVISION',
  'REJECT'
);

-- Admin editorial decision
CREATE TYPE "EditorialDecisionType" AS ENUM (
  'ACCEPT',
  'MINOR_REVISION',
  'MAJOR_REVISION',
  'REJECT'
);

-- Review evaluation criteria (Standard 6 criteria, scored 1 to 5)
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
  'COMPLETED'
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
  'ASSIGNMENT_REMINDER'
);
```

---

## 4. Entity Schema Specifications

### 4.1. `User` Entity
Central identity model for Authors, Evaluators, and Editors/Admins.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `email` | `VARCHAR(255)` | No | — | Unique, Indexed, Lowercase email |
| `passwordHash` | `VARCHAR(255)` | No | — | Argon2id or Bcrypt hash |
| `role` | `UserRole` | No | `'AUTHOR'` | System role guard |
| `isEmailVerified` | `BOOLEAN` | No | `FALSE` | Email verification flag |
| `isActive` | `BOOLEAN` | No | `TRUE` | Soft deactivation flag |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Record creation timestamp |
| `updatedAt` | `TIMESTAMPTZ` | No | `NOW()` | Automatic update timestamp |

- **Indexes:**
  - `UNIQUE INDEX idx_users_email (email)`
  - `INDEX idx_users_role (role)`
- **Deletion Rule:** `RESTRICT` on all foreign key references. Never hard-delete users with papers, reviews, or audit logs.
- **Admin Provisioning Governance:** Admin accounts must never be created through public registration. Initial administrator accounts are provisioned exclusively via a secure bootstrap CLI (`npm run admin:bootstrap`) using environment variables. Database migrations must define schema only and must never contain credentials or seed data.

---

### 4.2. `AuthorProfile` Entity
Academic profile details for submitting researchers.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `User(id)` |
| `salutation` | `VARCHAR(20)` | Yes | `NULL` | e.g. Dr., Prof., Mr., Ms. |
| `firstName` | `VARCHAR(100)` | No | — | Author's first name |
| `lastName` | `VARCHAR(100)` | No | — | Author's last name |
| `affiliation` | `VARCHAR(255)` | No | — | University or Institution |
| `department` | `VARCHAR(255)` | Yes | `NULL` | Department or Faculty |
| `country` | `VARCHAR(100)` | No | — | Country of institution |
| `orcid` | `VARCHAR(19)` | Yes | `NULL` | Formatted ORCID (e.g., `0000-0002-1825-0097`) |
| `biography` | `TEXT` | Yes | `NULL` | Academic biographical statement |

- **Indexes:**
  - `UNIQUE INDEX idx_author_profiles_userId (userId)`
  - `INDEX idx_author_profiles_affiliation (affiliation)`
- **Deletion Rule:** `CASCADE` if parent `User` is purged prior to paper submissions.

---

### 4.3. `EvaluatorExpertise` Entity
Subject-matter tags and capacity rules for peer reviewers.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `User(id)` |
| `discipline` | `VARCHAR(100)` | No | — | Primary field (e.g. Computer Science) |
| `specializations` | `TEXT[]` | No | `'{}'` | Array of keywords / topics |
| `maxActiveReviews`| `INTEGER` | No | `3` | Maximum concurrent assignments |
| `isAvailable` | `BOOLEAN` | No | `TRUE` | Availability toggle for invitations |

- **Indexes:**
  - `UNIQUE INDEX idx_evaluator_expertise_userId (userId)`
  - `INDEX idx_evaluator_expertise_discipline (discipline)`
- **Deletion Rule:** `CASCADE` on `User`.

---

### 4.4. `InvitationToken` Entity
Cryptographically secure single-use tokens for evaluator onboarding and assignments.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `email` | `VARCHAR(255)` | No | — | Target recipient email |
| `tokenHash` | `VARCHAR(255)` | No | — | Unique SHA-256 token hash |
| `purpose` | `VARCHAR(50)` | No | — | `'EVALUATOR_REGISTRATION'` or `'REVIEW_INVITATION'` |
| `assignmentId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `ReviewAssignment(id)` |
| `expiresAt` | `TIMESTAMPTZ` | No | — | Expiration timestamp (e.g. 7 days) |
| `usedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp when token was consumed |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Token generation timestamp |

- **Indexes:**
  - `UNIQUE INDEX idx_invitation_tokens_tokenHash (tokenHash)`
  - `INDEX idx_invitation_tokens_email (email)`
- **Deletion Rule:** `SET NULL` on `ReviewAssignment`.

---

### 4.5. `Paper` Entity
The core research manuscript submission container.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperNumber` | `INTEGER` | No | Auto-inc | Human-friendly paper ID (e.g., JRNL-1042) |
| `primaryAuthorId`| `VARCHAR(36)` | No | — | FK $\to$ `User(id)` (Submitting Author) |
| `title` | `VARCHAR(500)` | No | — | Full manuscript title |
| `abstract` | `TEXT` | No | — | Unstructured abstract (200-500 words) |
| `subjectCategory`| `VARCHAR(100)` | No | — | Scientific discipline classification |
| `keywords` | `TEXT[]` | No | `'{}'` | Array of 3-8 research keywords |
| `status` | `PaperStatus` | No | `'DRAFT'` | Finite State Machine current status |
| `currentVersion` | `INTEGER` | No | `1` | Incrementing version number ($1, 2, \dots$) |
| `submittedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp of initial submission |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Record creation timestamp |
| `updatedAt` | `TIMESTAMPTZ` | No | `NOW()` | Last modified timestamp |

- **Indexes:**
  - `UNIQUE INDEX idx_papers_paperNumber (paperNumber)`
  - `INDEX idx_papers_primaryAuthorId (primaryAuthorId)`
  - `INDEX idx_papers_status (status)`
  - `INDEX idx_papers_subjectCategory (subjectCategory)`
- **Deletion Rule:** `RESTRICT`. Papers cannot be deleted once submitted; withdrawals transition status to `WITHDRAWN`.

---

### 4.6. `PaperAuthor` Entity
Multi-author contributor order, affiliations, and contact details.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `authorOrder` | `INTEGER` | No | — | Author order on paper (1, 2, 3...) |
| `firstName` | `VARCHAR(100)` | No | — | Author given name |
| `lastName` | `VARCHAR(100)` | No | — | Author family name |
| `email` | `VARCHAR(255)` | No | — | Contact email |
| `affiliation` | `VARCHAR(255)` | No | — | Institutional affiliation |
| `country` | `VARCHAR(100)` | No | — | Country of institution |
| `orcid` | `VARCHAR(19)` | Yes | `NULL` | ORCID identifier |
| `isCorresponding`| `BOOLEAN` | No | `FALSE` | Corresponding author flag |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_paper_author_order (paperId, authorOrder)`
  - `INDEX idx_paper_author_email (email)`
- **Deletion Rule:** `CASCADE` on `Paper(id)` if draft is discarded; immutable once paper is submitted.

---

### 4.7. `PaperVersion` Entity
Immutable snapshot of manuscript files, rebuttal letters, and version metadata.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `versionNumber` | `INTEGER` | No | — | Monotonically incrementing (1, 2, 3...) |
| `manuscriptFileKey`| `VARCHAR(500)`| No | — | Storage path to original file |
| `blindedFileKey` | `VARCHAR(500)`| No | — | Storage path to blinded file |
| `rebuttalFileKey` | `VARCHAR(500)`| Yes | `NULL` | Storage path to rebuttal document |
| `changeSummary` | `TEXT` | Yes | `NULL` | Author summary of changes |
| `fileSizeBytes` | `BIGINT` | No | — | File size in bytes |
| `fileChecksum` | `VARCHAR(64)` | No | — | SHA-256 integrity checksum |
| `isLocked` | `BOOLEAN` | No | `TRUE` | Write-once immutability flag |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Version upload timestamp |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_paper_versions_paper_version (paperId, versionNumber)`
  - `INDEX idx_paper_versions_paperId (paperId)`
- **Deletion Rule:** `RESTRICT`. Versions cannot be deleted once created.
- **Storage Key Privacy:** The file keys (`manuscriptFileKey`, `blindedFileKey`, `rebuttalFileKey`) are private server-side storage paths and must **never** be exposed in API responses. Clients receive opaque version IDs and authenticated streaming URLs.

---

### 4.8. `ReviewRound` Entity
Coordinates review cycles, linking a specific `PaperVersion` to assignments and decisions.
- **Domain Rule:** Every review round must evaluate **exactly one manuscript version** (`paperVersionId`). A single `PaperVersion` may be associated with multiple review rounds if a re-evaluation is initiated without file changes.
- **Assignment Quorum:** In the standard MVP workflow, each review round assigns **exactly two distinct evaluators** by default (custom reviewer counts supported as future configurable extension).

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `paperVersionId` | `VARCHAR(36)` | No | — | FK $\to$ `PaperVersion(id)` |
| `roundNumber` | `INTEGER` | No | `1` | Review round ($1, 2, \dots$) |
| `status` | `RoundStatus` | No | `'PENDING'` | Round lifecycle state |
| `targetDeadline` | `TIMESTAMPTZ` | No | — | Target round completion date |
| `startedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Round initiation timestamp |
| `completedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Round conclusion timestamp |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_review_rounds_paper_round (paperId, roundNumber)`
  - `INDEX idx_review_rounds_paperVersionId (paperVersionId)`
- **Deletion Rule:** `RESTRICT`.

---

### 4.9. `ReviewAssignment` Entity
Manages individual evaluator invitations and assignment states per review round.
- **Domain Rule:** In the standard MVP workflow, exactly two distinct `ReviewAssignment` records are created per `ReviewRound`. Each assignment is bound to the round's specific `paperVersionId`.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `reviewRoundId` | `VARCHAR(36)` | No | — | FK $\to$ `ReviewRound(id)` |
| `evaluatorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `status` | `AssignmentStatus`| No | `'INVITED'` | Current assignment status |
| `invitedAt` | `TIMESTAMPTZ` | No | `NOW()` | Invitation dispatch timestamp |
| `respondedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Acceptance or decline timestamp |
| `deadlineAt` | `TIMESTAMPTZ` | No | — | Review submission deadline |
| `declineReason` | `TEXT` | Yes | `NULL` | Optional reason if declined |
| `cancelledAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp if cancelled by editor |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_review_assignment_unique (reviewRoundId, evaluatorId)`
  - `INDEX idx_review_assignment_evaluatorId (evaluatorId)`
  - `INDEX idx_review_assignment_status (status)`
- **Deletion Rule:** `RESTRICT`. Historical assignments are preserved.

---

### 4.10. `Review` Entity
The submitted evaluation report authored by an independent evaluator.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `assignmentId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `ReviewAssignment(id)` |
| `paperVersionId` | `VARCHAR(36)` | No | — | FK $\to$ `PaperVersion(id)` |
| `evaluatorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `recommendation` | `ReviewRecommendation`| No | — | Evaluator's formal recommendation |
| `commentsForAuthor`| `TEXT` | No | — | Sanitized remarks shared with author |
| `confidentialComments`| `TEXT`| Yes | `NULL` | Remarks visible strictly to Editors |
| `submittedAt` | `TIMESTAMPTZ` | No | `NOW()` | Formal submission timestamp |
| `isLocked` | `BOOLEAN` | No | `TRUE` | Locked post-submission |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_reviews_assignmentId (assignmentId)`
  - `INDEX idx_reviews_paperVersionId (paperVersionId)`
  - `INDEX idx_reviews_evaluatorId (evaluatorId)`
- **Deletion Rule:** `RESTRICT`. Reviews cannot be deleted.

---

### 4.11. `ReviewScore` Entity
Structured multi-criteria quantitative evaluation records.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `reviewId` | `VARCHAR(36)` | No | — | FK $\to$ `Review(id)` |
| `criterion` | `ScoreCriterion`| No | — | Evaluated dimension |
| `score` | `SMALLINT` | No | — | Integer scale 1 to 5 (CHECK score BETWEEN 1 AND 5) |
| `remarks` | `VARCHAR(500)` | Yes | `NULL` | Optional specific comment on criterion |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_review_scores_criterion (reviewId, criterion)`
- **Deletion Rule:** `CASCADE` on parent `Review(id)`.

---

### 4.12. `EditorialDecision` Entity
Authoritative editorial decisions issued by the Editor-in-Chief or Managing Editor.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | FK $\to$ `Paper(id)` |
| `reviewRoundId` | `VARCHAR(36)` | No | — | FK $\to$ `ReviewRound(id)` |
| `editorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `decisionType` | `EditorialDecisionType`| No | — | Formal editorial verdict |
| `decisionLetter` | `TEXT` | No | — | Official notification text to author |
| `revisionDeadline`| `TIMESTAMPTZ` | Yes | `NULL` | Due date if revision requested |
| `isOverride` | `BOOLEAN` | No | `FALSE` | Flag if overriding prior decision |
| `previousDecisionId`| `VARCHAR(36)`| Yes | `NULL` | FK $\to$ `EditorialDecision(id)` (self-ref) |
| `overrideReason` | `TEXT` | Yes | `NULL` | Mandatory reason if `isOverride = TRUE` |
| `renderedAt` | `TIMESTAMPTZ` | No | `NOW()` | Decision timestamp |

- **Constraints & Indexes:**
  - `INDEX idx_editorial_decisions_paperId (paperId)`
  - `INDEX idx_editorial_decisions_editorId (editorId)`
  - `INDEX idx_editorial_decisions_previous (previousDecisionId)`
- **Business Constraint:**
  - `CHECK ((isOverride = FALSE AND overrideReason IS NULL) OR (isOverride = TRUE AND overrideReason IS NOT NULL AND length(overrideReason) >= 20))`
- **Deletion Rule:** `RESTRICT`. All decisions are permanent records.

---

### 4.13. `Publication` Entity
Metadata and final production publication record for accepted papers.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `paperId` | `VARCHAR(36)` | No | — | Unique, FK $\to$ `Paper(id)` |
| `doi` | `VARCHAR(100)` | No | — | Unique, Registered Digital Object Identifier |
| `volume` | `INTEGER` | No | — | Journal Volume |
| `issue` | `INTEGER` | No | — | Journal Issue |
| `articleNumber` | `VARCHAR(50)` | Yes | `NULL` | Article sequence number |
| `startPage` | `INTEGER` | Yes | `NULL` | Starting page number |
| `endPage` | `INTEGER` | Yes | `NULL` | Ending page number |
| `cameraReadyFileKey`| `VARCHAR(500)`| No | — | Path to final publication PDF |
| `publishedAt` | `TIMESTAMPTZ` | No | `NOW()` | Public release timestamp |
| `isUnpublished` | `BOOLEAN` | No | `FALSE` | Retraction / unpublish flag |
| `unpublishReason` | `TEXT` | Yes | `NULL` | Mandatory reason if unpublished |
| `unpublishedAt` | `TIMESTAMPTZ` | Yes | `NULL` | Timestamp of unpublication |
| `citationCount` | `INTEGER` | No | `0` | Metrics tracking |

- **Constraints & Indexes:**
  - `UNIQUE INDEX idx_publications_paperId (paperId)`
  - `UNIQUE INDEX idx_publications_doi (doi)`
  - `INDEX idx_publications_volume_issue (volume, issue)`
- **Deletion Rule:** `RESTRICT`. Published works are permanent.

---

### 4.14. `ConflictOfInterest` Entity
Identifies and prevents conflicting reviewer assignments.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `evaluatorId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `paperId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `Paper(id)` |
| `authorId` | `VARCHAR(36)` | Yes | `NULL` | FK $\to$ `User(id)` |
| `reason` | `VARCHAR(255)` | No | — | Reason (e.g. Co-author, Same Institution) |
| `declaredAt` | `TIMESTAMPTZ` | No | `NOW()` | Declaration timestamp |

- **Indexes:**
  - `INDEX idx_coi_evaluator (evaluatorId)`
  - `INDEX idx_coi_paper (paperId)`
- **Deletion Rule:** `CASCADE` on `User` or `Paper`.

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
Server-side refresh token tracking with rotation and revocation.

| Column | Data Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `VARCHAR(36)` | No | `gen_random_uuid()` | Primary Key |
| `userId` | `VARCHAR(36)` | No | — | FK $\to$ `User(id)` |
| `refreshTokenHash`| `VARCHAR(255)`| No | — | SHA-256 hash of refresh token |
| `ipAddress` | `VARCHAR(45)` | Yes | `NULL` | Origin IP |
| `userAgent` | `VARCHAR(500)` | Yes | `NULL` | Client browser string |
| `isRevoked` | `BOOLEAN` | No | `FALSE` | Revocation status |
| `expiresAt` | `TIMESTAMPTZ` | No | — | Expiration timestamp |
| `createdAt` | `TIMESTAMPTZ` | No | `NOW()` | Session login timestamp |

- **Indexes:**
  - `INDEX idx_user_sessions_lookup (userId, isRevoked)`
  - `INDEX idx_user_sessions_hash (refreshTokenHash)`
- **Deletion Rule:** `CASCADE` on `User(id)`.

---

## 5. Verification Against Business Rules

1. **Multiple Authors:** Supported through 1:N `PaperAuthor` with `authorOrder` and `isCorresponding`.
2. **Exactly Two Independent Evaluators:** `ReviewRound` assigns exactly 2 distinct `ReviewAssignment` records in standard workflow with individual `Review` scorecards (custom counts supported via future configuration).
3. **Exact Manuscript Version Reviewed:** Every `ReviewRound` evaluates exactly one `PaperVersion`, a `PaperVersion` can be evaluated across multiple rounds, and both `ReviewRound` and `Review` store explicit foreign keys to `PaperVersion(id)`.
4. **Structured Six-Criteria Scoring:** Exactly 6 criteria scored 1 to 5 (`RESEARCH_ORIGINALITY`, `TECHNICAL_QUALITY`, `METHODOLOGY`, `RESULTS_ANALYSIS`, `WRITING_PRESENTATION`, `REFERENCES_CITATIONS`).
5. **Separate Recommendations & Decisions:** `Review.recommendation` (`ReviewRecommendation`: `ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`) is distinct from `EditorialDecision.decisionType` (`EditorialDecisionType`: `ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`).
6. **Admin Override Preservation:** `EditorialDecision` contains self-referencing `previousDecisionId` and enforces `overrideReason`.
7. **Immutable Versions & Private Storage:** `PaperVersion` records are locked and append-only; file storage keys are private server paths and never leaked to API responses.
8. **Audit Trail Completeness:** `AuditLog` captures user, action, entity, JSONB diffs, IP, and timestamps for all state mutations.
9. **Admin Provisioning Decoupling:** Initial administrator is created via secure bootstrap CLI (`npm run admin:bootstrap`) using environment variables, keeping migration files purely schema-focused.

