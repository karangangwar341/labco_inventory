# Labco Inventory & Warehouse Management System — Complete Documentation

**Labco Inventory** (`warehouse-management-system`) is a unified full-stack Next.js, TypeScript, Prisma, and PostgreSQL application for managing multi-warehouse stock, project inventory, department issues/returns, manufacturing/production runs, daily process logs, AI-assisted document imports, and operational reporting.

---

## 1. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js `16.5.1` (App Router, unified frontend + `/api/v1/*` route handlers) |
| **UI Library** | React `19.3.0`, TypeScript `5`, Tailwind CSS `4` |
| **Client State & Data Fetching** | TanStack React Query `5.104.2`, React Context (`AuthProvider`) |
| **Backend Services** | NestJS `12.1.3` service/DI container (`src/server/container.ts`) invoked by Next.js API routes |
| **Database & ORM** | Neon Serverless PostgreSQL (`DATABASE_URL` pooled + `DIRECT_URL` direct) with Prisma `6.19.3` |
| **Authentication** | JWT (`@nestjs/jwt`, `bcrypt`) stored in `HttpOnly` `session_token` cookies with single-active-session & device binding (`X-Device-Id`) |
| **AI & Document Parsing** | Google Gemini, OpenAI, or OpenRouter (configured via env or Admin System Settings), plus `pdfjs-dist`, `tesseract.js`, `xlsx` |
| **Object Storage** | S3-compatible / Neon Object Storage (`@aws-sdk/client-s3`) with local filesystem fallback (`STORAGE_DRIVER=local`) |
| **Testing** | Vitest `4.1.2` |

---

## 2. Core Business & Security Invariants

1. **Immutable Append-Only Ledger**: Posted `LedgerTransaction` / `LedgerEntry` records are never mutated or deleted; corrections are performed via linked reversals/replacements.
2. **Stock Integrity**: Usable stock cannot go negative (`Available = Usable - Reserved >= 0`). Damaged stock is recorded as an approved `DAMAGED` stock-out in the ledger rather than a separate damaged balance bucket.
3. **Fixed-Precision Quantities**: Stock quantities use `Decimal(18, 4)` in PostgreSQL/Prisma—never binary floating-point arithmetic.
4. **Transactional Consistency**: Stock posting, ledger entries, `InventoryBalance` projections, `Reservation` records, and request/shipment state transitions execute atomically.
5. **Approval Governance**: `SUPER_ADMIN` approval is required by default for inventory-affecting workflows (can be configured per workflow via `SystemSetting`; policy changes apply to new submissions only).
6. **Tenant / Project Isolation**: `PROJECT_ADMIN` users can only access data scoped to their assigned `projectId`. Inbound shipment responses to Project Admins must not expose source warehouse identity.
7. **Single-Active-Session Security**: Signing in on a new device/browser revokes prior active sessions (`Session`). `HttpOnly` cookies are cleared server-side on `POST /api/v1/auth/logout`.
8. **Idempotency**: Mutating frontend API calls send an `Idempotency-Key` header (`POST`, `PATCH`, `PUT`, `DELETE`) to prevent duplicate posting.
9. **Untrusted AI & File Inputs**: AI extraction output (`import-batches`, `scan-bill`, `scan-indent`) is treated as untrusted draft data and cannot autonomously approve or post inventory changes.

---

## 3. User Roles & Permissions

Defined in `prisma/schema.prisma` (`enum UserRole`):

| Role | Scope & Primary Responsibilities |
| :--- | :--- |
| **`SUPER_ADMIN`** | Full system governance: manage projects, warehouses, users, system/AI/notification settings, catalog items, approvals, inventory adjustments/reversals, backups & restore drills, and cross-project reports. |
| **`STORE_ADMIN`** | Warehouse operations: manage warehouse stock, fulfill/dispatch outbound shipments for approved stock requests, receive inbound stock, and view warehouse inventory & reports. |
| **`PROJECT_ADMIN`** | Project-scoped operations (`projectId`): view project overview, create stock requests (`STOCK_IN` / `STOCK_OUT`), receive incoming shipments, issue/return stock to project departments, log production runs, manage project staff & work logs, and record daily process logs. |

---

## 4. Repository Structure

