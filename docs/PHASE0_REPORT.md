# Phase 0 — Foundation & Architecture Baseline: Report

> **Historical snapshot.** Paths in this report use the Phase 0 layout (`apps/api`, `apps/web`, `apps/mobile`). The repository was
> restructured before Phase 1 (ADR-0015): `apps/api → Backend/`, `apps/web → Frontend/Web/`, `apps/mobile → App/`, and
> `Backend/test → Backend/tests`. Nothing else changed in the Phase 0 results.

**Date:** 2026-10-03 · **Verdict: Phase 0 complete against its stop conditions (§0), with the limitations in §16 and the
decisions in §17 outstanding.** Every claim below was verified by a test or a live run; things that were _not_ verified are
listed as such. This report summarises and links — details live in the owning documents (`docs/README.md`).

## 0. Stop-condition check (Phase 0 brief §22)

| Stop condition                             |           Result           | Evidence                                                                                                                                                                                                      |
| ------------------------------------------ | :------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application does not boot                  |          ✅ boots          | `boot-and-http` (real server + real MongoDB), container smoke test, dev run in browser/simulator                                                                                                              |
| Authentication foundation broken           |          ✅ works          | `auth.test.js` 33 tests; live logins on web, simulator and curl                                                                                                                                               |
| Unauthorized API access possible           |      ✅ not possible       | 401 without token on every protected route; 403 + `ACCESS_DENIED` audit; cross-org/facility isolation (`authz.test.js`); a receptionist calling admin APIs directly got 403                                   |
| Environment configuration unclear          |          ✅ clear          | `docs/ENVIRONMENT.md` (test-enforced complete); production hardening gate refuses insecure config                                                                                                             |
| Database connection unstable               |         ✅ stable          | Connection lifecycle + readiness; full suite repeatedly green. **Found and fixed an operational issue:** MongoDB aborts with `TooManyFilesOpen` if `nofile` is 1024 (now 64000 in dev compose/CI, documented) |
| Frontend cannot communicate with backend   |      ✅ communicates       | Real browser: login, scoped navigation, audit log, live Socket.IO status, session restore via cookie                                                                                                          |
| Mobile API foundation broken               |          ✅ works          | iPhone 17 Pro simulator signed in against the live API; 54 Flutter tests; Android debug+release APKs built                                                                                                    |
| Docker build fails                         |         ✅ builds          | Both images build; run non-root; 0 fixable HIGH/CRITICAL (Trivy); full stack smoke-tested through nginx                                                                                                       |
| CI pipeline broken                         | ◐ **unexecuted on GitHub** | YAML parses; every step's command was run locally (tests, builds, scans, smoke, deploy+rollback rehearsal). First real run = BL-D-20                                                                          |
| Secrets committed                          |          ✅ none           | `.gitignore`; secret scan over 283 files clean; `.env.example` has no values; gitleaks configured in CI                                                                                                       |
| Documentation contradicts implementation   |         ✅ guarded         | Drift tests (env vars, error codes, audit events, permissions, ADR/backlog structure) + generated RBAC matrix                                                                                                 |
| Major architectural decisions undocumented |       ✅ documented        | 14 ADRs; 19 open decisions in `DECISIONS_PENDING.md`                                                                                                                                                          |

## 1. Architecture summary

A **modular monolith**: Node.js API (Express 5, ESM, JavaScript) organised by business domain with a composition root; React/JSX
SPA; Flutter app; MongoDB (system of record) + S3 (files) + **optional** Redis; Socket.IO for future live events. Cross-cutting
infrastructure (`core/`) is separated from domains (`modules/`). Shared contracts (permissions, audit events, error codes,
real-time names) live in `packages/shared`. Full description: `docs/ARCHITECTURE.md`.

## 2. Repository tree

```
hospital-erp/
├─ apps/
│  ├─ api/      src/{config,core/{http,errors,logging,security,db,cache,storage,realtime,crypto},modules/{auth,rbac,roles,permissions,
│  │            users,organizations,audit,settings,health,seed},docs,scripts,container.js,app.js,bootstrap.js,server.js,models.js}
│  │            test/{unit,integration,helpers} · Dockerfile
│  ├─ web/      src/{app,config,lib,features/{auth,dashboard,rbac,audit,account,planned,errors},layout,design-system,test} · Dockerfile
│  └─ mobile/   lib/{core/{config,network,storage,notifications,theme,widgets},features/{auth,home,splash},router} · test · ios · android
├─ packages/shared/   src/{permissions,role-templates,audit-events,error-codes,realtime}.js · test
├─ infrastructure/    docker/nginx.conf.template · deploy/{docker-compose.prod.yml,deploy.sh,rehearse.sh,rehearsal/}
├─ docs/              ARCHITECTURE · API_CONVENTIONS · SECURITY · DATABASE_GUIDELINES · DEPLOYMENT · ENVIRONMENT · RBAC_MATRIX (generated)
│                     DECISIONS_PENDING · PHASE0_REPORT · README · adr/0001–0014
├─ scripts/           init-env · smoke · check-secrets · generate-rbac-matrix
├─ .github/           workflows/{ci,publish,deploy}.yml · dependabot.yml · pull_request_template.md
├─ docker-compose.yml · package.json · eslint.config.js · .prettierrc.json · .editorconfig · .nvmrc · .dockerignore · .env.example
└─ README.md · PRODUCT_BACKLOG.md · DEVELOPMENT_HISTORY.md  (+ the five approved source documents, untouched)
```

