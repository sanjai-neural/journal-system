# Journal Publishing Management System

> **Enterprise-Grade Scholarly Peer Review & Publication Platform**  
> Built with strict adherence to academic confidentiality, double-blind peer review isolation, immutable manuscript versioning, and rigorous editorial governance.

---

## 1. Project Overview

The **Journal Publishing Management System** provides an automated, auditable, and secure software system for managing academic research paper submissions, multi-criteria double-blind peer review, multi-round author revisions, editorial decision rendering, and open-access public archiving.

### Core Architectural Principles
- **Double-Blind Confidentiality:** Author and evaluator identities and remarks are strictly separated on the backend.
- **Two Evaluator Quorum:** Exactly two distinct, non-conflicted evaluators are assigned per review round by default.
- **Immutable Version History:** Revisions generate discrete version records ($v1, v2, \dots$) without in-place file or row overwrites.
- **Private Manuscript Storage:** Manuscripts are never stored in the database or exposed in public static web roots.
- **Auditable Editorial Decisions:** Administrative overrides preserve decision history and require mandatory textual reasons.

---

## 2. Technology Stack

| Tier | Technology | Description |
| :--- | :--- | :--- |
| **Monorepo** | `npm workspaces` | Native multi-package workspace management |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS | Modular academic SaaS design system with TanStack Query |
| **Backend** | Node.js (LTS), Express.js, TypeScript | Layered modular monolith with Zod request & environment validation |
| **Database & ORM** | PostgreSQL 15+, Prisma ORM | Relational schema with transactional integrity (Phase 2) |
| **Testing** | Vitest, Supertest, React Testing Library | Unit and integration test harnesses |
| **Version Control** | Git | Atomic commits and branch discipline |

---

## 3. Monorepo Folder Structure

```
journal-system/
├── package.json                 # Monorepo root configuration & scripts
├── tsconfig.base.json           # Shared strict TypeScript configuration
├── .gitignore                   # Multi-tier exclusion rules
├── .eslintrc.cjs                # Root ESLint configuration
├── .prettierrc                  # Unified formatting rules
├── .env.example                 # Global environment template
├── README.md                    # Project documentation
├── AGENTS.md                    # Permanent AI coding constitution
├── docs/                        # Complete system specifications
│   ├── PRODUCT_REQUIREMENTS.md  # Business requirements & lifecycle states
│   ├── ARCHITECTURE.md          # Modular monolith architectural design
│   ├── DATABASE_DESIGN.md       # PostgreSQL schema & entity relationships
│   ├── API_CONTRACT.md          # REST API contracts under /api/v1
│   └── IMPLEMENTATION_PLAN.md   # 11-phase development roadmap
├── packages/
│   └── shared-types/            # Shared TypeScript contracts & enums (@journal/shared-types)
├── apps/
│   ├── api/                     # Backend Express REST API (@journal/api)
│   │   ├── prisma/              # Prisma datasource & future migrations
│   │   ├── src/                 # Modular API source
│   │   └── tests/               # Backend integration tests
│   └── web/                     # Frontend React + Vite app (@journal/web)
│       ├── src/                 # Components, hooks, pages, services
│       └── tests/               # Component & UI unit tests
└── storage/                     # Isolated private manuscript filesystem (Git-ignored)
    ├── manuscripts/             # Blinded and unblinded original manuscripts
    ├── revisions/               # Revised manuscripts and rebuttal letters
    └── published/               # Final camera-ready publication PDFs
```

---

## 4. Prerequisites

Before installing the project, ensure you have the following installed locally:
- **Node.js:** `v20.0.0+` or `v22.0.0+` (LTS recommended)
- **npm:** `v10.0.0+`
- **PostgreSQL:** `v15.0+` (for database development in Phase 2)
- **Git**

---

