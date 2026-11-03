# REST API Specifications & Interface Contract
# Professional Journal Submission, Peer Review & Publication Management System

> **Document Version:** 1.1.0  
> **Status:** Refined Architectural Blueprint & API Contract (Phase 2A.1)  
> **Base URL:** `/api/v1`  
> **Standard Envelope:** `{ success: boolean, data: T, meta?: object, error?: object }`  
> **Classification:** Authoritative API Contract

---

## 1. Global API Standards & Error Envelopes

### 1.1. Request Headers
- `Authorization: Bearer <accessToken>` (Required for all protected routes)
- `Content-Type: application/json` (Required for JSON payloads)
- `Content-Type: multipart/form-data` (Required for file uploads)

### 1.2. Success Envelope
```json
{
  "success": true,
  "data": { ... },
  "meta": {
    "page": 1,
    "pageSize": 20,
    "totalCount": 142,
    "totalPages": 8
  }
}
```

### 1.3. Standard Error Envelope
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request payload failed schema validation",
    "details": [
      {
        "field": "title",
        "message": "Title must be at least 10 characters long"
      }
    ]
  },
  "timestamp": "2026-11-02T21:45:00.000Z"
}
```

### 1.4. Standard HTTP Status Codes
- `200 OK`: Request succeeded.
- `201 Created`: Resource successfully created.
- `400 Bad Request`: Validation failure or malformed payload.
- `401 Unauthorized`: Missing or invalid authentication token.
- `403 Forbidden`: Authenticated user lacks permission or violates blinding rules.
- `404 Not Found`: Target resource does not exist.
- `409 Conflict`: Conflict with current state (e.g. email exists, invalid transition).
- `422 Unprocessable Entity`: Business logic invariant violation.
- `500 Internal Server Error`: Unexpected server exception.

---

## 2. Authentication & Session Module (`/api/v1/auth`)

### 2.1. Author Public Registration
- **Method / URL:** `POST /api/v1/auth/register`
- **Role:** Public (No authentication)
- **Request Body (Zod):**
  ```json
  {
    "email": "author@university.edu",
    "password": "SecurePassword123!",
    "firstName": "Ada",
    "lastName": "Lovelace",
    "affiliation": "University of Science",
    "country": "United Kingdom",
    "orcid": "0000-0002-1825-0097"
  }
  ```
- **Validation Rules:**
  - `email`: valid format, unique.
  - `password`: min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 symbol.
  - `firstName`, `lastName`, `affiliation`, `country`: min 2 chars.
  - `orcid`: optional, regex `^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "userId": "uuid",
      "email": "author@university.edu",
      "role": "AUTHOR",
      "message": "Account created. Please verify your email before submitting manuscripts."
    }
  }
  ```
- **Errors:** `409 Conflict` (Email already registered), `400 Bad Request`.

---

### 2.2. User Login
- **Method / URL:** `POST /api/v1/auth/login`
- **Role:** Public
- **Request Body (Zod):**
  ```json
  {
    "email": "user@domain.com",
    "password": "SecurePassword123!"
  }
  ```
- **Response `200 OK`:**
  *Sets `httpOnly` secure cookie: `refreshToken`*
  ```json
  {
    "success": true,
    "data": {
      "accessToken": "eyJhbGciOi...",
      "user": {
        "id": "uuid",
        "email": "user@domain.com",
        "role": "AUTHOR",
        "isEmailVerified": true,
        "name": "Ada Lovelace"
      }
    }
  }
  ```
- **Errors:** `401 Unauthorized` (Invalid credentials), `403 Forbidden` (Account deactivated).

---

### 2.3. Token Refresh
- **Method / URL:** `POST /api/v1/auth/refresh`
- **Role:** Public (Authenticated via `refreshToken` cookie)
- **Response `200 OK`:**
  *Sets new rotated `refreshToken` cookie*
  ```json
  {
    "success": true,
    "data": {
      "accessToken": "eyJhbGciOi..."
    }
  }
  ```
- **Errors:** `401 Unauthorized` (Expired or revoked refresh token).

---

### 2.4. Logout
- **Method / URL:** `POST /api/v1/auth/logout`
- **Role:** Authenticated (Any role)
- **Response `200 OK`:**
  *Clears `refreshToken` cookie and revokes session in DB*
  ```json
  {
    "success": true,
    "data": { "message": "Successfully logged out." }
  }
  ```

---

### 2.5. Evaluator Invitation Registration
- **Method / URL:** `POST /api/v1/auth/register-evaluator`
- **Role:** Public with Valid Invitation Token
- **Request Body (Zod):**
  ```json
  {
    "token": "d748f3e1b7...",
    "password": "StrongPassword123!",
    "firstName": "Alan",
    "lastName": "Turing",
    "affiliation": "Institute of Mathematics",
    "country": "United Kingdom",
    "discipline": "Computer Science",
    "specializations": ["Cryptography", "Machine Learning", "Algorithms"]
  }
  ```
- **Validation Rules:**
  - `token`: non-empty, must match unexpired, unused `InvitationToken` record.
  - Role assigned is strictly `EVALUATOR`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "userId": "uuid",
      "email": "evaluator@domain.com",
      "role": "EVALUATOR"
    }
  }
  ```
