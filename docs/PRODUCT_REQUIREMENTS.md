# Product Requirements Document (PRD)
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.2.0 (updated 2026-12-09 — see §1.3 for what has shipped since 1.1.0)  
> **Classification:** Internal System Specification & Engineering Reference  
> **Status:** Refined Blueprint (Phase 2A.1), since generalized well past this document's original scope — §1.3  
> **Target Release:** Production Academic SaaS

---

## 1. Project Overview & System Vision

### 1.1. Executive Summary
The **Journal Submission, Peer Review & Publication Management System** is an enterprise-grade academic publishing platform designed to automate and safeguard the entire lifecycle of scholarly research papers. The system facilitates initial submission, multi-author attribution, administrative screening, double-blind peer review, multi-round author revisions, formal editorial decision-making, and open-access public archiving.

### 1.2. Strategic Objectives
- **Integrity & Rigor:** Enforce double-blind peer review protocols where author and reviewer identities are completely shielded from each other.
- **Traceability & Auditability:** Maintain an immutable audit log of all critical editorial actions, decisions, file uploads, and overrides.
- **Reliable Versioning:** Ensure manuscript revisions generate immutable versions ($v1, v2, \dots, vn$) so that reviews are permanently anchored to the exact artifact evaluated.
- **Security & Data Privacy:** Protect proprietary, unreleased research manuscripts through isolated, non-public storage with signed/authenticated access controls.
- **Operational Efficiency:** Provide dedicated, role-specific portals for Authors, Evaluators, and Editors/Admins that eliminate manual email coordination and status ambiguities.

### 1.3. What has shipped since 1.1.0 (current reality)
This document was written before any code existed and describes the original single-journal,
journal-only product. The system has since been generalized in four ways; the sections below are
still accurate for the single-journal, journal-paper case they were written for, but do not mention
any of the following (see AGENTS.md §3.4–§3.6 and `docs/PROJECT_HANDOFF.md` §6 for the authoritative,
currently-maintained status):

- **Multi-journal.** The product now supports any number of journals, each with its own
  `Journal → Volume → Issue → published article` hierarchy, its own subject-area list, and its own
  Online First queue. Every admin manages every journal (no per-journal editor role). An author
  chooses a journal, and optionally a volume/issue, as a *request* — the editor confirms the actual
  placement at publication time, and either way the choice is audited.
- **Conferences.** The product also accepts conference papers (call for papers, tracks, deadline
  extensions, a per-conference Program Committee review, and a batch release of accept/reject
  decisions for the whole conference at once). A conference paper reuses the same submission,
  manuscript-versioning and double-blind-review machinery as a journal paper; it is blocked by three
  independent layers from ever entering a journal-only step (direct publication, production,
  publication, issue assignment) until a conference-specific equivalent of that step is designed and
  built. Conference proceedings publication (camera-ready, presentation) was scoped, then explicitly
  dropped by the product owner; it will not be built.
- **Recent-2FA step-up.** A signed-in admin session is not, by itself, sufficient to perform roughly
  a dozen especially sensitive actions (direct publication, archive/conference release, user
  deactivation, 2FA reset, and others) — those additionally require a TOTP code re-verified within
  the last 5 minutes, independent of ordinary 2FA login.
- **Evaluator continuity.** By default, the same two evaluators who reviewed a paper's first round
  continue to review every later revision round of that paper, rather than being reassigned from
  scratch each round (an unavailable evaluator is replaced into the vacant slot by the admin). Each
  evaluator can mark a round "ready to publish" as an advisory signal; the admin's editorial decision
  is unchanged as the sole authority. A paper is capped at a bounded number of real review rounds
  before the admin must accept or reject outright.
- Account self-service (change password, change e-mail while signed in) and a step-up rate limit keyed
  by both user and IP were added as a polish pass (2026-12-09); see `docs/POLISH_PROGRESS.md`.

None of this changes the double-blind confidentiality guarantees, the audit trail, or the backend-only
enforcement principle in §1.2 — each generalization reuses the same enforcement patterns rather than
relaxing them.

---

## 2. User Roles & Personas

