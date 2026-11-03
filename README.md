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
Run the 20-suite database integrity test against the isolated test database:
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

---

## 10. Phase Restrictions & Roadmap

The current branch contains **Phase 1 (Project Foundation)** and **Phase 2 (Database Architecture & Immutability Integrity)**:
- Fully normalized PostgreSQL 15+ schema with 17 relational entities and 8 enums.
- Database-level partial unique indexes, composite foreign keys, CHECK constraints, and immutability triggers.
- Secure Admin Bootstrap CLI (`npm run admin:bootstrap`) using Argon2id.
- Automated integration test suite with 16 integrity verification checks.
- Domain REST APIs, authentication endpoints, and React portals belong strictly to subsequent phases (Phase 3+).

