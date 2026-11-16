# Phase 4 Tier 2B — File Changelog
# Manuscript Submission Engine

> **Document Version:** 1.0.0  
> **Milestone:** Phase 4 — Manuscript Submission Engine  
> **Stage:** Tier 2B — Full Implementation  
> **Date:** November 13, 2026

---

## 1. Created Files

| File Path | Related Step | Purpose |
|---|---|---|
| `packages/shared-types/src/papers.ts` | Step 1 | TypeScript interfaces and DTOs for Paper, PaperAuthor, PaperVersion, validation checklists, and dashboard metrics. |
| `apps/api/src/modules/papers/paper-code.service.ts` | Step 2 | Concurrency-safe paper code generation (`JRN-YYYY-NNNN`) with PostgreSQL transaction advisory locks (`pg_advisory_xact_lock`). |
| `apps/api/src/modules/papers/validations/paper.validation.ts` | Step 3 | Zod request validation schemas for paper creation, metadata updates, author roster, and list queries. |
| `apps/api/src/modules/papers/file-storage.service.ts` | Step 4 | Private filesystem storage operations, magic byte verification (PDF/DOCX), SHA-256 checksums, and path traversal guards. |
| `apps/api/src/middlewares/file-upload.middleware.ts` | Step 4 | Formidable multipart upload middleware enforcing 25 MB file limit. |
| `apps/api/src/types/formidable.d.ts` | Step 4 | Local type definitions for formidable multipart parser. |
| `apps/api/src/modules/papers/papers.repository.ts` | Step 3 | Prisma data access methods for Paper entity, status filters, and dashboard metric counts. |
| `apps/api/src/modules/papers/paper-authors.repository.ts` | Step 5 | Prisma data access methods for PaperAuthor entity, author ordering, and corresponding author toggling. |
| `apps/api/src/modules/papers/paper-versions.repository.ts` | Step 6 | Prisma data access methods for PaperVersion entity, checksums, and locked version snapshots. |
| `apps/api/src/modules/papers/paper-authors.service.ts` | Step 5 | Business logic for author roster management, ordering conflicts, duplicate email rejection, and single corresponding author invariant. |
| `apps/api/src/modules/papers/paper-versions.service.ts` | Step 4 & 6 | Business logic for manuscript document upload, version locking, and role-based download streaming. |
| `apps/api/src/modules/papers/papers.service.ts` | Step 3 & 7 | Business logic for draft CRUD, pre-submission validation, atomic `DRAFT → SUBMITTED` submission transactions, and audit logging. |
| `apps/api/src/modules/papers/papers.controller.ts` | Step 3 | HTTP controller parsing requests, delegating to services, and formatting standardized JSON envelopes. |
| `apps/api/src/modules/papers/papers.routes.ts` | Step 3 | Express router registering paper draft, author roster, file upload, download, and submission endpoints. |
| `apps/api/src/modules/author/author.repository.ts` | Step 3 | Prisma queries for User-to-AuthorProfile retrieval and upserts. |
| `apps/api/src/modules/author/author.service.ts` | Step 3 | Business logic and DTO transformations for author academic profiles. |
| `apps/api/src/modules/author/author.controller.ts` | Step 3 | HTTP controller for author profile retrieval and updates. |
| `apps/api/src/modules/author/author.routes.ts` | Step 3 | Express router mounting `/api/v1/author/profile`. |
| `apps/web/src/services/papers.api.ts` | Step 8 | Typed frontend API client wrapping all author and paper endpoints. |
| `apps/web/src/hooks/usePapers.ts` | Step 8 | TanStack Query custom hooks and mutation handlers for papers, authors, versions, and metrics. |
| `apps/web/src/components/papers/PaperStatusBadge.tsx` | Step 8 | UI component rendering colored badges for all manuscript lifecycle statuses. |
| `apps/web/src/components/papers/PaperCard.tsx` | Step 8 | UI card component for displaying submissions in dashboard and list views. |
| `apps/web/src/components/papers/SubmissionWizard.tsx` | Step 8 | 4-step interactive submission wizard (Metadata, Authors, Files, Review & Submit). |
| `apps/web/src/pages/papers/NewPaperPage.tsx` | Step 8 | Frontend route component hosting the SubmissionWizard for new manuscripts. |
| `apps/web/src/pages/papers/PaperListPage.tsx` | Step 8 | Frontend route component for paginated, status-filtered submission tracking. |
| `apps/web/src/pages/papers/PaperDetailPage.tsx` | Step 8 | Frontend route component displaying full manuscript details, author roster, version history, and file downloads. |
| `apps/web/src/pages/author/AuthorProfilePage.tsx` | Step 8 | Frontend route component for updating author credentials, affiliation, and ORCID. |

---

## 2. Modified Files

| File Path | Related Step | Description of Modifications |
|---|---|---|
| `packages/shared-types/src/index.ts` | Step 1 | Re-exported all types from `./papers.js`. |
| `apps/api/package.json` | Step 4 | Added `formidable: ^3.5.4` as direct dependency for multipart manuscript upload handling. |
| `apps/api/src/constants/http.constants.ts` | Step 3 | Added `HttpStatus.SERVICE_UNAVAILABLE` (503) and Phase 4 domain `ErrorCode` constants (`PAPER_NOT_FOUND`, `PAPER_ACCESS_DENIED`, `PAPER_STATUS_CONFLICT`, etc.). |
| `apps/api/src/routes/index.ts` | Step 3 | Mounted `/api/v1/author` and `/api/v1/papers` routers into the primary Express API router. |
| `apps/web/src/services/api-client.ts` | Step 8 | Added `apiClient` helper object (`get`, `post`, `patch`, `delete`, `upload`) and adjusted headers to avoid setting `Content-Type: application/json` on `FormData` uploads. |
| `apps/web/src/pages/portals/AuthorDashboardPage.tsx` | Step 8 | Replaced hardcoded static zeroes with live TanStack Query metrics, wired "Submit New Manuscript" navigation, and rendered recent submission cards. |
| `apps/web/src/components/layout/Navbar.tsx` | Step 8 | Added direct "Submissions" link in top navigation for authenticated `AUTHOR` users. |
| `apps/web/src/App.tsx` | Step 8 | Registered new author routes: `/author/profile`, `/author/papers`, `/author/papers/new`, `/author/papers/:paperId`. |