## 5. Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd Journal
   ```

2. **Install all workspace dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Copy the example environment files for the monorepo root and applications:
   ```bash
   # Backend API environment configuration
   cp apps/api/.env.example apps/api/.env

   # Frontend Web environment configuration
   cp apps/web/.env.example apps/web/.env
   ```

---

## 6. Environment Variables Guide

### Backend (`apps/api/.env`)
| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `PORT` | `5001` | Port for the Express backend server (default 5001 to prevent macOS AirPlay port 5000 collision) |
| `NODE_ENV` | `development` | Environment mode (`development`, `test`, `production`) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed CORS origin for the frontend client |
| `DATABASE_URL` | `postgresql://...` | PostgreSQL connection string with schema parameter |
| `STORAGE_DIR` | `../../storage` | Relative or absolute path to private manuscript storage |

### Frontend (`apps/web/.env`)
| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `/api/v1` | Base URL prefix for backend REST API requests |

---

## 7. Local Development Commands

All development tasks are orchestrated via npm scripts from the monorepo root:

| Command | Description |
| :--- | :--- |
| `npm run dev` | Concurrently starts both the API server (`:5001`) and Web app (`:5173`) |
| `npm run build` | Builds all packages in topological order (`shared-types` $\to$ `api` $\to$ `web`) |
| `npm run test` | Runs the full Vitest test suite across all packages |
| `npm run typecheck` | Executes strict TypeScript compilation verification without emitting files |
| `npm run lint` | Runs code quality and linting checks across all workspaces |
| `npm run format` | Automatically formats codebase with Prettier |
| `npm run format:check` | Verifies code formatting compliance |

---

## 8. Network Ports & Proxy

- **Frontend Web UI:** `http://localhost:5173`
- **Backend API Server:** `http://localhost:5001`
- **API Health Endpoint:** `http://localhost:5001/api/v1/health`
- **Development Proxy:** Vite forwards `/api/v1/*` requests directly to `http://localhost:5001/api/v1/*`.

---

## 9. PostgreSQL Database Architecture & Operations (Phase 2B Implemented)

### 9.1. Local Database Setup & Creation
Ensure local PostgreSQL 15+ is running (`pg_isready -h localhost -p 5432`). Create the dedicated development and isolated test databases using the verified local PostgreSQL role (`sanjais`):
```bash
# Create dedicated project databases
createdb -U sanjais -h localhost journal_db
createdb -U sanjais -h localhost journal_test_db
```

### 9.2. Database Connection Configuration
Add the connection strings to your `.env` and `apps/api/.env` files:
```env
# Development database
DATABASE_URL="postgresql://sanjais@localhost:5432/journal_db?schema=public"

# Test database (isolated for integration testing)
TEST_DATABASE_URL="postgresql://sanjais@localhost:5432/journal_test_db?schema=public"
```

### 9.3. Prisma ORM Commands
All database commands operate through Prisma:
```bash
# Validate Prisma schema
npx prisma validate --schema=apps/api/prisma/schema.prisma

# Format Prisma schema
npx prisma format --schema=apps/api/prisma/schema.prisma

# Generate Prisma Client (strongly-typed models into node_modules)
npx prisma generate --schema=apps/api/prisma/schema.prisma

# Apply versioned database migrations
npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma

# Inspect database migration status
npx prisma migrate status --schema=apps/api/prisma/schema.prisma

# Open Prisma Studio web visualizer
npx prisma studio --schema=apps/api/prisma/schema.prisma
```

### 9.4. Secure Administrative Account Bootstrap
Administrator accounts cannot be created via public registration. Initial administrator provisioning is executed exclusively via the secure bootstrap CLI reading environment variables:
```bash
BOOTSTRAP_ADMIN_EMAIL="admin@journal.org" \
BOOTSTRAP_ADMIN_PASSWORD="StrongAdminPassword2026!#" \
BOOTSTRAP_ADMIN_NAME="Chief Editor" \
npm run admin:bootstrap
```
- **Security Invariant:** Passwords are encrypted with Argon2id. The CLI enforces duplicate protection, aborting if an administrator account already exists.