- **Errors:** `400 Bad Request` (Token expired or already used).

---

### 2.6. Get Current User Profile
- **Method / URL:** `GET /api/v1/auth/me`
- **Role:** Authenticated (Any role)
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "email": "user@domain.com",
      "role": "AUTHOR",
      "profile": {
        "firstName": "Ada",
        "lastName": "Lovelace",
        "affiliation": "University of Science",
        "orcid": "0000-0002-1825-0097"
      }
    }
  }
  ```

---

### 2.7. Secure Admin Provisioning CLI (Out-of-Band Setup)
- **Command:** `npm run admin:bootstrap`
- **Role:** System Administrator Setup (Local CLI execution only; zero public HTTP endpoints)
- **Environment Variables:**
  - `BOOTSTRAP_ADMIN_EMAIL`: Required, valid email.
  - `BOOTSTRAP_ADMIN_PASSWORD`: Required, minimum 12 characters with uppercase, lowercase, numbers, and special characters.
  - `BOOTSTRAP_ADMIN_NAME`: Required, administrator display name.
- **Behavior:**
  - Verifies whether an administrator account already exists.
  - Hashes the password using Argon2id.
  - Creates the administrative account and appends an initialization entry to `AuditLog`.
  - Database migrations remain purely schema-focused with zero hardcoded credentials.

---

## 3. Author Paper Submissions (`/api/v1/papers`)

### 3.1. Create Submission Draft
- **Method / URL:** `POST /api/v1/papers`
- **Role:** `AUTHOR`
- **Request Body (Zod):**
  ```json
  {
    "title": "Quantum Error Correction via Topological Surface Codes",
    "abstract": "We investigate fault-tolerant quantum memory utilizing planar surface codes...",
    "subjectCategory": "Quantum Computing",
    "keywords": ["Quantum Error Correction", "Surface Codes", "Fault Tolerance"]
  }
  ```
- **Validation Rules:**
  - `title`: 10–500 chars.
  - `abstract`: 100–3000 chars.
  - `subjectCategory`: non-empty string.
  - `keywords`: array of 3–8 strings.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "paperNumber": 1001,
      "paperCode": "JRN-2026-0001",
      "submittingUserId": "uuid",
      "title": "Quantum Error Correction via Topological Surface Codes",
      "status": "DRAFT",
      "currentVersion": 1,
      "createdAt": "2026-11-02T21:45:00.000Z"
    }
  }
  ```

---

### 3.2. List Author's Submissions
- **Method / URL:** `GET /api/v1/papers`
- **Role:** `AUTHOR`
- **Query Params:** `status`, `page`, `pageSize`, `search`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid",
        "paperNumber": 1001,
        "paperCode": "JRN-2026-0001",
        "title": "Quantum Error Correction...",
        "status": "UNDER_REVIEW",
        "currentVersion": 1,
        "updatedAt": "2026-11-02T21:45:00.000Z"
      }
    ],
    "meta": { "page": 1, "pageSize": 10, "totalCount": 1 }
  }
  ```

---

### 3.3. Get Paper Detail (Author View)
- **Method / URL:** `GET /api/v1/papers/:paperId`
- **Role:** `AUTHOR` (Ownership check: `paper.submittingUserId === req.user.id`)
- **Response `200 OK`:**
  *Note: Evaluator identities and confidential comments are strictly omitted.*
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "paperNumber": 1001,
      "paperCode": "JRN-2026-0001",
      "submittingUserId": "uuid",
      "title": "Quantum Error Correction...",
      "abstract": "...",
      "subjectCategory": "Quantum Computing",
      "keywords": ["Quantum Error Correction"],
      "status": "UNDER_REVIEW",
      "currentVersion": 1,
      "authors": [
        {
          "id": "uuid",
          "userId": "uuid-or-null",
          "authorOrder": 1,
          "firstName": "Ada",
          "lastName": "Lovelace",
          "email": "ada@domain.com",
          "affiliation": "University of Science",
          "isCorresponding": true
        }
      ],
      "versions": [
        {
          "versionNumber": 1,
          "createdAt": "2026-11-02T21:45:00.000Z"
        }
      ]
    }
  }
  ```
