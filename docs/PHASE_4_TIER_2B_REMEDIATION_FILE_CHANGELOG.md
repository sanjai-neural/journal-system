# PHASE 4 — TIER 2B REMEDIATION FILE CHANGELOG
## Audit Remediation File Modifications & Changelog

**Project:** Journal Submission, Peer Review & Publication Management System  
**Milestone:** Phase 4 — Manuscript Submission Engine  
**Stage:** Tier 2B Remediation  
**Date:** November 14, 2026

---

## 1. Summary of Changes

The following files were modified to resolve the 9 identified audit defects (`DEF-P4-013` through `DEF-P4-021`):

| File Path | Component | Scope of Changes | Resolved Defects |
| :--- | :--- | :--- | :--- |
| `apps/api/src/modules/papers/file-storage.service.ts` | Backend Storage Service | Added `validateDocxStructure`, in-memory ZIP central directory validation for `[Content_Types].xml` and `word/document.xml`, zip-bomb entry limit, dual-manuscript saving (`saveManuscript` with `blindedBuffer`), and distinct SHA-256 validation. | DEF-P4-015, DEF-P4-017 |
| `apps/api/src/middlewares/file-upload.middleware.ts` | Backend Middleware | Multi-part parsing supporting both `manuscript` and `blindedManuscript` files, contract error codes (`FILE_TOO_LARGE`, `NO_MANUSCRIPT_UPLOADED`). | DEF-P4-015, DEF-P4-020 |
| `apps/api/src/modules/papers/paper-versions.service.ts` | Backend Version Service | Initial `isLocked: false` for drafts, draft re-upload in-place without bumping `versionNumber`, post-commit physical file cleanup, row-level lock on upload, double-blind download isolation (`EVALUATOR` fails closed without assignment and receives exclusively `blindedFileKey`). | DEF-P4-013, DEF-P4-015, DEF-P4-016, DEF-P4-020, DEF-P4-021 |
| `apps/api/src/modules/papers/papers.controller.ts` | Backend Controller | Updated `uploadManuscript` to forward `req.blindedFileBuffer` and `req.blindedFileName` to version service, aligned missing file error to `ErrorCode.NO_MANUSCRIPT_UPLOADED`. | DEF-P4-015, DEF-P4-020 |
| `apps/api/src/modules/papers/papers.repository.ts` | Backend Repository | Implemented PostgreSQL row-level locking via `await tx.$executeRaw\`SELECT 1 FROM "Paper" WHERE id = ${id} FOR UPDATE\`` before fetching with Prisma in `findByIdForUpdate`. | DEF-P4-016 |
| `apps/api/src/modules/papers/paper-authors.repository.ts` | Backend Repository | Added optional transaction client (`tx?: PrismaTransactionClient`) parameter across all repository queries to support execution within transactional locks. | DEF-P4-016, DEF-P4-019 |
| `apps/api/src/modules/papers/paper-authors.service.ts` | Backend Service | Wrapped all author operations (`addAuthor`, `updateAuthor`, `removeAuthor`, `setCorrespondingAuthor`) in `prisma.$transaction`, acquired parent paper row lock, normalized emails, aligned contract error codes (`DUPLICATE_AUTHOR_EMAIL`, `AUTHOR_ORDER_CONFLICT`, `CORRESPONDING_AUTHOR_CONFLICT`, `AUTHOR_NOT_FOUND`, `PAPER_NOT_FOUND`, `PAPER_ACCESS_DENIED`, `PAPER_STATUS_CONFLICT`). | DEF-P4-016, DEF-P4-019, DEF-P4-020 |
| `apps/api/src/modules/papers/papers.service.ts` | Backend Service | Fixed `submitPaper` to lock only unlocked versions (`where: { paperId, isLocked: false }`) avoiding trigger conflict, full 9-point submission validation inside transaction under row lock, safe draft deletion with unlocked version cleanup before parent paper deletion, contract error codes alignment. | DEF-P4-013, DEF-P4-014, DEF-P4-016, DEF-P4-018, DEF-P4-020 |
| `apps/web/src/services/papers.api.ts` | Frontend API Service | Updated `uploadManuscript` client function to support appending `blindedManuscript` multipart file payload. | DEF-P4-015 |
| `apps/web/src/hooks/usePapers.ts` | Frontend React Hook | Updated `uploadManuscript` mutation hook to accept `blindedFile?: File`. | DEF-P4-015 |
| `apps/web/src/components/papers/SubmissionWizard.tsx` | Frontend Component | Added dual file upload zones in Step 3 for Original and Blinded manuscripts, added double-blind instructions and confirmation checkbox, updated Step 4 validation checklist. | DEF-P4-015, DEF-P4-018 |

---

## 2. Documentation Artifacts Created

1. `docs/PHASE_4_TIER_2B_REMEDIATION_REPORT.md` — Complete engineering remediation report with defect analysis, resolutions, and verification evidence.
2. `docs/PHASE_4_TIER_2B_REMEDIATION_FILE_CHANGELOG.md` — File-level modification manifest and audit traceability mapping.
3. `docs/PHASE_4_TIER_2B_REMAINING_ISSUES.md` — Status of deferred features, technical debt, and Phase 5 handoff items.

