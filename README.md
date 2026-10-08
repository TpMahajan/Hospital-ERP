# Hospital ERP

An integrated hospital platform — administration, patients, OPD/IPD, clinical records, diagnostics, pharmacy,
billing, HR and a patient mobile app — built as **one coherent system of record**, not a set of CRUD screens.
Product intent: [`Project Context.md`](Project%20Context.md) · stack: [`Tech Stack.md`](Tech%20Stack.md) ·
screens/navigation: [`Pages and Modules.md`](Pages%20and%20Modules.md) · roadmap: `Hospital_ERP_Development_Plan.pdf`.

**Status: Phase 2 (Patient Core & Registration) complete** on top of Phase 1 (identity, organization & master data) and the
Phase 0 foundation — see [`docs/PHASE2_REPORT.md`](docs/PHASE2_REPORT.md), [`docs/PHASE1_REPORT.md`](docs/PHASE1_REPORT.md)
and [`docs/PHASE0_REPORT.md`](docs/PHASE0_REPORT.md). Staff can register patients (with duplicate review), search them,
maintain contacts, identifiers, documents and the medical profile, follow the timeline and merge duplicates; patients can
see their own profile in the Flutter app. Next: Phase 3, to start only on request. Work is
driven by [`PRODUCT_BACKLOG.md`](PRODUCT_BACKLOG.md) and recorded in [`DEVELOPMENT_HISTORY.md`](DEVELOPMENT_HISTORY.md).

**What exists today:** authentication (JWT + rotating refresh tokens), scoped RBAC, organization → facility → department
management, user & staff-profile administration, system and custom roles with anti-escalation rules, administrator view
of sessions, typed settings, an admin overview, a full audit trail, **the patient registry** (registration, duplicate
detection and review, MRN, profile/contacts/identifiers, lifecycle, search, documents via signed URLs, medical-profile and
insurance references, timeline, controlled merge, patient self-access) and the Flutter patient app with a profile screen. Clinical, billing and
other modules arrive in later phases; nothing in the UI pretends otherwise.

| Part             | Tech                                                                                       | Where                         |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------------- |
| API              | Node.js 24, JavaScript (ESM), Express 5, MongoDB (Mongoose), Socket.IO, optional Redis, S3 | `Backend`                     |
| Web              | React 19 + JavaScript + JSX, Vite, React Router                                            | `Frontend/Web`                |
| Mobile           | Flutter (iOS + Android)                                                                    | `App`                         |
| Shared contracts | permission catalog, role templates, audit events, error codes                              | `packages/shared`             |
| Delivery         | Docker, GitHub Actions, AWS (EC2 + ALB initially)                                          | `infrastructure/`, `.github/` |

## Repository structure

Three independent application codebases at the root; the root itself is only project control.

```
Hospital ERP/
├─ Backend/         Node.js REST + Socket.IO API            cd Backend && npm test
├─ Frontend/Web/    React + JSX web application             cd Frontend/Web && npm test
├─ App/             Flutter app (iOS + Android)             cd App && flutter test
├─ packages/shared/ contracts shared by Backend & Frontend (permissions, audit events, error codes)
├─ docs/  infrastructure/  scripts/  tests/  (documentation, deployment, tooling, cross-app E2E)
└─ package.json  README.md  PRODUCT_BACKLOG.md  DEVELOPMENT_HISTORY.md
```

See [`docs/adr/0015-repository-structure.md`](docs/adr/0015-repository-structure.md) for the reasoning and
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §2 for the detailed layout.

## Quick start (development)

Prerequisites: **Node ≥ 24**, **Docker** (for MongoDB), optionally **Flutter 3.44** for the mobile app.

```bash
npm ci
npm run setup:env          # writes a git-ignored .env with freshly generated random secrets (incl. seed passwords)
docker compose up -d mongo # MongoDB 8 as a single-node replica set (transactions work like production)
npm run seed               # indexes, permissions, system roles, super admin, demo organization (2 facilities, 13 departments) + 10 synthetic personas and 10 synthetic patients (`DEMO-000001…`)
npm run dev:backend        # http://localhost:4000   (GET /health, /ready, /api/v1)
npm run dev:web            # http://localhost:5173   (proxies /api and /socket.io to the API)
```