```mermaid
graph LR
    subgraph Roles
        A[Author]
        E[Evaluator / Reviewer]
        M[Admin / Managing Editor]
    end
    A -->|Submits Research| Paper[(Manuscript v1..vn)]
    M -->|Screens & Assigns| Paper
    E -->|Independent Assessment| Evaluation[Evaluation Report]
    Evaluation -->|Informs Decision| M
    M -->|Publishes| Archive[Public Journal Archive]
```

### 2.1. AUTHOR (Submitting Researcher)
- **Profile:** Researchers, academicians, and scholars seeking to publish peer-reviewed papers.
- **Key Responsibilities:**
  - Register and manage academic profile (ORCID, affiliation, bio, research fields).
  - Draft and submit manuscripts with metadata (title, abstract, keywords, subject category).
  - Manage multiple co-authors (ordering, affiliations, corresponding author flags).
  - Upload primary manuscript documents (PDF/DOCX) and supplementary materials.
  - Track real-time progress through clear lifecycle statuses.
  - Review author-visible evaluator feedback and editorial decision letters.
  - Submit revised manuscripts with comprehensive point-by-point response letters.
  - Request paper withdrawal when necessary.

### 2.2. EVALUATOR (Peer Reviewer)
- **Profile:** Subject-matter experts invited by editors to impartially evaluate scientific merit.
- **Key Responsibilities:**
  - Accept invitation via secure, one-time invitation links generated by the editorial office.
  - Access assigned papers securely through the Evaluator Portal.
  - Accept or decline review assignments within configured response windows.
  - Review blinded manuscripts without access to author identities or affiliations.
  - Formulate independent reviews isolated from other evaluators.
  - Submit structured scorecards across defined evaluation criteria (originality, methodology, scientific rigor, clarity, references).
  - Provide partitioned feedback:
    1. **Author-Visible Comments:** Constructive feedback and required revisions.
    2. **Confidential Editorial Comments:** Sensitive observations, ethical concerns, or explicit recommendations visible only to Editors.
  - Submit a formal recommendation (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`).
  - View personal historical review records.

### 2.3. ADMIN (Editor-in-Chief / Managing Editor)
- **Profile:** Editorial board members and journal staff managing the scientific and operational workflow.
- **Key Responsibilities:**
  - Login via dedicated administrative authentication credentials (no public registration permitted).
  - Perform initial desk screening (verifying scope, formatting, plagiarism, basic rigor).
  - Render immediate desk decisions (`DESK_REJECTED` or proceed to review).
  - Search and match qualified evaluators by subject domain.
  - Issue evaluator invitations (exactly 2 distinct evaluators required per paper review round in the default MVP workflow; configurable count supported as future extension).
  - Monitor reviewer deadlines, reassign reviewers, or cancel overdue assignments.
  - Synthesize multiple evaluator recommendations once reviews are completed.
  - Render binding editorial decisions (`ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`).
  - Override previous decisions when warranted, mandating an immutable recorded justification.
  - Manage production pipelines for accepted papers (formatting, volume, issue, DOI assignment).
  - Publish papers to the public journal catalog.
  - Inspect audit logs and monitor journal performance metrics (turnaround times, acceptance rates).

---

## 3. Role-Based Permissions Matrix

| Capability / Action | Author | Evaluator | Admin |
| :--- | :---: | :---: | :---: |
| **Public Self-Registration** | ✅ Yes | ❌ No (Invite only) | ❌ No (Bootstrap CLI only) |
| **Create & Edit Draft Papers** | ✅ Yes (Own papers) | ❌ No | ❌ No |
| **Submit Paper for Review** | ✅ Yes (Own papers) | ❌ No | ❌ No |
| **Add / Reorder Co-Authors** | ✅ Yes (Own papers) | ❌ No | ❌ No |
| **View Unblinded Author Info** | ✅ Yes (Own papers) | ❌ No (Blind) | ✅ Yes |
| **Desk Screen Submissions** | ❌ No | ❌ No | ✅ Yes |
| **Desk Reject Submission** | ❌ No | ❌ No | ✅ Yes |
| **Invite Evaluators** | ❌ No | ❌ No | ✅ Yes (Exactly 2 default) |
| **Accept / Decline Review Invitation** | ❌ No | ✅ Yes (Assigned only)| ❌ No |
| **Download Blinded Manuscript** | ✅ Yes (Own papers) | ✅ Yes (Assigned only)| ✅ Yes |
| **View Other Reviewers' Reviews** | ❌ No | ❌ No (Blind isolation)| ✅ Yes |
| **Submit Evaluation & Recommendation** | ❌ No | ✅ Yes (Assigned only)| ❌ No |
| **View Confidential Reviewer Notes** | ❌ No | ✅ Yes (Own notes) | ✅ Yes |
| **View Author-Visible Review Feedback** | ✅ Yes (Post-decision)| ✅ Yes (Own feedback) | ✅ Yes |
| **Issue Official Editorial Decision** | ❌ No | ❌ No | ✅ Yes |
| **Override Previous Editorial Decision** | ❌ No | ❌ No | ✅ Yes (With reason) |
| **Submit Manuscript Revision ($v_{n+1}$)** | ✅ Yes (If requested) | ❌ No | ❌ No |
| **Move Paper to Production** | ❌ No | ❌ No | ✅ Yes |
| **Publish Paper to Public Archive** | ❌ No | ❌ No | ✅ Yes |
| **Unpublish / Retract Paper** | ❌ No | ❌ No | ✅ Yes (With reason) |
| **Request Paper Withdrawal** | ✅ Yes (Own papers) | ❌ No | ❌ No |
| **Approve / Confirm Withdrawal** | ❌ No | ❌ No | ✅ Yes |
| **View System Audit Logs** | ❌ No | ❌ No | ✅ Yes |

---

## 4. End-to-End Submission & Peer Review Workflow

```mermaid
sequenceDiagram
    autonumber
    actor A as Author
    actor E as Editor / Admin
    actor R1 as Evaluator 1
    actor R2 as Evaluator 2
    participant S as Journal System
    participant Pub as Public Archive

    A->>S: Submit Manuscript (v1 + Co-authors + Metadata)
    S-->>E: Notify: New Submission (ADMIN_SCREENING)
    
    alt Desk Reject
        E->>S: Desk Reject (Reason recorded)
        S-->>A: Notify: Desk Rejected
    else Send to Review
        E->>S: Assign Evaluators (R1, R2)
        S-->>R1: Invite to Review
        S-->>R2: Invite to Review
        R1->>S: Accept Assignment
        R2->>S: Accept Assignment
        S->>S: Status -> UNDER_REVIEW
        
        par Independent Review
            R1->>S: Submit Review 1 (Scores + Blind Comments + Recommendation)
        and
            R2->>S: Submit Review 2 (Scores + Blind Comments + Recommendation)
        end
        
        S->>S: Status -> REVIEWS_COMPLETED / DECISION_PENDING
        S-->>E: Notify: All Reviews Submitted
    end

    alt Major / Minor Revision
        E->>S: Issue Decision (REVISION_REQUIRED)
        S-->>A: Notify with Author-Visible Feedback
        A->>S: Submit Revised Manuscript (v2 + Rebuttal Letter)
        S->>S: Status -> REVISION_SUBMITTED -> UNDER_REVIEW / DECISION_PENDING
    else Accept
        E->>S: Issue Decision (ACCEPTED)
        S->>S: Status -> IN_PRODUCTION
        E->>S: Assign DOI, Volume, Issue & Publish
        S->>Pub: Release to Public Archive (PUBLISHED)
        S-->>A: Notify: Published
    else Reject
        E->>S: Issue Decision (REJECTED)
        S-->>A: Notify with Decision Letter
    end
```

### Detailed Workflow Stages:
1. **Author Submission:**
   - Author registers/logs in and creates a submission draft.
   - Author enters paper title, abstract, subject classification, and keywords.
   - Author inputs all co-authors with full names, affiliations, email addresses, and designates corresponding author(s).
   - Author uploads the initial manuscript PDF/DOCX (Version 1).
   - Author clicks "Submit". Status transitions: `DRAFT` $\to$ `SUBMITTED`.

2. **Editorial Screening (Desk Triage):**
   - Admin receives submission and reviews for basic scope, formatting compliance, and ethical standards.
   - If unacceptable: Admin issues `DESK_REJECTED` with an explanatory note to the author.
   - If acceptable: Admin moves paper to `AWAITING_REVIEWER_ASSIGNMENT`.

3. **Reviewer Assignment & Invitation (Slot Architecture):**
   - Admin assigns evaluators to exactly two distinct reviewer positions (Slot 1 and Slot 2) for the review round (configurable count supported as future extension).
   - System dispatches invitation tokens and records assignment status as `INVITED`.
   - Evaluators have a configurable acceptance window (e.g., 5 business days).
   - If an evaluator declines, the declined assignment remains in the database for complete audit history, and the editor assigns a replacement evaluator to that same vacated slot.
   - When an evaluator accepts: Status $\to$ `ACCEPTED`.
   - When both Slot 1 and Slot 2 have accepted active assignments: Paper status transitions to `UNDER_REVIEW`.

4. **Independent Double-Blind Evaluation:**
   - Evaluator downloads the blinded manuscript ($v1$).
   - Evaluators cannot see author details, affiliations, or acknowledgments.
   - Evaluators complete an objective scorecard across exactly six criteria:
     - 1. Research Originality (1–5)
     - 2. Technical Quality (1–5)
     - 3. Methodology (1–5)
     - 4. Results and Analysis (1–5)
     - 5. Writing and Presentation (1–5)
     - 6. References and Citations (1–5)
   - Evaluator provides:
     - **Author-Visible Feedback** (constructive critiques, questions, line-by-line recommendations).
     - **Confidential Editorial Comments** (candid assessment reserved for editors).
   - Evaluator selects recommendation: `ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, or `REJECT`.
   - Review is submitted (`AssignmentStatus` $\to$ `SUBMITTED`).
   - Reviewers **never** see the other reviewer's scores, comments, or recommendation prior to submitting their own.

5. **Reviews Completed & Editorial Decision:**
   - Once all assigned reviews are submitted: Paper status $\to$ `REVIEWS_COMPLETED`, then `DECISION_PENDING`.
   - Admin inspects both independent evaluations side-by-side.
   - Admin renders official Editorial Decision:
     - **`ACCEPT`:** Paper accepted without further revisions.
     - **`MINOR_REVISION`:** Minor textual, stylistic, or reference revisions required within 14 days.
     - **`MAJOR_REVISION`:** Substantial experimental, theoretical, or structural revisions required within 45 days.
     - **`REJECT`:** Submission rejected.

6. **Revision Cycle (If Applicable):**
   - Author receives the decision letter and sanitized, author-visible evaluator feedback.
   - Author prepares revised manuscript and a point-by-point response letter addressing each critique.
   - Author uploads the revised document. The system creates an immutable **Version 2** ($v2$).
   - Status transitions to `REVISION_SUBMITTED`.
   - Admin determines whether $v2$ requires a second review round with the original evaluators or can be decided directly by the editor.

7. **Production & Publication:**
   - Accepted papers transition to `IN_PRODUCTION`.
   - Editorial team enters publication metadata: Volume, Issue, Article Number, Page Range, and assigns an optional persistent digital identifier (DOI). External citation count tracking is excluded from the MVP.
   - Final sanitized publication PDF is uploaded.
   - Admin executes "Publish". Status transitions to `PUBLISHED`.
   - The paper is immediately indexed and displayed in the public journal archive.

---

## 5. Lifecycle Status Architecture & Decoupling

The platform guarantees strict data separation between paper lifecycle states, reviewer assignments, reviewer recommendations, and administrative decisions.

### 5.1. Paper Status (`PaperStatus`)
Total: 16 discrete states.

| Status | Description | Allowed Next States |
| :--- | :--- | :--- |
| `DRAFT` | Author is composing the submission metadata and files. | `SUBMITTED` |
| `SUBMITTED` | Paper submitted by author, awaiting initial intake. | `ADMIN_SCREENING`, `WITHDRAWAL_REQUESTED` |
| `ADMIN_SCREENING` | Editor is evaluating manuscript suitability and integrity. | `DESK_REJECTED`, `AWAITING_REVIEWER_ASSIGNMENT`, `WITHDRAWAL_REQUESTED` |
| `DESK_REJECTED` | Editor rejected submission prior to peer review. | *Terminal state* |
| `AWAITING_REVIEWER_ASSIGNMENT`| Screened and approved for review; awaiting evaluator pairing. | `UNDER_REVIEW`, `WITHDRAWAL_REQUESTED` |
| `UNDER_REVIEW` | Assigned evaluators are actively reviewing the manuscript. | `REVIEWS_COMPLETED`, `WITHDRAWAL_REQUESTED` |
| `REVIEWS_COMPLETED` | All required reviews have been formally submitted. | `DECISION_PENDING`, `WITHDRAWAL_REQUESTED` |
| `DECISION_PENDING` | Editor is formulating the formal decision letter. | `ACCEPTED`, `REVISION_REQUIRED`, `REJECTED`, `WITHDRAWAL_REQUESTED` |
| `REVISION_REQUIRED` | Decision rendered requesting author revisions. | `REVISION_SUBMITTED`, `WITHDRAWAL_REQUESTED` |
| `REVISION_SUBMITTED` | Author submitted revision ($v_{n+1}$) and response letter. | `UNDER_REVIEW`, `DECISION_PENDING`, `WITHDRAWAL_REQUESTED` |
| `ACCEPTED` | Formally accepted for publication. | `IN_PRODUCTION`, `WITHDRAWAL_REQUESTED` |
| `REJECTED` | Formally rejected post-peer review. | *Terminal state* |
| `IN_PRODUCTION` | Typesetting, copyediting, DOI assignment in progress. | `PUBLISHED`, `WITHDRAWAL_REQUESTED` |
| `PUBLISHED` | Published in journal archive; publicly accessible. | *Terminal state* |
| `WITHDRAWAL_REQUESTED` | Author requested withdrawal; pending admin approval. | `WITHDRAWN`, *Previous state (if declined)* |
| `WITHDRAWN` | Submission formally withdrawn from consideration. | *Terminal state* |

### 5.2. Evaluator Assignment Status (`AssignmentStatus`)
- `INVITED`: Reviewer sent invitation email with secure token.
- `ACCEPTED`: Reviewer accepted assignment; review window starts.
- `DECLINED`: Reviewer declined assignment; editor prompted to replace.
- `IN_PROGRESS`: Reviewer opened manuscript and began scorecard.
- `SUBMITTED`: Review finalized and locked; cannot be edited.
- `CANCELLED`: Admin rescinded the assignment.

### 5.3. Evaluator Recommendation (`ReviewRecommendation`)
- `ACCEPT`
- `MINOR_REVISION`
- `MAJOR_REVISION`
- `REJECT`

### 5.4. Editorial Decision Type (`EditorialDecisionType`)
- `ACCEPT`
- `MINOR_REVISION`
- `MAJOR_REVISION`
- `REJECT`

---

## 6. Reviewer Assignment & Evaluation Rules

### 6.1. Assignment Rules
1. **Exactly Two Evaluators Rule:** In the standard MVP workflow, **exactly two distinct, non-conflicted evaluators** must be assigned, accept, and submit reviews for an editorial decision to be rendered during standard review. (Future journal configurations supporting custom reviewer counts will be accommodated via configurable settings, but the baseline default is strictly two).
2. **Conflict of Interest Protection:** Evaluators cannot review manuscripts where:
   - Evaluator is a co-author on the paper.
   - Evaluator shares an institutional domain with the primary author (configurable check).
3. **Double-Blind Integrity:**
   - Anonymized manuscripts: Author identities, affiliations, and identifying acknowledgments are stripped or withheld from evaluators.
   - Evaluator anonymity: Reviewer names, emails, and institutions are strictly withheld from authors across all interfaces and API responses.
4. **Independent Review Isolation:**
   - Evaluator A cannot view Evaluator B's identity, scorecard, comments, or recommendation until Evaluator A has submitted their own evaluation.

### 6.2. Evaluation Rubric & Structured Scoring
Every review must capture both quantitative scoring across exactly six criteria and qualitative prose:

```typescript
interface EvaluationSubmission {
  assignmentId: string;
  manuscriptVersionId: string; // Must match the version evaluated in this review round
  scores: {
    researchOriginality: number; // 1 - 5 (1 = Poor, 5 = Outstanding)
    technicalQuality: number;    // 1 - 5
    methodology: number;         // 1 - 5
    resultsAnalysis: number;     // 1 - 5
    writingPresentation: number; // 1 - 5
    referencesCitations: number; // 1 - 5
  };
  commentsForAuthor: string;     // Sanitized Markdown visible to author post-decision
  confidentialComments: string;  // Markdown visible ONLY to Editorial team
  recommendation: 'ACCEPT' | 'MINOR_REVISION' | 'MAJOR_REVISION' | 'REJECT';
}
```

---

## 7. Versioning, Revisions & Editorial Overrides

### 7.1. Manuscript Version and Review Round Relationship
- **One Version Per Round:** Every review round (`ReviewRound`) must evaluate **exactly one manuscript version** (`PaperVersion`).
- **Multi-Round Association:** A single `PaperVersion` may be associated with multiple review rounds if a new evaluation round is required without requiring author file changes (1 `PaperVersion` $\to$ N `ReviewRound`).
- **Exact Version Linking:** Every review assignment (`ReviewAssignment`) and submitted review (`Review`) must reference the precise `PaperVersion` evaluated.
- **Immutable Manuscript Versioning:**
  - Initial submission generates `ManuscriptVersion` $1$ ($v1$).
  - When an author is asked to revise (`REVISION_REQUIRED`), the author submits a revision which generates `ManuscriptVersion` $n+1$ ($v2, v3, \dots$).
  - Each version encapsulates `versionNumber`, private `manuscriptFileKey`, private `blindedFileKey`, optional `rebuttalLetterFileKey`, `changeSummary`, and `createdAt` timestamp.
  - **Zero In-Place Overwrites:** File records are never updated in place. Once created, a `ManuscriptVersion` is strictly immutable.
  - Storage file keys (`manuscriptFileKey`, `blindedFileKey`) are internal disk references and are **never exposed** in client-facing API responses. Clients receive opaque resource IDs and secure streaming endpoints.

### 7.2. Administrative Editorial Overrides
- In extraordinary circumstances (e.g., reviewer misconduct, plagiarism uncovered post-acceptance, or editorial board consensus), an Admin may override a previous decision.
- **Protocol:**
  1. The existing decision is archived in the `EditorialDecisionHistory` table.
  2. The new decision is recorded with a **mandatory non-empty `overrideReason`** string (minimum 25 characters).
  3. An `AuditLog` entry is generated capturing: previous decision, new decision, editor ID, timestamp, and justification.
  4. The paper status updates accordingly.

---

## 8. Security, Privacy & Data Protection Requirements

```mermaid
graph TD
    Client[Web Browser / API Client]
    subgraph Security Perimeter
        AuthCheck{Auth Middleware}
        RBACCheck{RBAC & Ownership Guard}
        ZodCheck{Zod Schema Validation}
        PrivateStorage[(Private Storage Volume)]
    end
    DB[(PostgreSQL / Prisma)]

    Client -->|Bearer / Cookie| AuthCheck
    AuthCheck -->|Authenticated User| RBACCheck
    RBACCheck -->|Authorized Action| ZodCheck
    ZodCheck -->|Read / Write Metadata| DB
    ZodCheck -->|Stream Authorized Manuscript| PrivateStorage
```

### 8.1. Authentication Architecture
- **Admin Provisioning Security:** Admin accounts must never be created through public registration endpoints. The initial administrative account is established strictly via a secure, one-time bootstrap CLI command (`npm run admin:bootstrap` or `node dist/scripts/bootstrap-admin.js`) reading credentials from environment variables (`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME`). Database migrations must alter schema only and must **never** contain credentials or seed data.
- **Password Protection:** Passwords hashed with `argon2id` (or `bcrypt` with 12+ rounds). No plaintext passwords ever logged or stored.
- **Session / Token Security:**
  - Short-lived Access Tokens (JWT, 15m expiration) signed with HMAC-SHA256/RSA.
  - Refresh Tokens stored securely in `httpOnly`, `Secure`, `SameSite=Strict` cookies or dedicated revocation-tracked database records.
- **Account Invitation Security:**
  - Evaluator invitations use cryptographically secure random tokens (UUIDv4 or 32-byte hex) with an explicit expiration timestamp (e.g., 7 days).
  - Single-use invite tokens are invalidated immediately upon account creation.
- **Email Verification:** Required for public author accounts prior to paper submission.

### 8.2. Authorization & Role-Based Access Control (RBAC)
- All authorization decisions **must** execute on the server side:
  - Authors may only access papers where `paper.authorId === user.id` or user is an author.
  - Evaluators may only access manuscripts where they have an active `ReviewAssignment`.
  - Double-blind masking: Database queries or serialization DTOs must omit author identifying fields when responding to evaluator requests, and omit reviewer identifying fields when responding to author requests.

### 8.3. Private File Storage Architecture
- **No Database Blobs:** Manuscripts must **never** be stored as byte arrays or base64 text in database tables.
- **Storage Isolation:** Manuscripts are stored in a dedicated directory outside the public web root (e.g., `./storage/manuscripts/{paperId}/{versionId}/{fileName}`) or private S3 bucket.
- **Streaming Access:** Files are delivered to authorized clients solely through an authenticated streaming controller:
  `GET /api/v1/papers/:paperId/versions/:versionId/download`
  Validates:
  1. User authentication.
  2. Role permissions (Admin, or Author of paper, or Assigned Reviewer).
  3. Correct version blinding (serving anonymized manuscript to reviewer).

### 8.4. File Upload Validation & Hygiene
- **Allowed MIME Types:** Strictly whitelist `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (DOCX).
- **Magic Number Verification:** Validate file headers to prevent executable renaming attacks.
- **Size Limits:** Max 25 MB per manuscript file; max 10 MB per supplementary file.
- **Filename Sanitization:** Uploaded filenames are stripped of path traversals (`../`), non-ASCII characters, and replaced with deterministic UUID-based storage keys.

### 8.5. Immutable System Audit Log
Every significant system mutation must generate an immutable record in the `AuditLog` table:

```typescript
interface AuditLogEntry {
  id: string;
  timestamp: Date;
  userId: string | null;       // Null for system/cron events
  userRole: 'AUTHOR' | 'EVALUATOR' | 'ADMIN' | 'SYSTEM';
  action: string;              // e.g., 'PAPER_SUBMITTED', 'DECISION_OVERRIDDEN'
  entityType: string;          // e.g., 'Paper', 'ReviewAssignment', 'EditorialDecision'
  entityId: string;
  details: Record<string, any>;// Old state, new state, diff, metadata
  ipAddress?: string;
  userAgent?: string;
}
```

---

## 9. Monorepo Structure & File Layout (Target Step 1+)

```
/
├── AGENTS.md                  # Permanent AI & engineering constitution
├── docs/
│   └── PRODUCT_REQUIREMENTS.md# This product requirements document
├── package.json               # Root npm workspaces configuration
├── apps/
│   ├── api/                   # Backend Express.js application
│   │   ├── prisma/
│   │   │   └── schema.prisma  # PostgreSQL relational schema
│   │   ├── src/
│   │   │   ├── controllers/   # Request orchestration
│   │   │   ├── services/      # Business logic & FSM transitions
│   │   │   ├── routes/        # /api/v1 router definitions
│   │   │   ├── middlewares/   # Auth, RBAC, upload, error handler
│   │   │   ├── validations/   # Zod request schemas
│   │   │   └── utils/         # Token, crypto, file helpers
│   │   └── tests/             # Vitest unit & integration tests
│   └── web/                   # Frontend React + Vite application
│       ├── src/
│       │   ├── components/    # Reusable UI component library
│       │   ├── pages/         # Author, Evaluator, Admin portals
│       │   ├── hooks/         # Custom React query & auth hooks
│       │   ├── services/      # Typed API client
│       │   └── types/         # Shared frontend interfaces
│       └── tests/             # Component & integration tests
└── storage/                   # Private manuscript store (git-ignored)
```

---

## 10. Acceptance Criteria Checklist

This checklist described the state of the project before any code existed. It is kept only as
history; `docs/PROJECT_HANDOFF.md` §6–§8 and `docs/COMPLETION_ROADMAP_AND_PROMPTS.md` are the
up-to-date record of what is built, in progress, and remaining.

- [x] **Constitution Enacted:** `AGENTS.md` active with all 17 mandatory business rules and 11-step execution protocol (since extended with §3.4–§3.6 for conferences and multi-journal).
- [x] **Product Requirements Documented:** `docs/PRODUCT_REQUIREMENTS.md` specifying complete roles, permissions, workflow FSM, reviewer rules, versioning, and security requirements (§1.3 above records what has since generalized past this document).
- [x] **Step 1 and beyond:** repository workspaces, the full journal and conference peer-review lifecycle, role portals, evaluator onboarding, multi-journal, step-up, and evaluator continuity are all built and committed locally. Remaining work (Phase E production readiness, payments, and the additive items in `PROJECT_HANDOFF.md` §7.5) is tracked there, not here.