Differences from the suggested tree (no `apps/worker`, `packages/ui|config|validation`, `tests/`) are deliberate — ADR-0001.

## 3. Environment matrix

|                | development               | test                       | staging         | production                    |
| -------------- | ------------------------- | -------------------------- | --------------- | ----------------------------- |
| `APP_ENV`      | development               | test                       | staging         | production                    |
| MongoDB        | compose replica set       | per-test-file DB (dropped) | managed, own DB | managed, own DB, backups/PITR |
| Redis          | off                       | off (live tests opt-in)    | optional        | optional                      |
| Storage        | `memory` or S3-compatible | `memory`                   | S3 bucket       | S3 bucket                     |
| Config source  | generated `.env`          | harness                    | Secrets Manager | Secrets Manager               |
| Hardening gate | off                       | off                        | **on**          | **on**                        |
| Deploy         | —                         | —                          | manual          | manual + required reviewer    |

Full reference of all variables: `docs/ENVIRONMENT.md`.

## 4. Authentication design (summary)

Email + password → scrypt (N=2^17) · 15-min JWT access token (`sub`,`sid` only) · rotating opaque refresh token, hashed at rest ·
sessions per device in MongoDB, checked **every request** (immediate revocation) · replay of a rotated token revokes the session ·
lockout 5/15 min · web: HttpOnly SameSite=Strict cookie + Origin check, access token in memory · mobile: Keychain/Keystore ·
forced-password-change sessions · every event audited. Token lifecycle diagram: `docs/SECURITY.md` §2 · ADR-0003.

## 5. RBAC matrix (summary)

`User → role assignments → permissions + scope (platform / organization / facility / department)`, deny by default, scope AND-ed
into every list query. **142 permissions in 26 domains** (3 enforced by Phase 0 endpoints: `role.read`, `permission.read`,
`audit.read`; the rest reserved for their phase) and **17 system role templates**. The full generated matrix is
`docs/RBAC_MATRIX.md`; role contents await sign-off (D1). Key proofs: receptionist cannot edit clinical data; only `super_admin` holds
everything; scoped admins see only their organization/facility.

## 6. MongoDB foundation schema

`organizations` · `facilities` · `departments` · `users` · `credentials` · `roles` · `permissions` · `sessions` · `audit_logs` ·
`system_settings` — owners, relationships (embedded vs referenced), indexes with the query each serves, soft delete, transactions
and migration policy in `docs/DATABASE_GUIDELINES.md`. (`credentials` and `sessions` are additions to the brief's list, required
by the authentication design.) No speculative collections were created.

## 7. API convention (summary)

`/api/v1`, plural kebab-case resources; success `{success,data,meta?,requestId}` and error
`{success:false,error:{code,message,details[]},requestId}`; stable error codes (19) mapped to HTTP statuses (400/401/403/404/409/413/415/422/429/500/503);
offset pagination `page/limit` (≤100) with `meta.pagination`; allow-listed `sort`/filters; ISO-UTC timestamps; ObjectId strings as `id`;
`X-Request-Id` correlation; OpenAPI 3.1 at `/api/v1/openapi.json` (non-production). `docs/API_CONVENTIONS.md`.

## 8. S3 strategy

`StorageService` (validation: allow-list + magic bytes + size + safe names; server-generated `hospitals/{org}/…` keys; tenant ownership
check on every operation; audit) over `S3StorageProvider` / `MemoryStorageProvider`. Signed uploads sign type, size and SSE; downloads are
`attachment`. Verified against a SigV4-validating S3 server (a real defect — unsigned `Content-Type` — was caught and fixed). Not verified
against AWS S3 itself; bucket policy/IAM/CORS are provisioning tasks (`docs/SECURITY.md` §9). ADR-0008.

## 9. Redis strategy

Optional and **off by default**. Cache is per-namespace opt-in with a data classification (clinical/financial/credential data can never
be cached); rate limiting falls back to in-process counters if Redis fails; sessions never depend on Redis; `/ready` reports
`disabled | up | degraded`. Tested with Redis disabled, dead, and live. ADR-0007.