```text
labco_inventory/
├── prisma/
│   ├── schema.prisma          # PostgreSQL schema (40 models, 38 enums)
│   └── migrations/            # Versioned Prisma SQL migrations
├── src/
│   ├── app/
│   │   ├── (auth)/login/      # Sign-in page
│   │   ├── (dashboard)/       # Authenticated dashboard pages
│   │   ├── api/v1/            # Next.js App Router REST API endpoints
│   │   ├── error/[code]/      # Error pages
│   │   ├── privacy/           # Privacy policy page
│   │   └── terms/             # Terms of service page
│   ├── components/            # Shared UI primitives, layout, feedback, data-display
│   ├── features/              # Frontend feature modules (API services, hooks, UI)
│   │   ├── administration/    ├── approvals/       ├── auth/
│   │   ├── backups/           ├── catalog/         ├── dashboard/
│   │   ├── departments/       ├── help/            ├── imports/
│   │   ├── inventory/         ├── manufacturing/   ├── notifications/
│   │   ├── processes/         ├── reports/         ├── requests/
│   │   ├── shipments/         └── staff/
│   ├── lib/                   # Shared client utilities (apiClient, errors, query keys, auth session)
│   ├── server/                # Backend domain services, guards, DTOs, Prisma service
│   │   ├── auth/              ├── backups/         ├── catalog/
│   │   ├── common/            ├── config/          ├── departments/
│   │   ├── imports/           ├── inventory/       ├── manufacturing/
│   │   ├── notifications/     ├── organization/    ├── prisma/
│   │   ├── processes/         ├── reports/         ├── requests/
│   │   ├── shims/             ├── shipments/       ├── staff/
│   │   ├── storage/           └── users/
│   └── types/                 # Shared TypeScript API DTOs & interfaces
├── scripts/                   # Utility & UAT scripts
├── .env.example               # Environment configuration template
├── package.json               # Scripts & dependencies
└── vitest.config.mts          # Vitest test configuration
```

---

## 5. Frontend Pages & Navigation

### Public & Utility Routes
- `/login` — User sign-in (`LoginForm`, rate-limited, lockout countdown, service availability handling)
- `/error/[code]` — Error status view
- `/privacy`, `/terms` — Legal pages

### Dashboard Routes (`src/app/(dashboard)/`)
- `/` — Role-specific overview (`SuperAdminDashboard`, `StoreAdminDashboard`, `ProjectAdminDashboard` with **Stock Out**, **Stock In**, and **Daily Process Log** shortcuts)
- `/inventory` — Live stock balances by warehouse/project location, direct stock, ledger transactions, reversals/corrections
- `/requests`, `/requests/new`, `/requests/[requestId]` — Stock request creation (including AI bill scanning), submission, approval/rejection, cancellation
- `/shipments`, `/shipments/[shipmentId]` — Outbound dispatch, inbound receiving, discrepancy resolution
- `/departments` — Project departments, department issue drafts/batches (with AI indent scanning), approvals, and department returns
- `/manufacturing` — Production runs, BOM/inputs/outputs, cycle tracking, batch submit/approve/reject
- `/processes` — Daily Process Logs (`ProcessesView`), process definitions, consumable calculation rules, attachments, monthly consumables
- `/staff` — Project staff directory and daily staff work logs
- `/catalog`, `/catalog/new`, `/catalog/[id]/edit` — Global & project-scoped product catalog, categories, units, product versions
- `/approvals` — Unified approval queue (`SUPER_ADMIN`)
- `/reports` — Operational reports (stock balance, ledger, issues, audit history, exports)
- `/admin/projects`, `/admin/projects/[projectId]` — Project management, warehouse assignments, catalog cloning
- `/admin/warehouses` — Warehouse management
- `/admin/users` — User accounts, role/scope assignment, enable/disable, password reset
- `/admin/settings` — Workflow approval policies, AI provider settings & connection test, notification preferences
- `/backups`, `/maintenance` — Database backups, restore drills, system maintenance
- `/help` — In-app help guide
- `/access-denied` — Role/scope access denied page

---

## 6. API Surface (`/api/v1/*`)

All `/api/v1/*` routes use `authenticateUser(req)` and `handleApiError(error)` from `src/server/auth/auth-guard.ts`. Database connectivity errors (`PrismaClientInitializationError`, `P1001`, `P1002`, `P1008`, `P1017`) map to `503 SERVICE_UNAVAILABLE`, Prisma constraint/not-found/validation errors map to `409` / `404` / `400`, and unhandled errors return `500` without leaking internal details.