- **Errors:** `403 Forbidden` (Not paper owner), `404 Not Found`.

---

### 3.4. Finalize Submission
- **Method / URL:** `POST /api/v1/papers/:paperId/submit`
- **Role:** `AUTHOR` (Owner only)
- **Preconditions:** Paper must be in `DRAFT`, have at least 1 manuscript file uploaded, and at least 1 author defined.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "status": "SUBMITTED",
      "submittedAt": "2026-11-02T21:45:00.000Z",
      "message": "Paper successfully submitted for editorial screening."
    }
  }
  ```
- **Errors:** `422 Unprocessable Entity` (Missing manuscript file or co-author).

---

### 3.5. Request Withdrawal
- **Method / URL:** `POST /api/v1/papers/:paperId/withdraw`
- **Role:** `AUTHOR` (Owner only)
- **Request Body:**
  ```json
  {
    "reason": "Found critical experimental inconsistency requiring extensive lab re-runs."
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "status": "WITHDRAWAL_REQUESTED",
      "message": "Withdrawal request submitted to editor."
    }
  }
  ```

---

## 4. Co-Author Management (`/api/v1/papers/:paperId/authors`)

### 4.1. Add Co-Author
- **Method / URL:** `POST /api/v1/papers/:paperId/authors`
- **Role:** `AUTHOR` (Owner only, paper in `DRAFT` or `REVISION_REQUIRED`)
- **Request Body (Zod):**
  ```json
  {
    "firstName": "Charles",
    "lastName": "Babbage",
    "email": "charles@domain.com",
    "affiliation": "University of Cambridge",
    "country": "United Kingdom",
    "orcid": "0000-0001-9876-5432",
    "isCorresponding": false
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "authorOrder": 2,
      "firstName": "Charles",
      "lastName": "Babbage"
    }
  }
  ```

---

### 4.2. Reorder Authors
- **Method / URL:** `PUT /api/v1/papers/:paperId/authors/reorder`
- **Role:** `AUTHOR` (Owner only)
- **Request Body:**
  ```json
  {
    "authorIdsInOrder": ["author-uuid-1", "author-uuid-2"]
  }
  ```
- **Response `200 OK`:**
  ```json
  { "success": true, "data": { "message": "Authors reordered successfully." } }
  ```

---

## 5. Manuscript Files & Secure Streaming (`/api/v1/papers/:paperId/versions`)

### 5.1. Upload Manuscript File
- **Method / URL:** `POST /api/v1/papers/:paperId/versions/upload`
- **Role:** `AUTHOR` (Owner only)
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `manuscript`: File (PDF or DOCX, max 25MB)
  - `blindedManuscript`: File (Anonymized PDF or DOCX, max 25MB)
- **Validation:**
  - File MIME whitelisted (`application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`).
  - Magic-number binary check matches extension.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "versionId": "uuid",
      "versionNumber": 1,
      "fileSizeBytes": 4518290,
      "uploadedAt": "2026-11-02T21:45:00.000Z"
    }
  }
  ```

---

### 5.2. Download Manuscript (Authorized Streaming)
- **Method / URL:** `GET /api/v1/papers/:paperId/versions/:versionId/download`
- **Role:** Authenticated
  - **`AUTHOR`:** Allowed only if owner of `paperId`. Receives full manuscript.
  - **`ADMIN`:** Allowed for any paper. Receives full manuscript.
  - **`EVALUATOR`:** Allowed only if active assigned reviewer for paper. **Always receives blinded manuscript.**
- **Response `200 OK`:** Binary file stream (`Content-Type: application/pdf`, `Content-Disposition: attachment; filename="manuscript-blinded-v1.pdf"`).
- **Errors:** `403 Forbidden` (Unauthorized user or unassigned reviewer), `404 Not Found`.