### 9.5. Interactive Administrator Credential Rotation
To rotate administrator credentials securely without displaying typed characters or logging passwords:
```bash
npm run admin:rotate-credentials
```
- **Security Architecture:**
  - Masked interactive terminal prompts (hidden keystrokes).
  - Password strength validation (min 12 chars, uppercase, lowercase, number, symbol).
  - Argon2id password hashing (64MB memory, 3 iterations, 4 parallelism).
  - Transactional update: updates credentials, revokes all existing sessions in `UserSession`, and appends an entry to the immutable `AuditLog` table.
  - Never prints passwords, hashes, or accepts credentials in shell history.

### 9.6. Database Integrity & Integration Testing
Run the 29-suite database integrity test against the isolated test database:
```bash
npm run test --workspace=@journal/api
```
Tests automatically verify:
1. Connection health
2. Foreign key integrity (`RESTRICT` guards)
3. Unique reviewer assignment per review round
4. One active assignment per reviewer slot (Slot 1 and Slot 2)
5. Historical preservation of declined evaluator assignments
6. Monotonic manuscript version uniqueness
7. Cross-paper review-round/version link rejection (Composite foreign key)
8. Single corresponding author partial unique index
9. Score range 1–5 CHECK constraint
10. Duplicate evaluation criterion rejection
11. Review score completeness across all 6 standardized criteria
12. Editorial decision override constraints ($\ge 20$ chars reason, previous decision link)
13. Single active decision per round partial unique index
14. Publication retraction validation & optional DOI
15. Immutability triggers on locked versions, reviews, scores, and decisions
16. Write-only / append-only AuditLog triggers
17. Transactional administrator credential rotation, session revocation & audit trail
18. Conflict of interest composite foreign key (PaperAuthor must belong to same Paper)
19. Review score completeness trigger preventing locking incomplete reviews
20. Review round start condition trigger requiring both slots to be accepted
21. `AuthToken` creation for `EMAIL_VERIFICATION` and `PASSWORD_RESET` with expiry filtering
22. Duplicate token hash rejection via unique index
23. Single-use token consumption design
24. User email verification timestamp consistency check constraint
25. Legacy verified account preservation without fabricated historical timestamps
26. Session family relationships, lineage preservation, and family-wide revocation
27. 1:1 successor uniqueness on `replacedBySessionId` and anti-self-replacement check constraint
28. Concurrent refresh rotation protection (preventing duplicate valid successors under simultaneous race)
29. Data preservation verification across existing models, users, and audit records

### 9.7. Core Backend Authentication & Integration Testing (Phase 3C-B)
Run the full 74-test suite covering database architecture, security constraints, authentication lifecycle, and email verification:
```bash
npm run test
```
The authentication test suite (`apps/api/tests/auth.test.ts`) verifies:
1. Public Author registration with sanitized output (role AUTHOR enforced)
2. Transactional AuthorProfile and AuditLog creation in database
3. Admin self-registration rejection (`400 Bad Request`)
4. Evaluator self-registration rejection (`400 Bad Request`)
5. Password complexity policy enforcement (>= 12 chars, upper, lower, digit, symbol)
6. Email format validation rejection
7. Duplicate email registration conflict (`409 Conflict`)
8. Universal login with Argon2id verification, access token issuance, and HttpOnly cookie
9. Timing-safe incorrect password rejection (`401 Unauthorized`)
10. Account enumeration defense via constant-time dummy verification on unknown emails
11. Inactive/deactivated account login rejection (`403 Forbidden`)
12. Atomic refresh token rotation with session lineage tracking (`familyId`)
13. Expired session refresh rejection and cookie purge
14. Revoked session refresh rejection
15. **Replay Breach Detection:** Refresh reuse triggers full session family revocation and `SECURITY_ALERT` audit log
16. Concurrent refresh protection: race condition handles single winner and clean rollback
17. Single session logout and cookie clearance
18. Session family isolation: logging out one device preserves other active device sessions
19. `GET /me` sanitized profile retrieval
20. Forged or expired JWT access token rejection
21. Live database session revocation cross-check on JWT presentation
22. Role-Based Access Control (`authorizeRole`) enforcement (`403 Forbidden`)
23. Email verification guard (`requireVerifiedEmail`) enforcement
24. Failed login brute-force rate limiting (`429 Too Many Requests`)