| Domain | Endpoints |
| :--- | :--- |
| **Auth & Session** | `POST /auth/login`, `POST /auth/logout`, `GET /me`, `GET /me/bootstrap` |
| **Health** | `GET /health` |
| **Organization** | `GET/POST /projects`, `POST /projects/bulk`, `GET/PATCH/DELETE /projects/[id]`, `POST /projects/[id]/clone-catalog`, `GET/POST /projects/[id]/warehouses`, `DELETE /projects/[id]/warehouses/[warehouseId]`, `GET/POST /warehouses`, `GET/PATCH/DELETE /warehouses/[id]` |
| **Users** | `GET/POST /users`, `GET/PATCH/DELETE /users/[id]`, `POST /users/[id]/enable`, `POST /users/[id]/disable`, `POST /users/[id]/reset-password` |
| **Catalog** | `GET/POST /categories`, `POST /categories/bulk`, `PATCH/DELETE /categories/[id]`, `GET/POST /products`, `POST /products/bulk`, `GET /products/manufacturing-options`, `GET/PATCH/DELETE /products/[id]`, `POST /products/[id]/review`, `POST /products/[id]/versions/[versionId]/review`, `GET/POST /units`, `DELETE /units/[name]` |
| **Inventory** | `GET /inventory/balances`, `GET /inventory/locations`, `GET /inventory/low-stock-count`, `GET/POST /inventory/direct-stock`, `GET /inventory/direct-stock/audit`, `GET /inventory/transactions`, `POST /inventory/transactions/[id]/correct`, `POST /inventory/transactions/reversal/[id]` |
| **Stock Requests** | `GET/POST /stock-requests`, `POST /stock-requests/scan-bill`, `GET/PATCH/DELETE /stock-requests/[id]`, `POST /stock-requests/[id]/submit`, `POST /stock-requests/[id]/approve`, `POST /stock-requests/[id]/reject`, `POST /stock-requests/[id]/cancel` |
| **Shipments** | `GET/POST /shipments`, `GET/PATCH /shipments/[id]`, `POST /shipments/[id]/receive`, `POST /shipments/[id]/approve-receipt`, `POST /shipments/[id]/resolve-discrepancy` |
| **Departments** | `GET/POST /departments`, `GET/PATCH/DELETE /departments/[id]`, `POST /departments/[id]/approve`, `POST /departments/[id]/reject`, `GET/POST /departments/issues`, `POST /departments/issues/draft`, `POST /departments/issues/scan-indent`, `GET/PATCH/DELETE /departments/issues/[id]`, `POST /departments/issues/[id]/approve`, `POST /departments/issues/[id]/reject`, `GET/POST /departments/issues/batches`, `POST /departments/issues/batches/[id]/lines`, `POST /departments/issues/batches/[id]/submit`, `POST /departments/issues/batches/[id]/approve`, `POST /departments/issues/batches/[id]/reject`, `GET/POST /departments/returns`, `GET/DELETE /departments/returns/[id]`, `POST /departments/returns/[id]/approve`, `POST /departments/returns/[id]/reject` |
| **Manufacturing** | `GET/POST /production-runs`, `GET /production-runs/analytics`, `GET /production-runs/cycles`, `POST /production-runs/check-low-stock-cycles`, `POST /production-runs/batch-submit`, `POST /production-runs/batch-approve`, `POST /production-runs/batch-reject`, `GET/PATCH/DELETE /production-runs/[id]`, `POST /production-runs/[id]/submit`, `POST /production-runs/[id]/approve`, `POST /production-runs/[id]/reject`, `POST /production-runs/[id]/re-run` |
| **Daily Processes** | `GET/POST /processes/definitions`, `PATCH/DELETE /processes/definitions/[id]`, `POST /processes/definitions/[id]/rules`, `GET /processes/templates`, `GET /processes/monthly-consumables`, `GET/POST /processes/logs`, `GET/PATCH/DELETE /processes/logs/[id]`, `POST /processes/logs/[id]/submit`, `POST /processes/logs/[id]/approve`, `POST /processes/logs/[id]/reject`, `POST /processes/logs/[id]/reverse`, `POST /processes/logs/[id]/attachment` |
| **Project Staff** | `GET/POST /project-staff`, `GET/PATCH/DELETE /project-staff/[id]`, `GET/POST /project-staff/work-logs`, `GET/POST /project-staff/[id]/work-logs` |
| **AI Imports** | `GET/POST /import-batches`, `GET/DELETE /import-batches/[id]`, `POST /import-batches/[id]/validate`, `POST /import-batches/[id]/submit`, `POST /import-batches/[id]/approve`, `POST /import-batches/[id]/reject`, `GET /import-batches/[id]/errors`, `PATCH /import-batches/[id]/rows/[rowId]` |
| **Reports & Notifications** | `GET /reports/[reportType]`, `GET /reports/audit-history`, `GET /notifications`, `POST /notifications/[id]/read`, `POST /notifications/read-all`, `GET/PATCH /notifications/settings` |
| **Admin & Backups** | `GET/PATCH /admin/ai-settings`, `POST /admin/ai-settings/test`, `GET/POST /backups`, `GET /backups/summary`, `GET /backups/health`, `GET /backups/download`, `POST /backups/restore`, `GET/DELETE /backups/[id]`, `GET /backups/[id]/download`, `POST /backups/[id]/restore-drill` |