---

## 6. Administrative Screening & Review Orchestration (`/api/v1/admin`)

### 6.1. List All Submissions
- **Method / URL:** `GET /api/v1/admin/papers`
- **Role:** `ADMIN`
- **Query Params:** `status`, `subjectCategory`, `search`, `page`, `pageSize`, `sort`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid",
        "paperNumber": 1001,
        "paperCode": "JRN-2026-0001",
        "title": "Quantum Error Correction...",
        "submittingUser": { "id": "uuid", "name": "Ada Lovelace", "email": "ada@domain.com" },
        "status": "ADMIN_SCREENING",
        "submittedAt": "2026-11-02T21:45:00.000Z",
        "evaluatorCount": 0
      }
    ],
    "meta": { "totalCount": 42, "page": 1, "pageSize": 20 }
  }
  ```

---

### 6.2. Perform Desk Screening
- **Method / URL:** `POST /api/v1/admin/papers/:paperId/desk-screening`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "action": "PROCEED_TO_REVIEW", // or "DESK_REJECT"
    "decisionNotes": "Meets initial scope and formatting guidelines."
  }
  ```
- **State Transition:**
  - `PROCEED_TO_REVIEW`: `ADMIN_SCREENING` $\to$ `AWAITING_REVIEWER_ASSIGNMENT`
  - `DESK_REJECT`: `ADMIN_SCREENING` $\to$ `DESK_REJECTED`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": { "status": "AWAITING_REVIEWER_ASSIGNMENT" }
  }
  ```

---

### 6.3. Search Evaluators for Assignment
- **Method / URL:** `GET /api/v1/admin/evaluators`
- **Role:** `ADMIN`
- **Query Params:** `discipline`, `keyword`, `availableOnly`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "userId": "uuid",
        "name": "Dr. Alan Turing",
        "email": "turing@domain.com",
        "discipline": "Computer Science",
        "specializations": ["Cryptography", "Algorithms"],
        "activeReviewCount": 1,
        "maxActiveReviews": 3,
        "isAvailable": true
      }
    ]
  }
  ```

---

### 6.4. Assign Evaluators to Paper (Initial Slot Allocation)
- **Method / URL:** `POST /api/v1/admin/papers/:paperId/assignments`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "evaluatorIds": ["uuid-evaluator-1", "uuid-evaluator-2"],
    "reviewDeadlineDays": 21
  }
  ```
- **Validation Rules:**
  - `evaluatorIds`: Array of UUIDs with `length === 2` (Standard MVP workflow assigns exactly two distinct evaluators to Slot 1 and Slot 2).
  - Evaluators must not be identical (`evaluatorIds[0] !== evaluatorIds[1]`).
  - Conflict of interest check (evaluators must not be co-authors, share institutional domain, or have declared conflicts).
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "reviewRoundNumber": 1,
      "assignments": [
        { "assignmentId": "uuid-a", "slotNumber": 1, "evaluatorId": "uuid-1", "status": "INVITED" },
        { "assignmentId": "uuid-b", "slotNumber": 2, "evaluatorId": "uuid-2", "status": "INVITED" }
      ],
      "message": "Review invitations dispatched to Slot 1 and Slot 2."
    }
  }
  ```

---

### 6.5. Reassign Vacated Evaluator Slot
- **Method / URL:** `POST /api/v1/admin/papers/:paperId/assignments/slots/:slotNumber/replace`
- **Role:** `ADMIN`
- **Precondition:** Target `slotNumber` (1 or 2) must have no active assignment (e.g. prior assignment status is `DECLINED` or `CANCELLED`).
- **Request Body (Zod):**
  ```json
  {
    "evaluatorId": "uuid-evaluator-3",
    "reviewDeadlineDays": 21
  }
  ```
