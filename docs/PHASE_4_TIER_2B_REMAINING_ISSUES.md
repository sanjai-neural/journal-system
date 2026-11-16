# PHASE 4 — TIER 2B REMAINING ISSUES & DEFERRED ITEMS
## Status of Deferred Scope & Phase 5 Integration Handoff

**Project:** Journal Submission, Peer Review & Publication Management System  
**Milestone:** Phase 4 — Manuscript Submission Engine  
**Stage:** Tier 2B Remediation  
**Date:** November 14, 2026

---

## 1. Remediation Status of Phase 4 Defects

All nine defects identified during the independent implementation audit (`DEF-P4-013` through `DEF-P4-021`) have been remediated in full. There are zero open blocker defects within the Phase 4 Tier 2B codebase.

| Defect ID | Description | Remediation Status |
| :--- | :--- | :--- |
| **DEF-P4-013** | PaperVersion PostgreSQL trigger immutability conflict | RESOLVED |
| **DEF-P4-014** | Draft deletion blocked by foreign-key restrict & trigger | RESOLVED |
| **DEF-P4-015** | Double-blind manuscript artifact leak and byte cloning | RESOLVED |
| **DEF-P4-016** | Row-level locking missing in `findByIdForUpdate` | RESOLVED |
| **DEF-P4-017** | Arbitrary ZIP files accepted as DOCX | RESOLVED |
| **DEF-P4-018** | Incomplete pre-submission validation inside transaction | RESOLVED |
| **DEF-P4-019** | Coauthor roster race conditions & missing serialization | RESOLVED |
| **DEF-P4-020** | API contract error code misalignment | RESOLVED |
| **DEF-P4-021** | Draft manuscript re-upload creating phantom version increments | RESOLVED |

---

## 2. Deferred Scope & Out-of-Scope Phase 5 Handoff Items

The following features were intentionally excluded from Phase 4 scope in strict accordance with `AGENTS.md` and the project milestone specifications:

### 2.1. Editorial Screening & Triage Workflows (Phase 5)
- **Status:** Deferred to Phase 5.
- **Description:** Admin editorial triage UI for moving papers from `SUBMITTED` to `ADMIN_SCREENING`, `DESK_REJECTED`, or `AWAITING_REVIEWER_ASSIGNMENT`.
- **Backend Architecture Note:** The `PaperStatus` enum and state transitions are already defined in the Prisma schema; editorial transitions will be wired to administrative endpoints in Phase 5.

### 2.2. Evaluator Invitation & Assignment Slot Architecture (Phase 5)
- **Status:** Deferred to Phase 5.
- **Description:** Assigning evaluators to Slot 1 and Slot 2, managing invitation expiry tokens, and processing reviewer acceptance or decline.
- **Backend Architecture Note:** `PaperVersionsService.downloadManuscript` currently checks `ReviewAssignment` and fails closed (`DOWNLOAD_ACCESS_DENIED`) for evaluators until assignments are active, preventing any premature evaluator manuscript leaks.

### 2.3. Peer Review Evaluation Rubrics & Scoring (Phase 6)
- **Status:** Deferred to Phase 6.
- **Description:** Scoring the 6 standardized review criteria (1–5 scale), submitting independent evaluation reports, and separating author-visible feedback from confidential editorial comments.

### 2.4. Revision Round Orchestration (Phase 7)
- **Status:** Deferred to Phase 7.
- **Description:** Allowing authors to upload subsequent manuscript versions (`v2`, `v3`) along with point-by-point rebuttal letters in response to `REVISION_REQUIRED` decisions.

---

## 3. Environmental & Sandbox Notes

1. **Database Test Execution:**
   - In sandboxed environments (`BypassSandbox: false`), raw TCP socket access to `localhost:5432` is restricted by default, resulting in `connect EPERM` errors.
   - When running integration tests (`npm run test --workspace=@journal/api`), execution requires sandbox network bypass or external container access. With bypass enabled, all 111 backend integration tests pass cleanly.
2. **Formidable File Uploads:**
   - Manuscript uploads require disk permissions to write temporary files before checksumming and streaming to private storage (`STORAGE_ROOT`). Temporary files are guaranteed to be cleaned up on both success and error paths.