## 10. Web architecture (summary)

React 19 + JSX + Vite + React Router; role-aware shell (sidebar from permissions, top bar, notification area with live status, user
menu, error boundary); one data-fetch hook with loading/error/empty handling; API client with in-memory token and single-flight refresh;
design system with light/dark tokens and accessible form/table/modal/toast components; nginx serves it same-origin with a strict CSP. Pages:
login, forced password change, dashboard, roles, permissions, audit log, sessions & security, 403/404, placeholders for planned modules. ADR-0010.

## 11. Flutter architecture (summary)

Provider + go_router + Dio + `flutter_secure_storage`; `--dart-define` configuration (https enforced for staging/production); pure
unit-tested auth redirect; single-flight refresh; offline-tolerant (does not sign the user out on network errors); notification
foundation interface; Material 3 theme; iOS ≥ 15 / Android minSdk ≥ 23; ATS and cleartext restricted to local development. ADR-0011.

## 12. Docker setup

Two multi-stage, **non-root** images (API on `node:24-alpine` with npm removed; web on `nginx-unprivileged:1.29-alpine` + `apk upgrade`),
`HEALTHCHECK`s, no secrets baked in, `.dockerignore` excludes env files. `docker-compose.yml` (dev dependencies + `app` profile) and
`infrastructure/deploy/docker-compose.prod.yml` (read-only FS, `cap_drop: ALL`, `no-new-privileges`, memory limits sized for scrypt).
Trivy: **0 fixable HIGH/CRITICAL** in both images (after removing npm from the API runtime and upgrading the web base).

## 13. CI/CD setup

`ci.yml`: lint + docs freshness · API/shared tests (MongoDB replica set + Redis) · web tests/build · Flutter analyze/test · security
(npm audit, secret scans) · Docker build + Trivy + non-root check + **deploy/rollback rehearsal**. `publish.yml`: SHA-tagged images after green
`main`. `deploy.yml`: dev auto; staging/production manual (production with required reviewers); health check → smoke → **automatic rollback**;
manual rollback action. Dependabot; PR template with the Definition of Done. `docs/DEPLOYMENT.md`. **Not executed on GitHub/AWS** (BL-D-20).

## 14. Security checklist

Full table with evidence: `docs/SECURITY.md` §11. Summary — ✅ secrets · authentication · authorization · CORS · headers · file uploads · logs
free of secrets · token storage · env handling · dependencies (npm audit 0, Trivy 0) · Docker non-root · rate limiting · audit events;
◐ database exposure, S3 access and DB-level audit privileges (need infrastructure provisioning, checklist provided); ☐ MFA, password reset,
breached-password screening, penetration test (backlog).

## 15. Test results

| Suite                                                               | Result                                                                                           | Command                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `packages/shared`                                                   | **12 / 12**                                                                                      | `npm test -w packages/shared`                       |
| API unit (needs no DB)                                              | **89 / 89**                                                                                      | `npm run test:unit -w apps/api`                     |
| API integration (real MongoDB replica set, real HTTP, real sockets) | **117 pass** (+4 live-S3 tests skipped unless `TEST_S3_*`)                                       | `npm test -w apps/api`                              |
| **API total**                                                       | **206 passed · 0 failed · 4 skipped** (of 210)                                                   | `npm test -w apps/api`                              |
| Web (Vitest)                                                        | **82 / 82**                                                                                      | `npm test -w apps/web`                              |
| Flutter                                                             | **54 / 54**                                                                                      | `cd apps/mobile && flutter test`                    |
| **Total**                                                           | **354 passed · 0 failed** (+4 opt-in live-S3 passed manually)                                    |                                                     |
| Lint / format                                                       | ESLint clean · Prettier clean · `flutter analyze` clean                                          | `npm run lint`                                      |
| Docs freshness / secrets                                            | RBAC matrix current · 0 secrets (283 files)                                                      | `npm run docs:rbac:check` · `npm run check:secrets` |
| Dependencies                                                        | `npm audit` 0 vulnerabilities                                                                    | `npm audit`                                         |
| Live Redis                                                          | 3 / 3 against Redis 7                                                                            | `TEST_REDIS_URL=… npm test -w apps/api`             |
| Live S3-compatible                                                  | 4 / 4 against Scality CloudServer (SigV4)                                                        | `TEST_S3_ENDPOINT=… npm test -w apps/api`           |
| Image scan                                                          | 0 fixable HIGH/CRITICAL (API, web)                                                               | Trivy                                               |
| Deploy rehearsal                                                    | healthy deploy ✓ · broken release rejected ✓ · automatic rollback ✓                              | `./infrastructure/deploy/rehearse.sh`               |
| Manual end-to-end                                                   | Browser (Vite proxy and nginx containers) · iPhone 17 Pro simulator · curl for cookie/CSRF paths | see `DEVELOPMENT_HISTORY.md`                        |