- **Validation Rules:**
  - `slotNumber`: Integer strictly `1` or `2`.
  - `evaluatorId`: UUID not currently assigned to this review round.
  - Prior assignment for this slot is preserved in history (`DECLINED` or `CANCELLED`).
  - Partial unique index ensures only one active assignment exists for this slot.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "assignmentId": "uuid-c",
      "slotNumber": 2,
      "evaluatorId": "uuid-evaluator-3",
      "status": "INVITED",
      "message": "Replacement evaluator successfully assigned to Slot 2; declined record preserved."
    }
  }
  ```

---

## 7. Evaluator Review Portal (`/api/v1/evaluator`)

### 7.1. View Assignment Invitation Details
- **Method / URL:** `GET /api/v1/evaluator/invitations/:token`
- **Role:** Public with Valid Invitation Token
- **Response `200 OK`:**
  *Strictly blinded: Author names and affiliations are never present.*
  ```json
  {
    "success": true,
    "data": {
      "assignmentId": "uuid",
      "paperTitle": "Quantum Error Correction via Topological Surface Codes",
      "abstract": "We investigate fault-tolerant quantum memory...",
      "subjectCategory": "Quantum Computing",
      "keywords": ["Quantum Error Correction"],
      "reviewDeadline": "2026-11-23T21:45:00.000Z"
    }
  }
  ```

---

### 7.2. Respond to Assignment Invitation
- **Method / URL:** `POST /api/v1/evaluator/invitations/:token/respond`
- **Role:** Public with Valid Invitation Token (or logged in Evaluator)
- **Request Body (Zod):**
  ```json
  {
    "action": "ACCEPT", // or "DECLINE"
    "declineReason": "Scheduling conflict with upcoming conference." // Required if DECLINE
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": { "assignmentStatus": "ACCEPTED" }
  }
  ```

---

### 7.3. Declare Conflict of Interest
- **Method / URL:** `POST /api/v1/evaluator/assignments/:assignmentId/conflict`
- **Role:** `EVALUATOR` (Assigned evaluator only)
- **Request Body (Zod):**
  ```json
  {
    "reason": "Previous co-authorship or active collaborative research grant with paper author."
  }
  ```
- **Validation Rules:**
  - `reason`: min 10 characters.
- **Behavior:**
  - Creates record in `ConflictOfInterest` table.
  - Automatically transitions `ReviewAssignment.status` to `DECLINED`.
  - Notifies Managing Editor to select replacement reviewer.
  - Appends entry to `AuditLog`.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "assignmentStatus": "DECLINED",
      "message": "Conflict of interest declared. Assignment successfully declined and editor notified."
    }
  }
  ```

---

### 7.4. List Assigned Reviews
- **Method / URL:** `GET /api/v1/evaluator/assignments`
- **Role:** `EVALUATOR`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "assignmentId": "uuid",
        "paperId": "uuid",
        "paperTitle": "Quantum Error Correction...",
        "assignmentStatus": "IN_PROGRESS",
        "deadlineAt": "2026-11-23T21:45:00.000Z",
        "isSubmitted": false
      }
    ]
  }
  ```

---

### 7.5. Submit Evaluation Report
- **Method / URL:** `POST /api/v1/evaluator/assignments/:assignmentId/review`
- **Role:** `EVALUATOR` (Assigned evaluator only)
- **Request Body (Zod):**
  ```json
  {
    "recommendation": "MINOR_REVISION",
    "scores": [
      { "criterion": "RESEARCH_ORIGINALITY", "score": 4, "remarks": "Novel approach to surface codes" },
      { "criterion": "TECHNICAL_QUALITY", "score": 5, "remarks": "Sound mathematical proofs" },
      { "criterion": "METHODOLOGY", "score": 4, "remarks": "Rigorous simulation setup" },
      { "criterion": "RESULTS_ANALYSIS", "score": 4, "remarks": "Clear error threshold calculations" },
      { "criterion": "WRITING_PRESENTATION", "score": 3, "remarks": "Section 4 needs clearer exposition" },
      { "criterion": "REFERENCES_CITATIONS", "score": 5, "remarks": "Comprehensive prior work coverage" }
    ],
    "commentsForAuthor": "### Overall Assessment\nThis manuscript makes a notable contribution...",
    "confidentialComments": "The author may have a slight citation bias towards the Oxford group."
  }
  ```
- **Validation Rules:**
  - Exactly 6 criteria scored between 1 and 5.
  - `commentsForAuthor`: min 50 characters.
  - `recommendation` must be strictly one of: `ACCEPT`, `MINOR_REVISION`, `MAJOR_REVISION`, `REJECT`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "reviewId": "uuid",
      "submittedAt": "2026-11-02T21:45:00.000Z",
      "message": "Review submitted successfully and locked."
    }
  }
  ```
- **Errors:** `409 Conflict` (Review already submitted and locked).

---

## 8. Editorial Decisions & Overrides (`/api/v1/admin/papers/:paperId/decisions`)