---

## 7. Database Schema Overview (`prisma/schema.prisma`)

- **Organization & Access**: `Warehouse`, `Project`, `ProjectWarehouseAssignment`, `User`, `Session`, `LoginEvent`, `SystemSetting`
- **Catalog**: `Category`, `Product`, `ProductVersion`, `ProductAttribute`, `ProductUnit`
- **Inventory & Ledger**: `StockLocation`, `InventoryBalance`, `LedgerTransaction`, `LedgerEntry`, `StockAlertState`
- **Requests & Shipments**: `StockRequest`, `StockRequestLine`, `Reservation`, `Approval`, `Shipment`, `ShipmentLine`
- **Departments**: `Department`, `DepartmentIssueBatch`, `DepartmentIssue`, `DepartmentReturn`
- **Manufacturing**: `ProductionRun`, `ProductionInput`, `ProductionOutput`
- **Daily Processes**: `ProcessDefinition`, `ProcessConsumableRule`, `ProcessLog`, `ProcessLogItem`, `ProcessLogConsumable`
- **Staff**: `ProjectStaffMember`, `ProjectStaffWorkLog`
- **Imports, Files, Audit & Backups**: `ImportBatch`, `ImportRow`, `Attachment`, `Notification`, `AuditEvent`, `BackupRecord`

---

## 8. Environment Setup & Local Development

1. **Install dependencies**:
   ```bash
   npm ci
   ```
2. **Configure environment**:
   Copy `.env.example` to `.env` and set:
   - `DATABASE_URL` (Neon pooled PgBouncer URL) & `DIRECT_URL` (Neon direct URL for migrations)
   - `JWT_SECRET` & `JWT_REFRESH_SECRET`
   - `STORAGE_DRIVER` (`local` for dev, `neon_s3` or `s3` for production)
   - Optional AI keys: `GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `AI_SETTINGS_ENCRYPTION_KEY`
3. **Generate Prisma Client & apply migrations**:
   ```bash
   npm run prisma:generate
   npm run prisma:migrate:deploy
   ```
4. **Optional local seeding** (development only—refused in `production`):
   ```bash
   npm run seed
   npm run seed:catalog
   ```
   For initial production Super Admin provisioning (only when `NODE_ENV=production` and zero users exist):
   ```bash
   npm run bootstrap:super-admin
   ```
5. **Run development server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

---

## 9. Quality Checks & Testing

```bash
npm run lint        # ESLint via next lint
npm run typecheck   # TypeScript check (tsc --noEmit)
npm test            # Run Vitest unit/integration suite
npm run build       # Generate Prisma client and build Next.js production bundle
```

---

## 10. Troubleshooting

- **Neon DNS / `503 SERVICE_UNAVAILABLE` on login**: If your local ISP/router DNS fails to resolve `*.neon.tech` endpoints, configure your OS DNS to `8.8.8.8` / `1.1.1.1` and run `ipconfig /flushdns`.
- **Single-active-session modal**: Signing in on another browser or device revokes prior sessions. Clicking **Sign In Again** clears the `HttpOnly` `session_token` cookie via `POST /api/v1/auth/logout` and returns you to `/login`.
