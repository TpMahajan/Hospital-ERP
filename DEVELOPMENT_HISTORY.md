# Development History

**Append-only.** Every meaningful implementation adds an entry (newest last). Never edit or delete past entries — correct
them with a new entry that references the old one. Each entry records: timestamp, phase, feature, reason, implementation,
files/modules affected, tests, known issues, decisions. Work items are tracked in `PRODUCT_BACKLOG.md`.

Entry format:

```
## [YYYY-MM-DD HH:MM–HH:MM IST] Phase N — Feature (BL-ids)
Reason · Implementation · Files/modules · Tests · Known issues · Decisions
```

> The entries below describe the Phase 0 working session; their times are retrospective (minute precision).

---

## [2026-10-03 13:48–13:58 IST] Phase 0 — Discovery, source-document review, plan (BL-0.01)

- **Reason:** Phase 0 must not drift from the approved direction.
- **Implementation:** Read `Project Context.md`, `Tech Stack.md`, `Pages and Modules.md`, the Development Plan PDF and the Phase 0
  prompt. Repository contained only these documents (no code to preserve). **No conflicts between documents** — recorded
  interpretation choices instead (`docs/DECISIONS_PENDING.md`). Toolchain check: Node 26 (developing) / 24 (images), npm 11,
  Flutter 3.44.3, Docker via Colima (started), no local `mongod` (MongoDB 8 run via Docker).
- **Files:** none yet. **Tests:** n/a.
- **Decisions:** modular monolith; omit `apps/worker`, `packages/ui|config|validation` until they have a consumer (ADR-0001/0002).

## [2026-10-03 13:58–14:20 IST] Phase 0 — Repository, shared package, configuration, API HTTP foundation, MongoDB layer (BL-0.01, 0.02, 0.03, 0.06, 0.11)

- **Reason:** Establish the structure and cross-cutting infrastructure every later module depends on.
- **Implementation:**
  - Root: npm workspaces, ESLint 9 flat config, Prettier, EditorConfig, `.gitignore` (env files never tracked), `scripts/init-env.mjs`.
  - `packages/shared`: permission catalog (142 codes), 17 role templates, audit events, error codes, real-time naming.
  - `apps/api`: zod-validated config with a **production hardening gate**; request-context (AsyncLocalStorage); pino logging with
    redaction; `AppError` + catalog codes; central error handler; `validate()` / `listQuery()` conventions; helmet/CORS;
    memory/Redis rate-limit stores; Mongo connection + `withTransaction`; base schema conventions; trusted-query helpers
    (needed because `sanitizeFilter` is on); graceful shutdown; health/readiness; OpenAPI 3.1 document.
  - 10 foundation models with documented indexes.