Sign in at <http://localhost:5173> with a demo persona (all `@demo.example`, all synthetic) — `admin@` (hospital admin,
whole organization), `north.admin@` (facility admin, North Branch only), `doctor@` (Cardiology), `nurse@` (General
Medicine), `reception@` (Main Campus patients only; no documents/merge/archive), `records@` (medical records officer: registers, merges, archives, documents), `lab@`, `pharmacist@`, `auditor@`, `patient001@` (a patient — mobile app / `/me/patient`) — or `superadmin@hospital.example` (platform admin; **forced to change its password
at first login**). Passwords are in your local `.env` (`SEED_DEMO_PASSWORD`, `SEED_SUPERADMIN_PASSWORD`); they are
generated per machine and never committed. Try the hospital admin (full Administration area), the North Branch admin
(only their facility's data) and the receptionist (no admin area, 403 page) to see scope-aware navigation and isolation.
Re-running `npm run seed` never duplicates anything.

Mobile (needs the API running):

```bash
cd App && flutter pub get
flutter run --dart-define=API_BASE_URL=http://localhost:4000      # iOS simulator
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000       # Android emulator
```

Full stack in containers (API + web behind nginx → <http://localhost:8080>):

```bash
docker compose --profile app up --build -d && node scripts/smoke.mjs http://localhost:8080 --edge
```

## Commands

| Command                                          | What it does                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `npm test`                                       | Shared + Backend (needs MongoDB) + web tests                                |
| `npm run test:backend` / `test:web` / `test:app` | One application's tests (`test:app` = Flutter)                              |
| `npm run validate`                               | lint + structure guard + generated-docs check + secret scan + `npm audit`   |
| `npm run build` / `npm run docker:build`         | Production web bundle / both Docker images                                  |
| `npm run test:unit`                              | Tests that need no database (API unit, shared, web)                         |
| `npm run lint`                                   | ESLint + Prettier check (`npm run format` fixes formatting)                 |
| `npm run docs:rbac` / `docs:rbac:check`          | Regenerate / verify `docs/RBAC_MATRIX.md`                                   |
| `npm run check:secrets`                          | Scan files for committed secrets                                            |
| `npm run audit:deps`                             | `npm audit` (production dependencies)                                       |
| `npm run seed` / `npm run db:indexes -w Backend` | Idempotent seed / index sync                                                |
| `cd App && flutter analyze && flutter test`      | Mobile checks                                                               |
| `./infrastructure/deploy/rehearse.sh`            | Rehearse a deploy **including automatic rollback** (needs the local images) |

`npm run test:cleanup -w Backend` drops stale `hospital_erp_test_*` databases left by interrupted runs.

Optional live tests: `TEST_REDIS_URL=redis://localhost:6379` enables the real-Redis tests;
`TEST_S3_ENDPOINT/TEST_S3_ACCESS_KEY/TEST_S3_SECRET_KEY` enable the real S3-compatible tests.

## Documentation

| Document                                                                                                                                               | Contents                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)                                                                                                         | System shape, repository layout, backend layering, web/mobile architecture, real-time, optional Redis, files        |
| [`docs/API_CONVENTIONS.md`](docs/API_CONVENTIONS.md)                                                                                                   | URLs, envelopes, status/error codes, pagination/sort/filter, IDs/time, checklist for new endpoints                  |
| [`docs/SECURITY.md`](docs/SECURITY.md)                                                                                                                 | Threat model, **token lifecycle**, RBAC enforcement, uploads, logging/audit, hardening checklist, security sign-off |
| [`docs/DATABASE_GUIDELINES.md`](docs/DATABASE_GUIDELINES.md)                                                                                           | MongoDB conventions, collections, embed-vs-reference, indexes, transactions, migrations, retention                  |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md)                                                                                                           | Environment matrix and **every** configuration variable (test-enforced)                                             |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)                                                                                                             | Topology, CI/CD pipeline, release, rollback, host runbook, known limitations                                        |
| [`docs/RBAC_MATRIX.md`](docs/RBAC_MATRIX.md)                                                                                                           | Generated role × domain matrix and permission catalog                                                               |
| [`docs/adr/`](docs/adr)                                                                                                                                | Architecture decision records (0001–0024)                                                                           |
| [`docs/DECISIONS_PENDING.md`](docs/DECISIONS_PENDING.md)                                                                                               | Open decisions that need an owner's approval                                                                        |
| [`docs/PHASE0_REPORT.md`](docs/PHASE0_REPORT.md) · [`docs/PHASE1_REPORT.md`](docs/PHASE1_REPORT.md) · [`docs/PHASE2_REPORT.md`](docs/PHASE2_REPORT.md) | Phase deliverables: summary, architecture, matrices, test results, limitations                                      |
| [`PRODUCT_BACKLOG.md`](PRODUCT_BACKLOG.md) · [`DEVELOPMENT_HISTORY.md`](DEVELOPMENT_HISTORY.md)                                                        | Master execution list · append-only change log                                                                      |
| [`docs/README.md`](docs/README.md)                                                                                                                     | Documentation conventions — **which document owns which fact**                                                      |

## Working agreements

- **Backend authorization is authoritative**; the web/mobile apps only reflect it. New endpoints follow the checklist in
  `docs/API_CONVENTIONS.md` §8 and ship with 401/403/scope-isolation tests.
- **No work without a backlog item**; finish means the Definition of Done in `PRODUCT_BACKLOG.md`, with docs, tests,
  audit and security considered. Every meaningful change appends to `DEVELOPMENT_HISTORY.md`.
- **Secrets never enter git**, images, logs or client bundles. Run `npm run check:secrets` before pushing.
- Redis is optional: nothing may depend on it for correctness.
- Prefer clarity over cleverness, correctness over feature count, security over convenience, documented decisions over assumptions.