### 8.1. Get Synthesized Reviews for Decision
- **Method / URL:** `GET /api/v1/admin/papers/:paperId/reviews`
- **Role:** `ADMIN`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "roundNumber": 1,
      "paperVersionNumber": 1,
      "reviews": [
        {
          "evaluatorName": "Dr. Alan Turing",
          "recommendation": "MINOR_REVISION",
          "scores": {
            "RESEARCH_ORIGINALITY": 4,
            "TECHNICAL_QUALITY": 5,
            "METHODOLOGY": 4,
            "RESULTS_ANALYSIS": 4,
            "WRITING_PRESENTATION": 3,
            "REFERENCES_CITATIONS": 5
          },
          "commentsForAuthor": "...",
          "confidentialComments": "..."
        },
        {
          "evaluatorName": "Prof. Claude Shannon",
          "recommendation": "ACCEPT",
          "scores": {
            "RESEARCH_ORIGINALITY": 5,
            "TECHNICAL_QUALITY": 5,
            "METHODOLOGY": 5,
            "RESULTS_ANALYSIS": 5,
            "WRITING_PRESENTATION": 4,
            "REFERENCES_CITATIONS": 5
          },
          "commentsForAuthor": "...",
          "confidentialComments": "..."
        }
      ]
    }
  }
  ```

---

### 8.2. Render Formal Editorial Decision
- **Method / URL:** `POST /api/v1/admin/papers/:paperId/decisions`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "decisionType": "MINOR_REVISION",
    "decisionLetter": "Dear Dr. Lovelace, Based on the peer reviews, we invite you to submit a minor revision...",
    "revisionDeadlineDays": 14
  }
  ```
- **State Transition:**
  - `MINOR_REVISION` or `MAJOR_REVISION` $\to$ `REVISION_REQUIRED`
  - `ACCEPT` $\to$ `ACCEPTED`
  - `REJECT` $\to$ `REJECTED`
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "decisionId": "uuid",
      "paperStatus": "REVISION_REQUIRED",
      "decisionType": "MINOR_REVISION",
      "isCurrent": true,
      "renderedAt": "2026-11-02T21:45:00.000Z"
    }
  }
  ```

---

### 8.3. Administrative Decision Override
- **Method / URL:** `POST /api/v1/admin/papers/:paperId/decisions/override`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "newDecisionType": "ACCEPT",
    "overrideReason": "Post-review verification confirmed theoretical consistency; editorial board unanimous agreement to accept directly.",
    "decisionLetter": "Dear Author, Following editorial board reassessment, your paper has been formally accepted."
  }
  ```
- **Validation Rules:**
  - `overrideReason`: mandatory, min 25 characters.
  - Prior decision is preserved in `previousDecisionId`.
  - Transaction atomically sets `isCurrent = false` on the previous decision, inserts the new decision with `isCurrent = true`, updates `Paper.status`, and logs to `AuditLog`.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "decisionId": "uuid",
      "paperStatus": "ACCEPTED",
      "isCurrent": true,
      "isOverride": true,
      "previousDecisionId": "uuid-previous",
      "message": "Decision successfully overridden and recorded in audit trail."
    }
  }
  ```

---

## 9. Author Revision Management (`/api/v1/papers/:paperId/revisions`)

### 9.1. Submit Manuscript Revision
- **Method / URL:** `POST /api/v1/papers/:paperId/revisions`
- **Role:** `AUTHOR` (Owner only, paper status `REVISION_REQUIRED`)
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `changeSummary`: string (min 50 chars)
  - `manuscript`: File (Revised PDF, max 25MB)
  - `blindedManuscript`: File (Revised blinded PDF, max 25MB)
  - `rebuttalLetter`: File (Point-by-point response letter, PDF, max 10MB)
- **State Transition:** Status updates to `REVISION_SUBMITTED`. Version increments to $v_{n+1}$.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": {
      "versionNumber": 2,
      "paperStatus": "REVISION_SUBMITTED",
      "submittedAt": "2026-11-02T21:45:00.000Z"
    }
  }
  ```

---

## 10. Publication & Production Management (`/api/v1/admin/publications`)