**Defects that tests and live runs caught during Phase 0 (all fixed, with regression tests)** — a menu of why the test strategy matters:
unsigned `Content-Type` on signed S3 uploads; real-time rooms that would have leaked broadcasts to any role; a mobile splash-screen hang when
the Keychain is unavailable; a null-user crash on mobile sign-out; a `setState` returning a Future; a layout overflow; mongod `TooManyFilesOpen`
at a 1024 fd limit; scrypt memory (≈128 MiB per concurrent hash) exceeding the first container limit; inconsistent access-log paths; 42 base-image CVEs
and npm's bundled-package CVEs in the runtime image; a dev-only Vitest advisory.

## 16. Known limitations

1. **Pipelines unexecuted on GitHub/AWS** — validated and rehearsed locally only (BL-D-20). Treat the first staging deploy as the pipeline's integration test.
2. **S3 verified against an S3-compatible server, not AWS S3**; bucket/IAM/CORS/KMS are provisioning tasks.
3. **MongoDB/Redis production hardening** (TLS, auth, restricted audit-log privileges, backups and a _tested restore_) is infrastructure, not provisioned here.
4. **Mobile**: run on an iOS simulator only (unsigned build → in-memory session fallback exercised, Keychain persistence untested); Android APKs built but not run; no signing/store pipeline (BL-D-19). `Debug.xcconfig` excludes the x86_64 simulator slice to work around a Flutter-tool check under Xcode 27.
5. **No MFA, password reset/OTP, breached-password screening** (BL-D-01/02/03). A locked account is distinguishable from a wrong password (documented trade-off).
6. **Per-request DB reads** for authorization (3 indexed reads) — correct and immediate, not yet measured under load; no metrics/error tracking yet (BL-D-09).
7. **Real-time works on one API instance** (Redis adapter needed to scale, BL-D-10); only foundation events exist.
8. **Single-host deploy**: brief interruption per release; a failed release is briefly live before rollback (BL-D-16).
9. **Direct-to-S3 uploads are not re-verified server-side; malware scanning is a hook** (BL-D-05/06).
10. **No automated browser E2E** (BL-D-11); web accessibility verified by unit tests and structure, no axe/screen-reader audit yet (BL-D-21).
11. **Role templates are proposals**; the permission catalog (142) is defined ahead of its modules (D1/D2).
12. Shell features from the page spec that need later data are not built: hospital/branch selector, global search, tasks/help/shortcuts, language (BL-D-04/22/23/24).
13. Forgot-password, OTP and MFA pages from `Pages and Modules.md` §3 are not built (they need Phase 12 delivery channels).
14. ESLint 9 is pinned (plugin compatibility) and prints a deprecation notice; dev-only (BL-D-14).
15. Tests ran on Node 26 locally; images and CI use Node 24 (the API image ran the smoke test on 24, the test suites will run on 24 in CI).

## 17. Decisions requiring approval

19 open decisions with defaults taken and impact if changed: **`docs/DECISIONS_PENDING.md`**. The ones that most affect the next phases:
**D1** role-template contents (clinical sign-off before Phases 3–4) · **D3** email-as-global-login + patient identity model (before Phase 2) ·
**D5** session/lockout policy vs hospital IT policy · **D7/D8** audit and clinical-record retention (compliance) · **D9/D10/D11** AWS region,
MongoDB hosting (Atlas vs DocumentDB) and deployment target (before the first staging deploy).

## 18. Updated PRODUCT_BACKLOG.md

`PRODUCT_BACKLOG.md` — 62 items: 20 Phase 0 items (Done, with timestamps), 17 phase epics (Phases 1–17 with scope, acceptance criteria, dependencies,
priority from the Development Plan), and 25 requirements/risks **discovered** during Phase 0 (`BL-D-01…25`).

## 19. Updated DEVELOPMENT_HISTORY.md

`DEVELOPMENT_HISTORY.md` — 9 entries covering discovery, each workstream, the defects found and their fixes, and the final verification.

---

### Reproduce the verification

```bash
npm ci && npm run setup:env && docker compose up -d mongo
npm run lint && npm run docs:rbac:check && npm run check:secrets && npm audit
npm test                                   # shared + API + web  (TEST_REDIS_URL=… enables live Redis tests)
(cd apps/mobile && flutter analyze && flutter test)
docker build -f apps/api/Dockerfile -t hospital-erp-api:local . && docker build -f apps/web/Dockerfile -t hospital-erp-web:local .
./infrastructure/deploy/rehearse.sh        # deploy + automatic rollback rehearsal
```