### 9.8. Email Verification & Token Consumption Testing (Phase 3D-B)
The dedicated email verification integration test suite (`apps/api/tests/email-verification.test.ts`) executes 18 automated integration tests against `journal_test_db`:
1. 256-bit `AuthToken` record generation with SHA-256 hash upon author registration
2. Zero plaintext token persistence verification in database (only SHA-256 hash stored)
3. Email dispatch via adapter with recipient, subject, and valid verification link containing raw token
4. Successful email verification with valid token returning 200 OK and updating `User.isEmailVerified = true` and `emailVerifiedAt`
5. Database check constraint `chk_user_email_verified_consistency` enforcement
6. Single-use token consumption enforcement (subsequent replay attempts return `400 Bad Request` with `INVALID_OR_EXPIRED_TOKEN`)
7. Expired token rejection (> 24 hours returns `400 Bad Request`)
8. Invalid or tampered token rejection
9. Wrong token purpose rejection (`PASSWORD_RESET` token presented to `/verify-email` rejected)
10. Concurrent token consumption protection (simultaneous race condition yields exactly one 200 winner and one 400 rejection)
11. Resend verification success with fresh email dispatch
12. Previous token invalidation upon resend (prior token cannot be consumed)
13. Generic timing-safe 200 response for non-existent email on resend without email dispatch
14. Generic timing-safe 200 response for already-verified email on resend without email dispatch
15. Rate limiting on resend requests (4th attempt returns `429 Too Many Requests`)
16. Immutable audit log entries for `EMAIL_VERIFIED` and `VERIFICATION_EMAIL_RESENT` events
17. Middleware unlocking (`requireVerifiedEmail` blocks before verification and permits access immediately after verification)
18. Email transport failure resiliency (registration transaction succeeds even if SMTP dispatch encounters transient error, logging `VERIFICATION_EMAIL_DELIVERY_FAILED`)

---

## 10. Phase Restrictions & Roadmap

The current repository state contains **Phase 1 (Project Foundation)**, **Phase 2 (Database Architecture & Immutability Integrity)**, **Phase 3B (Authentication Database Additions)**, **Phase 3C-B (Core Backend Authentication)**, and **Phase 3D-B (Email Verification & Token Consumption)**:
- Fully normalized PostgreSQL 15+ schema with 18 relational entities (`User`, `AuthorProfile`, `EvaluatorExpertise`, `UserSession`, `AuthToken`, `InvitationToken`, `Paper`, `PaperAuthor`, `PaperVersion`, `ReviewRound`, `ReviewAssignment`, `Review`, `ReviewScore`, `EditorialDecision`, `Publication`, `ConflictOfInterest`, `Notification`, `AuditLog`) and 9 enums.
- Database-level partial unique indexes, composite foreign keys, CHECK constraints, immutability triggers, and session rotation constraints.
- Secure Admin Bootstrap CLI (`npm run admin:bootstrap`) and Credential Rotation CLI (`npm run admin:rotate-credentials`) using Argon2id.
- Complete core backend authentication and authorization system (`/api/v1/auth`) with Argon2id, JWT, session family rotation, replay breach detection, and HttpOnly cookies.
- Pluggable Strategy Pattern `EmailService` (`console`, `memory`, `smtp` via Nodemailer) with responsive HTML and plain-text templates.
- 256-bit cryptographically secure token issuance and atomic single-use conditional SQL consumption.
- Complete automated test suite with **74 passing tests** across database, authentication, email verification, API, and frontend layers.
- **Upcoming Work:**
  - **Phase 3E:** Evaluator invitation workflow, single-use invitation tokens, password recovery flow, and `logout-all` family-wide revocation endpoint.
  - **Phase 3F:** Frontend authentication forms, login/registration UI, session recovery, and React query integration.
  - **Phase 4+:** Manuscript submission and peer review orchestration.