### 10.1. Move to Production & Assign Publication Metadata
- **Method / URL:** `POST /api/v1/admin/publications`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "paperId": "uuid",
    "doi": "10.1000/journal.2026.1001", // Optional string (may be omitted or null)
    "volume": 12,
    "issue": 4,
    "articleNumber": "A42",
    "startPage": 101,
    "endPage": 124
  }
  ```
- **Precondition:** `paper.status` must be `ACCEPTED`.
- **Validation Rules:**
  - `doi`: optional string matching DOI pattern; null permitted for pre-DOI workflows.
  - External metric fields such as `citationCount` are strictly excluded from the MVP contract.
- **State Transition:** `ACCEPTED` $\to$ `IN_PRODUCTION`.
- **Response `201 Created`:**
  ```json
  {
    "success": true,
    "data": { 
      "publicationId": "uuid", 
      "paperStatus": "IN_PRODUCTION",
      "doi": "10.1000/journal.2026.1001"
    }
  }
  ```

---

### 10.2. Release Publication to Public Archive
- **Method / URL:** `POST /api/v1/admin/publications/:publicationId/publish`
- **Role:** `ADMIN`
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `cameraReadyPdf`: Final publication document (PDF)
- **State Transition:** `IN_PRODUCTION` $\to$ `PUBLISHED`.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "paperStatus": "PUBLISHED",
      "publishedAt": "2026-11-02T21:45:00.000Z",
      "doi": "10.1000/journal.2026.1001"
    }
  }
  ```

---

### 10.3. Unpublish / Retract Publication
- **Method / URL:** `POST /api/v1/admin/publications/:publicationId/unpublish`
- **Role:** `ADMIN`
- **Request Body (Zod):**
  ```json
  {
    "unpublishReason": "Post-publication investigation uncovered ethical data fabrication requiring formal retraction."
  }
  ```
- **Validation Rules:**
  - `unpublishReason`: Required string, minimum 25 characters.
- **Behavior:**
  - Marks `Publication.isUnpublished = TRUE`.
  - Records retraction timestamp and justification.
  - Appends detailed entry to `AuditLog`.
  - Retracted status is publicly noted on the archive page without altering historical citation records.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": {
      "publicationId": "uuid",
      "isUnpublished": true,
      "unpublishedAt": "2026-11-02T21:45:00.000Z",
      "message": "Article successfully unpublished and marked as retracted."
    }
  }
  ```

---

## 11. Public Journal Archive (`/api/v1/public`)

### 11.1. Query Published Archive Papers
- **Method / URL:** `GET /api/v1/public/archive/papers`
- **Role:** Public (No authentication required)
- **Query Params:** `query`, `volume`, `issue`, `author`, `category`, `page`, `pageSize`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid",
        "title": "Quantum Error Correction via Topological Surface Codes",
        "abstract": "We investigate fault-tolerant quantum memory...",
        "authors": [
          { "name": "Ada Lovelace", "affiliation": "University of Science" },
          { "name": "Charles Babbage", "affiliation": "University of Cambridge" }
        ],
        "doi": "10.1000/journal.2026.1001",
        "volume": 12,
        "issue": 4,
        "publishedAt": "2026-11-02T21:45:00.000Z"
      }
    ],
    "meta": { "totalCount": 230, "page": 1, "pageSize": 20 }
  }
  ```

---

### 11.2. Download Open-Access Published Article PDF
- **Method / URL:** `GET /api/v1/public/archive/papers/:doi/download`
- **Role:** Public (Open Access)
- **Response `200 OK`:** Direct binary stream of the final camera-ready PDF.

---

## 12. Audit History & System Telemetry (`/api/v1/admin/audit-logs`)

### 12.1. Query Immutable Audit Trail
- **Method / URL:** `GET /api/v1/admin/audit-logs`
- **Role:** `ADMIN`
- **Query Params:** `entityType`, `entityId`, `userId`, `action`, `startDate`, `endDate`, `page`, `pageSize`
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid",
        "timestamp": "2026-11-02T21:45:00.000Z",
        "user": { "id": "uuid", "email": "admin@journal.org", "role": "ADMIN" },
        "action": "DECISION_OVERRIDDEN",
        "entityType": "EditorialDecision",
        "entityId": "uuid",
        "details": {
          "previousDecision": "REJECT",
          "newDecision": "ACCEPT",
          "reason": "Post-review verification confirmed theoretical consistency..."
        },
        "ipAddress": "192.168.1.1"
      }
    ],
    "meta": { "totalCount": 540, "page": 1, "pageSize": 50 }
  }
  ```