- **Files:** `apps/api/src/{config,core,models.js,container.js,app.js,bootstrap.js,server.js}`, `packages/shared/src/*`.
- **Tests:** `shared` 12; `boot-and-http` 16; `shutdown` 2; `core` unit 31 (config, hashing, tokens, errors, redaction, list query); `cache-ratelimit` unit 12.
- **Known issues:** none open. **Found & fixed by tests:** a test helper issue only (second app in one process shares mongoose's default connection → shutdown tests moved to their own file).
- **Decisions:** ADR-0002, ADR-0005, ADR-0014. Cache/queue misconfiguration without Redis **warns** instead of failing boot (continuity over strictness).

## [2026-10-03 14:20–14:32 IST] Phase 0 — Authentication, RBAC, audit, read endpoints (BL-0.04, 0.05, 0.07, 0.20)

- **Reason:** Identity/RBAC is the second step of the build order and gates every API.
- **Implementation:** scrypt hashing; JWT access + rotating opaque refresh tokens with reuse detection and a 10 s grace; sessions
  in MongoDB; per-request session/user/role loading; lockout; forced password change via _restricted sessions_; web cookie vs
  mobile body transport; pure RBAC engine with scope semantics, `can()` that refuses to run without a target, `scopeFilter()`;
  audit service with deep redaction, append-only model, strict/transactional mode; `/auth/*`, `/roles`, `/permissions`,
  `/audit/logs`; idempotent seed + demo personas.
- **Files:** `apps/api/src/modules/{auth,rbac,audit,roles,permissions,seed,users,organizations,settings}`.
- **Tests:** `auth` 33, `authz` 18, `access` 15, `audit` 8, `seed-and-schema` 14 — first run green; assertions spot-checked for vacuity.
- **Known issues / limitations:** per-request DB reads (ADR-0003 documents the trade-off); locked accounts are distinguishable
  (documented in SECURITY.md §2).
- **Decisions:** ADR-0003, ADR-0004, ADR-0006, ADR-0012. `AUTH_TOKEN_REFRESHED` event was **removed** (routine refresh is not audited — it would flood the trail).

## [2026-10-03 14:32–14:40 IST] Phase 0 — Storage, optional Redis, real-time; live verification (BL-0.08, 0.09, 0.10)

- **Implementation:** `StorageService` + S3/memory providers, magic-byte validation, tenant-prefixed server-built keys; cache and
  rate-limit providers with defined degradation; Socket.IO gateway with permission-gated channels.
- **Design correction during review:** the first gateway joined `org:` rooms from _any_ grant, which would let a patient with an
  org-scoped role receive org-wide broadcasts. Replaced with **channels bound to a permission** (ADR-0009) before any test was written.
- **Defect caught by a test:** signed upload URLs did **not** sign `Content-Type` and the SSE header was signed but not returned to
  clients — a client could have uploaded a different type than validated, or hit `SignatureDoesNotMatch`. Fixed (`signableHeaders`,
  returned headers) and then verified against a real SigV4-validating server.
- **Tests:** `storage` 24, `redis-degraded` 5 (Redis enabled but dead), `realtime` 11, `rate-limit` 2; **live** `redis-live` (3, real Redis 7)
  and `s3-live` (4, Scality CloudServer — MinIO's public image is no longer pulled from Docker Hub).
- **Known issues:** S3 verified against an S3-compatible server, **not AWS S3 itself** (BL-D-20); direct uploads aren't re-verified server-side (BL-D-05); malware scanning is a hook (BL-D-06).

## [2026-10-03 14:40–14:50 IST] Phase 0 — Web foundation and design system; real-browser verification (BL-0.12, 0.13)

- **Implementation:** React 19/JSX/Vite/React Router 7; auth provider; API client with in-memory token + single-flight refresh;
  role-aware shell (sidebar, top bar, notification area with live status, user menu); design tokens (light/dark); form/table/
  modal/toast/error-boundary components; pages for login, forced password change, dashboard, roles, permissions, audit log, sessions.
- **Tests:** 82 (api client 16, navigation 9, components 20, app flows 37). **Environment issues solved:** Node ≥25's experimental
  `localStorage` shadowing jsdom's (`--no-experimental-webstorage` in test workers); jsdom's `AbortSignal` rejected by Node's `Request`
  inside React Router's data router (test-only shim). React's newer hook lint rules (sync `setState` in effects, self-referencing
  callback) led to a cleaner `useApiGet` (derived `loading`) and a ref-based renewal timer.
- **Verified live (browser pane, Vite proxy → API):** anonymous redirect, login, return to requested page, scoped navigation
  (admin vs receptionist), 403 page, audit log shows the real login event, session restore on reload via the HttpOnly cookie,
  "Live updates on" over Socket.IO, sign-out. Direct API calls as the receptionist returned 403 and were audited as `ACCESS_DENIED`.
- **Known issues:** a 401 in the console on cold load is the intentional silent refresh (ADR-0010). No automated browser E2E (BL-D-11).

## [2026-10-03 14:50–15:20 IST] Phase 0 — Flutter application (BL-0.14)

- **Implementation:** Provider + go_router + Dio; `ApiClient` with single-flight refresh; secure token storage; `AuthController`;
  pure `authRedirect`; login, forced password change, home (identity/access/connectivity); theme; reusable widgets;
  `NotificationService` foundation; platform config (Android INTERNET/cleartext/backup, iOS ATS local networking, iOS ≥ 15, minSdk ≥ 23).
- **Defects caught by tests/live run (all fixed, regression tests added):** `HomeScreen` rebuilt with a null user for a frame on
  sign-out; `setState(() => _future = …)` returned a Future (asserts in debug); a `RenderFlex` overflow in the loading card;
  **the app hung on the splash screen when the Keychain was unavailable** (unsigned simulator build) because storage errors were
  uncaught — storage failures now degrade to "no saved session / session for this run"; and a blanket text replacement briefly made
  `_clearStoredToken()` recurse into itself (caught immediately by the test run).
- **Builds/verification:** `flutter analyze` clean; 54 tests; Android debug + release APK (release manifest confirmed: INTERNET,
  cleartext off, backup off); iOS simulator build (needed iOS ≥ 15 for Xcode 27 and an `EXCLUDED_ARCHS=x86_64` workaround for a Flutter-tool
  architecture check — recorded in `ios/Flutter/Debug.xcconfig`); the app **signed in against the live API on an iPhone 17 Pro simulator**.
- **Known issues:** not run on an Android emulator or physical devices; unsigned builds can't use the Keychain (BL-D-19).

## [2026-10-03 15:20–15:55 IST] Phase 0 — Docker, supply-chain scans, deploy scripts, CI/CD (BL-0.15, 0.16)

- **Implementation:** multi-stage non-root API and web (nginx) images; nginx template (CSP, SPA fallback, `/api` + WebSocket proxy);
  dev and production compose files; `deploy.sh` (health + smoke gated, automatic rollback), `rehearse.sh`, `smoke.mjs` (`--edge`/`--auth`);
  GitHub workflows (CI, publish, deploy) + Dependabot + PR template; RBAC-matrix generator and secret scanner.
- **Findings and fixes:** container inherited `LOG_PRETTY=true` from the dev `.env` but `pino-pretty` is (correctly) absent from the
  image → compose now forces JSON logs; Trivy found HIGH vulnerabilities in **npm's bundled packages inside the base image** (removed
  npm/npx/corepack/yarn from the runtime stage → API image 0 fixable HIGH/CRITICAL) and **42** in the pinned nginx/Alpine 3.21 base
  (moved to `nginx-unprivileged:1.29-alpine` + `apk upgrade` → 0); `npm audit` flagged Vitest 3 (dev) → Vitest 5, now 0 total;
  access-log `path` was inconsistent when a request failed before routing → uses `originalUrl` minus query; scrypt memory
  (≈128 MiB per concurrent hash, measured) made the first 768 MB production memory limit too tight → default raised to 1 GB (ADR-0012);
  `deploy.yml` image-tag input validated as a 40-hex SHA before it reaches a remote shell.
- **Verified:** images build and run non-root; full stack smoke through nginx (web cookie flow incl. foreign-Origin refusal); deploy +
  **rollback rehearsal**: healthy release → deliberately crashing release rejected → host restored automatically → smoke passes.
- **Known issues:** workflows have never run on GitHub/AWS (BL-D-20); single-host recreate has a brief interruption (BL-D-16).

## [2026-10-03 15:55–16:16 IST] Phase 0 — Documentation, drift guards, final verification (BL-0.17, 0.18, 0.19)

- **Implementation:** README, ARCHITECTURE, API_CONVENTIONS, SECURITY, DATABASE_GUIDELINES, DEPLOYMENT, ENVIRONMENT, 14 ADRs,
  DECISIONS_PENDING, generated RBAC_MATRIX, PRODUCT_BACKLOG (62 items), this file, PHASE0_REPORT. Drift guards: tests fail if an env
  var, error code, audit event or permission is undocumented, if an ADR lacks status/decision, or if a backlog item lacks required fields;
  CI fails if the RBAC matrix is stale.
- **Tests:** see `docs/PHASE0_REPORT.md` for the final counts and the exact commands.
- **Decisions:** open decisions D1–D19 recorded in `docs/DECISIONS_PENDING.md`.

## [2026-10-03 16:1x–16:16 IST] Phase 0 — MongoDB crash during the final full-suite run: root cause and fix (BL-0.06, 0.18)

- **Symptom:** the final `npm test` started failing mid-run; the dev MongoDB container had exited (code 133).
- **Root cause (from the mongod log):** `TooManyFilesOpen … errno 24`. The container runtime's `nofile` limit was **1024**; mongod keeps one
  file per collection/index open and the suite creates a database per test file (plus leftovers from earlier interrupted runs).
  Not an application defect, but a genuine operational requirement the project had not stated.
- **Fix:** `ulimits.nofile = 64000` on the dev compose Mongo service and `--ulimit nofile=64000:64000` on the CI Mongo container; new
  `npm run test:cleanup -w apps/api` to drop stale `hospital_erp_test_*` databases; requirement documented in
  `docs/DATABASE_GUIDELINES.md` §5. (The first version of the cleanup script imported the `mongodb` driver directly although it is only a
  transitive dependency; rewritten on Mongoose before commit.)
- **Verified:** full suite after the fix — shared 12/12, API 206 passed + 4 live-S3 skipped, web 82/82 — Mongo stable; Flutter 54/54;
  `test:unit` passes with no database reachable (API 89, shared 12, web 82).
- **Final state:** lint, Prettier, secret scan (283 files), generated-docs check, `npm audit` (0), Flutter analyze all clean.

## [2026-10-03 16:25–16:32 IST] Repository Structure Migration (technical architecture — BL-1.01, ADR-0015)

- **Reason:** the `apps/*` layout did not express how the project is maintained: three clearly separated application codebases
  (backend, web frontend, mobile app) with the repository root reserved for project-level control.
- **Old structure → new structure:** `apps/api → Backend/` (its `test/ → tests/`) · `apps/web → Frontend/Web/` · `apps/mobile → App/` ·
  `packages/shared`, `docs/`, `infrastructure/`, `scripts/` unchanged · `apps/` removed. New: `scripts/check-structure.mjs`
  (`npm run check:structure`), ADR-0015 (supersedes the directory layout of ADR-0001), a root `tests/` area for cross-application checks.
- **Method:** inventory of every referencing file (28) and a 283-file baseline; `mv` (no copies, no duplicates); dependency/build output
  deleted first (it embeds absolute/symlinked paths) and regenerated; references rewritten by script, then reviewed by hand
  (Dockerfiles, compose, CI/publish/Dependabot, ESLint/Prettier/Docker ignores, `.env` relative path in Backend scripts, docs-test repo-root depth).
- **Affected applications:** Backend (also package renamed `@hospital-erp/backend`), Frontend/Web, App (Flutter package name `hospital_erp_mobile` kept).
  **Affected tooling:** root `package.json` (workspaces `Backend`, `Frontend/Web`, `packages/shared`; new delegating scripts `test:backend`,
  `test:web`, `test:app`, `lint:app`, `docker:build`, `validate`, `check:structure`), Dockerfiles (still built with the repo root as context),
  compose, CI, deploy/rehearsal scripts, ESLint, Prettier, Dependabot, `.gitignore`, `.dockerignore` (Backend tests no longer shipped in the image).
- **Defect caught during verification:** after renaming `test/` to `tests/`, the Backend npm scripts still globbed `test/**` and **ran 0 tests**
  (silently green). Fixed; the full suite then ran 206 passed as before. (Lesson: the structure guard now also exists, and a "0 tests" run must be treated as failure.)
- **Tests performed (all from the new locations):** Backend 206 passed + 4 live-S3 skipped (with live Redis) · Frontend/Web 82 passed + production build ·
  shared 12 · Flutter 54 passed + `flutter analyze` clean + Android debug APK built · both Docker images built, non-root (1000/101) ·
  deploy + rollback rehearsal passed · `npm run validate` (lint, structure, generated docs, secret scan, `npm audit` = 0) passed ·
  file comparison: 283 before / 283 after, no missing files (only `Podfile.lock`, deliberately regenerated, and the new guard).
- **Known issues:** historical documents (this file, the Phase 0 report snapshot, ADR-0001) intentionally still mention `apps/*`; the guard allow-lists them.
  `Podfile.lock` was regenerated by `pod install` (needs a UTF-8 locale). iOS simulator build not re-run after the move (Android was).
- **Status:** migration complete and verified. Phase 1 starts below.

## [2026-10-03 16:35–21:40 IST] Phase 1 — Start, architecture decisions and backend implementation (BL-1.02 – BL-1.13, 1.15, 1.16)

_Times are recorded retrospectively from the working session (as for Phase 0)._

- **Reason:** administrators must configure the hospital through the application, not by editing MongoDB. Phase 0 (authentication,
  RBAC engine, audit, validation, error framework, Redis/S3/Socket.IO, Docker, CI) was **reused, not rebuilt**.
- **Architectural decisions (ADR-0016, 0017, 0018):** hierarchy Organization → Facility → Department with units/services deliberately
  deferred; user (authentication identity) vs optional staff profile (operational identity); scoped assignments in canonical form
  (a department scope names exactly one facility; platform scope must be explicit); a user's **footprint** denormalised into
  `users.scopeIndex` for index-backed visibility; authority rules — _visible_ vs _manageable_ (whole footprint), no self-modification,
  **anti-escalation delegation** (restricted = administrative domains + `*.export`), immutable system roles, last-platform-admin
  survival, platform-only organization creation; master-data conventions (allow-listed PATCH, status lifecycle, immutable codes and
  parents, uniqueness by index, bounded server-side lists with token-prefix search); typed settings registry.
- **Implementation:** shared contracts (permissions enforced now, audit events); `modules/master-data`, `modules/rbac/{footprint,delegation,guards,scope-filter}`,
  `core/db/searchable`; organization, facility, department, role, user, session, settings, permission and admin-overview services
  and routes (`/api/v1/organizations|facilities|departments|users|roles|permissions|sessions|settings|admin`); extended models
  (staff profile, `scopeIndex`, `searchTokens`, administrative lock, facility-level settings); idempotent demo seed (1 organization,
  2 facilities, 13 departments, 8 synthetic personas); OpenAPI for every endpoint (a test fails on an undocumented route).
- **Changes to Phase 0 foundations (each justified, tested):** authentication now refuses members of an inactive organization and
  honours the administrative lock; `AuthService.revokeSessions` for administrators; the read-only Phase 0 role routes were
  replaced by the full role administration (two Phase 0 assertions that encoded the read-only behaviour and the documentation
  lists were updated); `settings` gained a facility override; timezone validation uses `Intl.DateTimeFormat` because
  `Intl.supportedValuesOf('timeZone')` omits common zones such as `Asia/Kolkata` (it lists only `Asia/Calcutta`).
- **Discovered requirements:** BL-D-26 (units/services), BL-D-27 (invitations), BL-D-28 (own-placement reads), BL-D-29 (session list bound),
  BL-D-30 (patient role), BL-D-31 (per-organization security policy), BL-D-32 (assignable-scope endpoint). Decisions D20–D29 recorded.
- **Tests at this point:** Backend 240 (unit + the Phase 0 integration suites), no failures.

## [2026-10-03 21:41–21:56 IST] Phase 1 — API integration tests and the defects they exposed (BL-1.17)

- **Implementation:** four integration suites (organization/facility/department, users + sessions, roles/permissions/settings/overview,
  end-to-end workflow + seed) and a static query-safety unit suite: **82 new tests** covering CRUD, validation, mass assignment,
  pagination/filter/sort bounds, organization/facility/department isolation, privilege escalation (assign, create, edit, clone, delete),
  self-modification, last platform administrator, reserved roles, credential handling, session administration and audit content.
- **Defects found and fixed (all by these tests):**
  1. **Scoped list endpoints failed with 422 for every scoped caller** — the facility and department list services looked up parent
     names with a hand-written `{$in: …}`; with `sanitizeFilter` that becomes `{$eq: {$in: …}}` and Mongoose throws a cast error.
     The same mistake existed in the "last platform administrator" guard (`$ne`, `$elemMatch`) — so the guard would have failed
     instead of answering 409. Fixed with the trusted helpers (`inList`, `ne`, new `elemMatch`); **a unit test now forbids
     hand-written operators anywhere in `Backend/src`** (regression guard for the whole class).
  2. **Facility administrators could not create users at all** — the organization pre-check asked for coverage of the whole
     organization, which a facility-scoped grant never has by design (ADR-0004). Replaced by `holdsInOrganization` (holds the
     permission anywhere inside that organization); the precise placement is still checked element by element afterwards.
  3. **The admin overview showed zeros for scoped administrators** — `aggregate()` does not cast string ids, so scope filters
     matched nothing inside pipelines. Counts now use `countDocuments`; a unit test forbids pipelines built from scope filters.
  4. User detail returned only ids for the staff placement → now names the facility and department (OpenAPI updated).
- **Security findings:** none open after the fixes; isolation, escalation and reserved-role tests all green (see `docs/SECURITY.md` Phase 1 review).
- **Tests:** Backend **322** (315 pass, 7 live-S3/Redis skipped without those services), 0 failures.

## [2026-10-03 21:56–22:02 IST] Phase 1 — Web administration application (BL-1.14)

- **Implementation:** `features/admin` + `features/rbac`: overview, organization, facilities, departments, users (+ detail with role
  assignments, scope picker, sessions), roles (+ detail, catalog permission picker, clone), permissions (+ holders), sessions, settings;
  design-system additions (`TextAreaField`, `CheckboxField`, layout utilities); API client gained `PATCH`/`PUT`; forms now map
  field-level 409 conflicts as well as 422 validation; navigation extended and permission-gated; temporary passwords shown once.
- **Design points:** web and API share the permission catalog (`@hospital-erp/shared`) — no second definition; the picker disables
  administrative permissions the administrator does not hold; the scope picker hides levels the administrator cannot grant (UX only);
  every list is server-side; unauthorized routes show 403 without calling the API; API 403s surface inside the action dialog.
- **Tests:** web **132** (50 new + 3 Phase 0 expectations updated for the new navigation and the role page), production build green.

## [2026-10-03 22:02–22:09 IST] Phase 1 — Verification gates and real-browser end-to-end (BL-1.17)

- **End-to-end in a real browser** (API + Vite dev server against a throwaway database, dropped afterwards): admin signs in →
  overview shows scoped counts → creates facility "E2E Clinic" → creates department "Pediatrics" → creates custom role from the
  picker → creates a user (one-time temporary password) with the role at facility scope → narrows the assignment to the department →
  signs out → the user signs in, is forced to change the password, sees only Admin overview + Departments, and the Departments list
  contains **only Pediatrics (1 of 14)** → server checks from that session: own department **200**; sibling department and another
  organization's department **404**; another organization's facility/organization, user list, facility list, roles, settings,
  create/edit department, create user in another organization **403** → admin signs back in; the audit log shows `FACILITY_CREATED`,
  `DEPARTMENT_CREATED`, `ROLE_CREATED`, `USER_CREATED`, `USER_ROLE_ASSIGNED`, `USER_SCOPE_CHANGED` (actor = admin) and nine
  `ACCESS_DENIED` (actor = the restricted user). The restricted user's admin overview exposes only its department count.
- **Gates:** Backend 322 · web 132 + build · shared 13 · Flutter 54 + `flutter analyze` clean · `npm run validate` (ESLint, Prettier,
  structure guard, RBAC matrix, secret scan: 333 files clean, `npm audit`: 0) · both Docker images build and run non-root (uid 1000 / 101) ·
  deploy + **rollback rehearsal** passed with the Phase 1 images.
- **Known issues:** see `docs/PHASE1_REPORT.md` §18 (department-scoped users cannot read their facility; session list bound; manual
  credential hand-over; the 7 live-service tests were skipped locally; CI/CD still unverified on real GitHub/AWS — BL-D-20).

## [2026-10-03 22:09–22:20 IST] Phase 1 — Documentation, backlog and completion (BL-1.00)

- Updated `ARCHITECTURE.md`, `DATABASE_GUIDELINES.md`, `SECURITY.md` (Phase 1 review), `DECISIONS_PENDING.md` (D20–D29), `README.md`,
  `PRODUCT_BACKLOG.md` (BL-1.00 → Done, BL-1.01 – BL-1.17, BL-D-26 – BL-D-32), regenerated `RBAC_MATRIX.md`; added ADR-0016/0017/0018
  and `docs/PHASE1_REPORT.md`. Drift guards (docs/OpenAPI/backlog/structure) pass. Phase 2 was **not** started.

## [2026-10-03 22:25–23:00 IST] Phase 2 — Start, inspection and architecture decisions (BL-2.01 – BL-2.10)

- **Scope read:** the Phase 2 prompt (patient core & registration). Hard limits kept: no Phase 3/OPD/EMR, no Redis caching or Socket.IO for
  patients, no hard delete, role templates **not** changed (proposal recorded as D30), Phase 1's 404-invisible / 403-forbidden rule kept (D32).
- **Decisions (ADR-0019 – ADR-0024):** organization-wide MRN from an atomic counter; DOB + precision with computed age; controlled genders and
  identifier types from settings; facility _association_ instead of facility ownership; any-association read, whole-footprint archive/merge;
  deterministic explainable duplicate scoring with scope-safe disclosure; raw-body document upload through the Phase 0 storage framework;
  append-only registry-driven timeline; non-destructive merge in one transaction with a participant registry; patient self-access through
  `/me/patient*` with a two-sided `users.patientId` ⇄ `patients.userId` link.
- **Implementation:** `modules/patients/*` (rules, duplicate scoring, model, DTOs, schemas, service, timeline, documents, merge, self-access,
  routes), `modules/numbering` (counters), shared vocabulary/permissions/audit events (10 permissions activated, 14 `PATIENT_*` events), settings
  (`patient.mrn_format`, `patient.gender_options`, `patient.identifier_types`), delegation helpers (`holdsInOrganization/holdsInFacility`),
  `requireJson({exempt})` for the one raw-body route, three patient rate limiters, seed (10 synthetic patients, `records@`, `patient001@`),
  OpenAPI (`openapi-patients.js`).
- **Defects found by the new tests and fixed:**
  1. **Phase 0 defect — storage audit rows were silently lost.** `StorageService` used the full object key (up to 144 chars) as the audit
     `target.id` (limit 64), so `FILE_UPLOADED` / `FILE_ACCESSED` rows failed validation (audit is fail-open, so nothing surfaced) and the
     filename appeared in the error log. Fixed with `fileAuditId` (UUID segment); regression tests added in `storage.test.js` and the
     document suite. No document file was ever stored in production — only tests were affected.
  2. **Multikey unique-index collision.** A unique index over `identifiers.key` indexed `null` for any patient whose identifiers were all
     non-unique, so the second such patient was rejected. Replaced by a flat `uniqueKeys` array with a **partial** unique index; queries and
     the duplicate-key error mapping updated; a test covers two patients with only non-unique identifiers.
  3. A department-scoped registrar got 404 on their own facility → `holdsInFacility` plus inference of the sole department.
  4. Hand-written `$in` in a test tripped the "no hand-written operators" guard → `inList`; the guard now ignores `partialFilterExpression`.
- **Tests at this point:** Backend 416 (409 pass, 7 live-service skipped), 0 failures.

## [2026-10-03 23:00–23:20 IST] Phase 2 — Web and Flutter (BL-2.11, BL-2.12)

- **Web:** `features/patients` — list/search, registration with the duplicate review screen, workspace with seven tabs, edit, merge page;
  API client gained raw-body upload; `Form` gained path mapping for nested API errors; navigation and routes permission-gated; fake API
  taught to pass non-string bodies through. **161** web tests, production build green.
- **Flutter:** `features/patient` (models, `PatientRepository` with only `/me` endpoints, profile screen, `UrlOpener` abstraction over
  `url_launcher`), `/profile` route, "My profile" entry for patients. **67** Flutter tests, `flutter analyze` clean.
- **Test-writing mistakes corrected** (not product defects): ambiguous label/text queries (`Deactivate` appears several times; text split by
  `·`), a survivor name present in the header, duplicate DEMO-000001 text, a File body parsed as JSON in the fake API.

## [2026-10-03 23:20–23:40 IST] Phase 2 — Real-browser end-to-end and restricted-user checks (BL-2.15)

- **Environment:** API + Vite against a throwaway database; object storage = an S3-compatible server (`zenko/cloudserver`; the MinIO images
  referenced by the compose `s3` profile could not be pulled here — BL-D-38). Everything dropped/removed afterwards.
- **Records officer (browser):** list shows 10 seeded patients with masked mobiles → registered "Neha Chavhan" with the mobile and DOB of
  two existing patients → review screen listed both as **strong** matches with reasons ("same mobile · same DOB · same name"), nothing saved →
  acknowledged with a reason → created `DEMO-000011` → added an emergency contact → uploaded a PDF → **View** produced a signed URL; with curl
  the signed URL returned 200 and the PDF, the same URL **without** the signature returned **403** → Timeline lists registration, contact,
  document → Access & audit lists `PATIENT_CREATED`, `PATIENT_VIEWED`, `PATIENT_CONTACT_CREATED`, `PATIENT_DOCUMENT_UPLOADED`,
  `PATIENT_DOCUMENT_ACCESSED` (actor = the officer).
- **Restricted user (`reception@`, browser + API):** sees 7 Main Campus patients only; the North patient is **404**; the workspace has no
  Documents / Medical-edit / Access & audit tabs and no Merge; API: documents 403, merge preview 403, archive 403 (+ `ACCESS_DENIED`),
  deactivate allowed (needs only `patient.update`).
- **Patient identity (mobile client type):** login 200; `/me/patient` returns the linked patient only; `/patients` 403; admin route 404.
- **Note:** the first attempt used the demo password from an earlier E2E database; that credential could not be recovered (the lookup was
  blocked by the session's permission rules and was not pursued), so a fresh throwaway database was seeded with a newly generated password.
- The iOS Simulator run was not performed (covered by Flutter widget tests; a device/simulator pass remains BL-D-19).

## [2026-10-04, start time not logged] Phase 3 — Start, inspection of an unlogged draft, and architecture decisions (BL-3.01 – BL-3.19)

- **Scope read:** the Phase 3 prompt (appointments, provider schedules, OPD/walk-in, queue with real-time signals, encounter, doctor workspace,
  vitals, diagnoses, prescription foundation, clinical-order foundation, timeline integration, patient mobile appointments, notification
  foundation). Hard limits kept: the `Backend/`, `Frontend/Web/`, `App/` layout (no `apps/*`), no pharmacy/lab/billing/IPD, no clinical
  decision support, no Phase 4.
- **Found on arrival:** modules named `appointments`, `scheduling`, `opd`, `encounters`, `clinical`, `notifications` and a partial set of
  shared contracts already existed in the working tree. They were roughly 18 hours old and **had never been logged in this history**. They
  were treated as an **unverified draft**: every file was read, the baseline suites were run first, and anything kept was brought under the new
  tests; nothing was assumed to work. (Phase 3 timestamps in the backlog are therefore approximate.)
- **Decisions (ADR-0025 – ADR-0030):** weekly patterns with slots computed on demand and a per-provider-day transactional lock; one-transaction
  check-in/walk-in with a server-ordered queue, atomic call-next and signals-only real-time; an embedded consultation draft with optimistic
  revisions (no silent overwrite); a clinical foundation with its own permissions, immutable vitals, one draft prescription per visit and no
  interpretation anywhere; timeline and merge participation; an in-app notification inbox with a provider registry.
- **Role templates were changed** (unlike Phase 2) so that the new permissions belong to someone — reception has no clinical access; recorded as
  D43. Decisions D42 – D52 recorded in `DECISIONS_PENDING.md`.

## [2026-10-04, ~morning–afternoon, times not logged] Phase 3 — Backend implementation and defects found by the new tests

- **Implementation:** shared vocabulary/transition tables, audit events (42 new `SCHEDULE_*`, `APPOINTMENT_*`, `OPD_*`, `QUEUE_*`, `ENCOUNTER_*`,
  `CONSULTATION_SAVED`, `CLINICAL_*`, `VITALS_*`, `DIAGNOSIS_*`, `PRESCRIPTION_*` events), 27 permissions activated (+ `self.appointment.read`), counter `nextNumber` /
  `acquireLock`, the `modules/scheduling|appointments|opd|encounters|clinical|notifications` modules, OpenAPI (`openapi-clinical.js`), seed
  (second doctor, schedules).
- **Defects found and fixed (all by tests or live use, none in a release):**
  1. A hand-written `$lte/$gt` in the provider-free check was neutralised by `sanitizeFilter` and surfaced as a 422 cast error → trusted helpers
     `lte`/`gt` (and `lte` added).
  2. Department-scoped users got 403 on the queue board and summary (facility-level `can`) → `placement.facilityContext` (visibility via
     `holdsInFacility`, data narrowed by `scopeFilter`).
  3. Call-next's "provider occupied" lock missed patients claimed from the pool → the called entry now carries `providerId`.
  4. The DTO offered `check_in` for a future-dated appointment → today-only.
  5. **`zonedToUtc` resolved a nonexistent DST-gap wall time an hour early**, producing two slots at the same instant → rewritten (valid
     candidates before/after the transition, first occurrence for ambiguous times, forward for gaps); slot generation skips nonexistent times;
     unit tests for spring-forward and fall-back.
- **Test-writing mistakes corrected (not product defects):** helper left earlier visits open and tripped the one-consultation rule; an immutable
  `checkedInAt` was "updated" through the model; a second `startTestApp` in one process corrupted mongoose (replaced by a gateway unit check);
  merged-patient booking expects 409 not 404; `patients/:id/facilities` returns 201; five Phase 2 tests encoded Phase-2-only vocabulary and
  were updated deliberately (`future_module` participant, timeline registry, patient DTO).
- **Concurrency verified:** 20 concurrent bookings of one slot → 1; double check-in; two doctors calling next get distinct patients; start vs
  cancel race stays consistent; duplicate draft prescription; stale consultation saves.

## [2026-10-04, times not logged] Phase 3 — Web application, Flutter and real-browser end-to-end (BL-3.03, BL-3.06, BL-3.08, BL-3.15, BL-3.19)

- **Web:** clinical design-system components, realtime subscriptions, server-backed notification bell; appointments (list, calendar, wizard,
  detail), schedules (+ blocks), OPD front desk and walk-in, queue board, doctor workspace, visit workspace (consultation, vitals, diagnosis,
  prescription, notes, orders), clinical overview, print sheet. Lint rules (strict `set-state-in-effect`, `purity`) satisfied (`useId` instead of
  `Math.random` in render).
- **Flutter:** `features/appointments` (tabs, detail, skeletons, pull-to-refresh, pagination, next-appointment card). Tests found two real
  defects: `setState(() => _future = …)` returned a Future (the retry button crashed) and the status chip overflowed at large text size;
  both fixed. 85 tests, analysis clean; built and exercised on the iOS Simulator against the live API.
- **Real-browser run** (throwaway database, generated password, built-in browser + API): administrator added a session; reception
  confirmed and checked in an appointment; an API-created walk-in appeared on the open queue board in priority order **without a refresh**; the
  doctor consulted (autosave "Unsaved → All changes saved"), recorded vitals (implausible value refused at the keyboard), wrote a
  prescription. Timeline, audit and access boundaries were then checked through the API.
- **Defects found in the browser and fixed:** consultation text did not come back after a reload (the draft hook initialised before the load →
  the workspace now loads first and mounts the editor); the server's empty draft overwrote the local blank prescription row; "At a glance"
  stayed stale after an action; the calendar's default 8–18 window hid evening bookings and 15-minute blocks overlapped (the grid now fits its
  content and sizes the hour to the shortest booking); the walk-in summary said "Department: Selected".
- **Evidence from the run:** audit rows contained no clinical text; reception saw operational timeline events only; a nurse saw vitals and the
  prescription but not the diagnosis; a North-facility administrator received 404/403; a patient saw only their own appointments.
- **Simulator note:** the `text` input action lagged and swallowed characters (known quirk) → paste/wait workaround.

## [2026-10-04 20:00–20:50 IST] Phase 3 — Web tests, documentation, validation, rehearsal (BL-3.18, BL-3.19)

- **Web tests:** `design-system/clinical.test.jsx` (28) and `features/phase3.test.jsx` (36): booking wizard (validation, `slot_taken`
  recovery, permission gate), appointments list (URL filters, hints, check-in token, cancel needs a reason), walk-in conflict, queue board
  (server order, real-time refetch, permission-based actions, priority/cancel reasons, empty/error), doctor workspace, consultation (save with
  revision, autosave, conflict banner → load latest, read-only, completion guard, unsaved-changes blocker), vitals, prescription, diagnosis,
  schedules, route and navigation gating, server-backed bell, print sheet, clinical overview. Web total **229**.
- **Test-side corrections:** five assertions guessed the display strings (`en-US` date format, auto-selected single department, repeated
  "Completed today"/"3" texts) → matched to the real UI; the nurse test used a role without `queue.manage` (the system template has it) →
  split into a nurse and a read-only observer. One pre-existing Phase 1 web test (`admin overview`) was **flaky** (it waited on a word that
  also appears in the navigation) → now waits for the summary.
- **Visual QA:** nurse (vitals + prescription only), phone (375) and tablet (768) widths. Found and fixed: on a phone the queue-card token took a
  third of the width and wrapped patient names → token now stacks above. Noted (BL-D-49): on a phone the queue filters sit above the list.
- **Documentation:** ADR-0025 – ADR-0030, `ARCHITECTURE.md` (§9, §10, §11, §15), `DATABASE_GUIDELINES.md` (Phase 3 collections, locks),
  `SECURITY.md` (42 new audit events, clinical records, Phase 3 review C1–C15), `API_CONVENTIONS.md` §9, `DECISIONS_PENDING.md` (D42 – D52),
  `PRODUCT_BACKLOG.md` (BL-3.xx done, BL-D-40 – BL-D-49), regenerated `RBAC_MATRIX.md`, `PHASE3_REPORT.md`.
- **Validation:** `npm run validate` green (lint, prettier, structure, RBAC matrix, secret scan, `npm audit` 0). Backend run: 525 tests —
  517 passed, 7 skipped (live Redis/S3), **1 failed**: the Phase 1 seed test counted 10 demo users and Phase 3 adds a second doctor → updated to 11
  deliberately. Docker images built; deploy + automatic-rollback rehearsal passed.
- Phase 4 was **not** started.

## [2026-10-07 14:00–15:10 IST] Cross-cutting — Performance, responsiveness and resilience hardening (BL-D-50, BL-D-44)

- **Reason:** make the app feel fast and predictable without changing its design or workflows. Audit first, measure, then change only what the
  evidence supported.
- **Baseline findings (confirmed):** `useApiGet` had no cache — every mount/reload fell back to a skeleton and refetched (back-navigation to Patients
  = skeleton + 2 requests, including the unchanging form-options lookup); no de-duplication; a failing refresh replaced good content with an error;
  no request timeout; main script 551 kB raw / 165 kB gzip and served uncompressed by nginx; two 30 s polls kept running in hidden tabs; the
  dark-theme danger button/badge used white on #f97066 (2.8:1). Backend: board/summary 6–19 DB commands per call but 5–11 ms at 250 patients
  (not a latency problem); the board payload is 229 kB for 250 entries. Flutter: already solid (timeouts, single-flight refresh, keep-alive tabs,
  stale-on-failure feeds); missing read retry and resume refresh.
- **Implementation:** web read cache + hook (ADR-0031), API-client timeouts/in-flight write collapse/events, `usePolling`, route-level chunks for
  administration and patients, lazy `socket.io-client`, chunk preloading, navigation progress bar, `keepPrevious` + dimmed rows on list paging/filter
  changes, reference-data freshness windows, press feedback / 44 px touch targets / `touch-action`, contrast fix, nginx gzip (assets + API JSON, not
  `/auth`), OPD summary counts in parallel (no waterfall), Flutter bounded read retry + `TIMEOUT`, `PagedFeed.refreshIfStale` + `ResumeRefresh`,
  home card keeps content while refreshing.
- **Evidence:** main chunk 551.5 → 367.6 kB raw (165.5 → 118.2 kB gzip); on the wire 551 kB → 119 kB (verified in the runtime nginx image); a
  250-row JSON body 32.7 → 2.2 kB. Real browser against a throwaway database with +600 ms latency: back-navigation to Patients showed 0 rows and
  30 skeletons at 60 ms before, 7 rows and 0 skeletons after; requests per revisit 2 → 1. Summary endpoint p50 6.2 → 5.7 ms (small; kept because
  it is free). Search changes keep the old rows, dimmed and `aria-busy`, until the result arrives.
- **Tests:** web 229 → 259 (cache, hook, client timeouts/write collapse, polling; two tests that encoded the old no-cache behaviour were updated, one
  new test asserts a failed refresh keeps the board); Flutter 85 → 91; backend 525 (518 pass, 7 skipped — live Redis/S3, 0 fail); `npm run validate`
  green (0 vulnerabilities).
- **Decisions:** single-record paths (`…/<id>`) wait for fresh data on mount because they feed editors; mutations are never retried; no database,
  API-contract or dependency change.
- **Known issues / not done:** no persistent offline cache and no on-screen "saved data" indicator yet (BL-D-53); source maps are still published
  (BL-D-51); board payload unchanged (BL-D-52); no Android or low-end-device pass, no automated screen-reader pass, text scaling checked only through the
  existing Flutter widget tests; the nginx change was verified on a local container, not in the AWS rehearsal (BL-D-20).

## [2026-10-07 14:50–15:45 IST] Phase 3 — completion pass against the full brief (BL-D-47, BL-D-49)

- **Reason:** the user asked how much of Phase 3 was done and to finish the rest. `docs/PHASE3_REPORT.md` and the code were checked against the brief's
  Definition of Done; all 24 permissions, the domain modules, web screens, Flutter screens, ADRs and docs were present. Gaps: a broken `test:e2e`
  script (it pointed at `tests/e2e/run.mjs`, which never existed), no single automated cross-role journey, diagnosis/prescription card markup duplicated
  across pages (brief §33), visual QA that skipped long names and several widths, no Android build.
- **Implementation:** `Backend/tests/e2e/phase3-journey.test.js` (+ `test:e2e` scripts); `DiagnosisCard` / `PrescriptionCard` / `PrescriptionPrintLink`
  in `design-system/clinical/ClinicalCards.jsx`; responsive/CSS fixes below; Android APK builds and an emulator run.
- **Defects found (all by the new visual-QA probe or screenshots, none in a release) and fixed:** the `.stack` grid's implicit `auto` column grew to the
  width of any wide table, so patients, OPD desk, appointments, visits and schedules overflowed a 320 px phone by 33–411 px (`minmax(0,1fr)`); the
  visually-hidden header text inside tables was positioned against the viewport and widened the page (`.table-wrap` is now `position: relative`); grids
  with `minmax(16–20rem, 1fr)` exceeded a phone's width (`min(100%, …)`); the visit workspace tab bar and the prescription sheet overflowed a phone;
  the queue's department filter was a 13-row list that pushed the queue below the fold under 1120 px (select on narrow screens, scrolling list on wide);
  on a phone the visit workspace showed "This visit" before the editor (now after it); stat tiles clipped "appointments"; sidebar phase badges wrapped.
- **Evidence:** overflow probe (every element's right edge vs the viewport, ignoring content inside scroll containers) over 11 reception routes and 9 doctor
  views at 320/375/768/1024/1440 px: zero overflow after the fixes (before: 5 routes at 320, 2 views at 320/375). Android: debug and release APK built;
  the debug build installed on an Android 15 (arm64, Pixel 7 profile) emulator and signed in as the demo patient against the live API; the home screen and
  the appointments tabs rendered, and with the network unreachable the sign-in showed the friendly message. Journey test: passes.
- **Tests:** web 259, Flutter 91 (analysis clean), backend **526 (519 pass, 7 skipped live Redis/S3, 0 fail)** including the new journey, `npm run validate` green.
- **Known issues / not done:** no physical-device run; the emulator had no route to `10.0.2.2` (used `adb reverse`); the release APK is debug-signed;
  appointment data states were not re-checked on Android (widget tests and the earlier iOS run cover them); the browser pass remains manual (the
  automated journey is API + socket level); no screen-reader or 120/150 % text-scale pass; the Phase 3 rehearsal was not repeated after the nginx change.
