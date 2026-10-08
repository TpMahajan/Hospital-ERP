# Architecture

The single description of how the Hospital ERP is put together. Product intent lives in
`Project Context.md`, `Tech Stack.md` and `Pages and Modules.md` (source-of-truth documents, unchanged); this file
describes what is **built** and _why_. Decisions with trade-offs are recorded as ADRs in `docs/adr/`.

## 1. Shape of the system

A **modular monolith** with three clients — deliberately not microservices (Project Context §19, Development Plan
cross-phase rules): modular boundaries first, extraction only when a documented need appears.

```
 ┌────────────┐   ┌─────────────┐
 │  Web (SPA) │   │ Flutter app │          Browser: access token in memory, refresh = HttpOnly cookie
 │ React/JSX  │   │ iOS+Android │          Mobile : access token in memory, refresh = Keychain/Keystore
 └─────┬──────┘   └──────┬──────┘
       │ same origin     │ HTTPS
       │ (/api, /socket.io proxied by nginx / Vite)
 ┌─────▼─────────────────▼───────┐        ┌──────────────────────────────────────────┐
 │  Load balancer (TLS, HSTS)    │        │  Managed MongoDB   (system of record)    │
 └─────┬─────────────────────────┘        │  AWS S3            (files; metadata in   │
 ┌─────▼──────┐  ┌────────────────┐       │                     Mongo)               │
 │ nginx (web)│─►│  API (Node.js) │──────►│  Redis  (OPTIONAL: cache, shared rate    │
 │ static SPA │  │  REST + Socket │       │          limits; product works without) │
 └────────────┘  │  .IO           │       └──────────────────────────────────────────┘
                 └────────────────┘
```

Not built (and why): no `Worker` application — there are no background jobs until notifications/reports (Phase 12–13);
no `packages/ui` / `packages/config` / `packages/validation` — the design system lives with its only consumer
(`Frontend/Web`), lint/format config is root-level, validation schemas live with their endpoints. See ADR-0001.

## 2. Repository layout

Three independent application boundaries at the root, plus project-level control areas (ADR-0015):

```
Hospital ERP/
├─ Backend/                   Node.js (ESM, JavaScript) — REST + Socket.IO          (npm project)
│  ├─ src/
│  │  ├─ config/              env schema (zod) + production hardening gate
│  │  ├─ core/                cross-cutting infrastructure (no business rules)
│  │  │  ├─ http/             request context (AsyncLocalStorage), middleware, error handler, response, validate
│  │  │  ├─ errors/           AppError + catalog-backed codes
│  │  │  ├─ logging/          pino + redaction
│  │  │  ├─ security/         helmet/CORS, rate limiter (memory|redis), redaction
│  │  │  ├─ db/               connection, transactions, base schema, trusted-query helpers
│  │  │  ├─ cache/            CacheProvider (disabled|redis), CacheService (namespaced, classified)
│  │  │  ├─ storage/          provider (S3|memory), validation, key builder, StorageService
│  │  │  ├─ realtime/         Socket.IO gateway (auth, channels, rooms)
│  │  │  └─ crypto/           password hashing (scrypt), token hashing
│  │  ├─ modules/             one folder per business domain (routes → service → model)
│  │  ├─ container.js         composition root (the only place collaborators are wired)
│  │  ├─ app.js               Express app factory        bootstrap.js  lifecycle + graceful shutdown
│  │  └─ docs/openapi.js      OpenAPI 3.1 description    scripts/      seed, index sync
│  ├─ tests/                  unit/ + integration/ (real MongoDB, real HTTP, real sockets)
│  └─ Dockerfile
├─ Frontend/
│  └─ Web/                    React 19 + JavaScript + JSX, Vite, React Router        (npm project)
│     ├─ src/                 app/ config/ lib/ features/ layout/ design-system/ test/
│     └─ Dockerfile
├─ App/                       Flutter (iOS + Android): lib/ test/ ios/ android/ pubspec.yaml
├─ packages/shared/           contracts used by Backend AND Frontend: permission catalog, role templates,
│                             audit events, error codes, real-time names (not an application)
├─ docs/                      this folder (+ adr/)
├─ infrastructure/            docker/ (nginx template) · deploy/ (prod compose, deploy.sh, rehearsal)
├─ scripts/                   init-env, smoke, secret scan, structure guard, RBAC-matrix generator
├─ tests/                     cross-application end-to-end checks (run against a live stack)
├─ docker-compose.yml         development dependencies (Mongo, optional Redis/MinIO) and a full-stack profile
├─ package.json               project-level orchestration ONLY (delegates to the applications)
└─ .github/                   CI, publish, deploy workflows; Dependabot; PR template
```

The root `package.json` contains no application code: it declares npm workspaces (`Backend`, `Frontend/Web`,
`packages/shared`) so the shared contracts resolve for both applications, and offers delegating commands
(`npm test`, `npm run test:backend`, `npm run test:web`, `npm run test:app`, `npm run lint`, `npm run build`,
`npm run docker:build`, `npm run validate`). Each application is also runnable on its own after a root `npm ci`
(`cd Backend && npm test`, `cd Frontend/Web && npm test`, `cd App && flutter test`).
`npm run check:structure` (also in `validate`) fails if an active file still references the retired `apps/*` paths.

`packages/shared` is the single source of truth for anything both API and clients must agree on — so the
permission catalog, audit vocabulary and error codes cannot diverge between them. The Flutter app mirrors the error
codes by hand (documented, same names).

## 3. Backend layering

Per Project Context §9 / Tech Stack §6:

```
HTTP route ─► authenticate ─► requirePermission ─► validate ─► handler ─► service ─► repository/model ─► MongoDB
                                                                        └──► cross-cutting: audit · storage · cache · realtime · logging
```

- **Routes/handlers** translate HTTP ⇄ service calls and nothing else. **Services** own business rules and are the
  unit that gets audited. **Repositories/models** are the only code that touches MongoDB. Phase 1 applies this shape in
  full to the identity and organization modules:

  | Module          | Owns                                                                  | Notable collaborators                         |
  | --------------- | --------------------------------------------------------------------- | --------------------------------------------- |
  | `organizations` | organizations, facilities, departments (models); organization service | `master-data`, `rbac/guards`                  |
  | `facilities`    | facility service + routes                                             | `master-data`, `rbac/guards`                  |
  | `departments`   | department service + routes                                           | `master-data`, `rbac/guards`                  |
  | `users`         | users, credentials, staff profile; user service (lifecycle, roles)    | `rbac/delegation`, `rbac/footprint`, auth     |
  | `roles`         | role service (system/custom, clone, status, delete)                   | `rbac/delegation`                             |
  | `permissions`   | read-only catalog + "who holds this" view                             | shared catalog                                |
  | `sessions`      | administrator view of sessions; revoke                                | `users` (authority), auth                     |
  | `settings`      | typed settings registry + scoped store; read-only security policy     | `rbac/guards`                                 |
  | `admin`         | overview summary (foundation facts only)                              | the services above (their visibility filters) |
  | `rbac`          | access engine, scope filters, footprint, delegation, guards           | pure functions + `createGuards({ audit })`    |
  | `master-data`   | shared helpers: patch/diff, status transition, pagination, uniqueness | ADR-0018                                      |

- **Composition root** (`container.js`): every long-lived collaborator is constructed once from config and passed
  explicitly. No module imports a global singleton; tests build the same container against an isolated database.
- **Errors**: services throw `AppError` (stable `code`); one error handler renders the envelope; anything else is a
  bug and becomes a generic `500` with the details only in the log.
- **Request context** (`AsyncLocalStorage`) carries `requestId`, IP, UA and the authenticated actor so audit and logs
  never need `req` threaded through service calls.
- **Module boundary rule**: a module talks to another module through its _service_, never its model. System-of-record
  ownership (Project Context §7) is per module: other modules store ObjectId references, not copies.

## 4. Request lifecycle

`requestContext` (ID, ALS) → `accessLog` → `securityHeaders` → `cors` → _(health probes answered here, unthrottled)_ →
`/api`: `noStore` → `rateLimit` → `requireJson` → body parser → `rejectOperatorKeys` → `/v1` router →
route middleware (`authenticate`, `requirePermission`, `validate`) → handler → `notFound` → `errorHandler`.

## 5. Authentication & authorization (summary)

Details and the token lifecycle diagram: `docs/SECURITY.md` §2–3; decisions: ADR-0003, ADR-0004.

- Access token: JWT, 15 min, only `sub` + `sid`. Session + user + roles are **loaded from MongoDB on every request**,
  so revocation, deactivation and role changes are immediate.
- Refresh token: opaque, hashed at rest, rotated on use, theft detected by replay; sessions per device, listable and
  revocable.
- RBAC: `User → role assignments → permissions + scope (org/facility/department)`; deny by default; scope filters are
  AND-ed into list queries; the frontend only reflects it.
- Administration (Phase 1): visibility vs manageability, no self-modification, anti-escalation delegation, immutable
  system roles and the last-platform-admin rule are enforced in the services (ADR-0017); record-level guards live in
  `modules/rbac/guards.js` (404 when not visible, 403 + `ACCESS_DENIED` audit when visible but not permitted).

## 6. Data

MongoDB is the system of record; **S3 stores files, MongoDB stores their metadata and business references**.
Conventions, collection ownership, indexes and the embed-vs-reference rules are in `docs/DATABASE_GUIDELINES.md`.
Collections: `organizations`, `facilities`, `departments`, `users`, `credentials`, `roles`, `permissions`,
`sessions`, `audit_logs`, `system_settings` — created in Phase 0 and **extended, not added to, in Phase 1** (staff
profile, `scopeIndex`, `searchTokens`, administrative lock, facility-level settings). Anything else waits for its phase
(the Tech Stack's long list is a target, "reviewed per workflow before implementation"). The organization hierarchy and
the user/staff split are ADR-0016; master-data conventions are ADR-0018.

**Phase 2 adds the patient aggregate** (ADR-0019…0024): `patients` (organization-owned identity record with embedded,
bounded identifiers/contacts/insurance/medical lists), `patient_documents` (metadata; the bytes live in object
storage), `patient_timeline_events` (append-only), `patient_merge_records`, and `counters` (atomic per-organization
sequences — the MRN source). `users` gained `patientId` (portal link). Module map for the new domain:

| Module                   | Responsibility                                                                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/patients`       | Registration, duplicate detection, profile/contacts/identifiers, lifecycle, search, documents, timeline, merge, patient self-access (`/me/patient*`) |
| `modules/numbering`      | `nextSequence()` — atomic counters (MRN today; invoice/visit numbers later)                                                                          |
| `core/storage` (Phase 0) | Validation, tenant-prefixed keys, signed URLs — used unchanged by patient documents                                                                  |

Cross-module extension point: later modules call `registerParticipant()` (merge) and the timeline registry in
`@hospital-erp/shared` (`patient.js`) so that a merge re-points _their_ records and their events appear on the
timeline without the patients module knowing about them (ADR-0023/0024).

## 7. Optional infrastructure: Redis

`REDIS_ENABLED=false` is a first-class mode and the default. Everything that _can_ use Redis goes through a
provider abstraction with a defined failure behaviour:

| Capability      | Redis off                                                  | Redis on                                    | Redis down at runtime                                                  |
| --------------- | ---------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| Cache           | Provider is `Disabled`; `wrap()` calls the loader          | Per-**namespace** opt-in, TTL, invalidation | Errors are swallowed → treated as a miss                               |
| Rate limits     | In-process counters (per instance)                         | Shared counters (atomic Lua)                | Falls back to in-process counters — never "unlimited", never an outage |
| Sessions/tokens | **MongoDB** (not Redis) so correctness never depends on it | same                                        | same                                                                   |
| Readiness       | `redis: disabled`                                          | `redis: up`                                 | `/ready` stays 200, reports `degraded`                                 |

Cache safety: a namespace must be **declared in code with a data classification**; `restricted` data (clinical,
financial, credentials, authorization decisions) throws at declaration. Nothing caches by default; no "high CPU ⇒
cache everything" rule exists (Project Context §13). Verified against a real Redis in CI and against a dead Redis in
every test run (`redis-degraded.test.js`).

## 8. Files

`StorageService` is the only storage API business code uses (validation, server-built keys, tenant ownership check,
audit). Providers: `S3StorageProvider` (production) and `MemoryStorageProvider` (dev/test); both satisfy the same
contract tests. Key layout `hospitals/{organizationId}/patients/{patientId}/documents/{uuid}-{name}` (Tech Stack §9).
Large files and mobile use **signed URLs** (upload signs type + size + SSE). Details: `docs/SECURITY.md` §7, ADR-0008.

## 9. Real-time

Socket.IO foundation (Phase 0) plus the first business signals (Phase 3, ADR-0026): queue, appointment and encounter change **signals** only — Project Context §12 still holds: no sockets for ordinary CRUD, and payloads never carry patient or clinical data.

- **Handshake**: access token in the `auth` payload (never the URL); same verification as REST (session + user live).
- **Naming** (`packages/shared/src/realtime.js`): events `domain.entity.verb` (lowercase, dot-separated, e.g.
  `notification.created`, `bed.status.changed`); rooms `user:{id}`, `session:{id}` and permission-gated broadcast
  rooms `<scope>#<channel>` (`platform | org:{id} | facility:{id} | dept:{id}`, e.g. `facility:66f…#bed`).
- **Authorization**: a module calls `registerChannel('bed', 'ipd.bed.read')`; a socket joins `<scope>#bed` only for
  scopes where its user holds that permission. Clients cannot join rooms or send events. Emitters publish with
  `emitToChannel(channel, {organizationId, facilityId, departmentId}, event, payload)`, which fans out to the
  platform/org/facility/department rooms. Event/channel names are validated server-side.
- **Lifecycle**: a socket lives no longer than its access token (the client refreshes and reconnects); logout,
  password change and session revocation disconnect the session's sockets immediately; role changes apply on reconnect.
- **Phase 3 channels and events**: `queue` (`queue.read`) → `queue.entry.changed`; `appointments` (`appointment.read`) →
  `appointment.status.changed`; `encounters` (`encounter.read`) → `encounter.status.changed`; plus `notification.created` to
  `user:{id}`. Payloads are ids, a status and the token label. The web client treats an event as "refetch now" (`useRealtimeEvent`),
  so the REST scope/permission checks stay the single gate; a missed event is harmless (the page also refetches on focus/retry).
- **Scaling note**: a single API instance only. Multiple instances need the Socket.IO Redis adapter (BL-D-10).

## 10. Web application

React + JavaScript + JSX (Tech Stack §2), Vite, React Router (data router).

- **Shell**: skip link, role-aware **sidebar** generated from permissions (`config/navigation.js`), top bar with
  **notification area** (real-time status + inbox) and **user menu** (roles, sessions, password, theme, sign out),
  error boundary per route, theme (light/dark/system) via design tokens.
- **State**: React context for auth/toasts/theme/realtime — no global store until a feature needs one.
  Server state is fetched through one hook (`useApiGet`) over a per-API-client read cache (`lib/queryClient.js`, ADR-0031):
  stale-while-revalidate, one request per key, latest-wins, bounded read retry, targeted invalidation after writes, revalidation on
  focus, dropped at sign-out. `loading` means "nothing to show yet"; `refreshing`/`placeholder`/`refreshError` describe background work.
- **API client** (`lib/apiClient.js`): access token **in memory only**; on `TOKEN_EXPIRED` refreshes **once**
  (single-flight across concurrent requests) and retries; failed refresh → session-expired UX; typed `ApiError`; per-request
  timeouts (`TIMEOUT`); identical in-flight writes are collapsed (double-click safety); emits `mutated` / `cleared` for the cache.
- **Code splitting**: shell, sign-in and dashboard are in the main chunk; each area (administration, patients, appointments, scheduling,
  OPD, encounters) is one lazily loaded chunk, preloaded on hover/focus/touch and at idle for permitted areas (`app/preload.js`).
- **Design system** (`design-system/`): tokens (`tokens.css`, light + dark), Button, Badge, Spinner/Skeleton/PageLoader,
  EmptyState/ErrorState, form components (`FormField` wires label/hint/error/aria; `useFormState` maps API validation
  errors onto fields), `DataTable` (server-driven sort/pagination, loading/error/empty), `Modal`/`ConfirmDialog`
  (native `<dialog>`), toast system (aria-live), `ErrorBoundary`.
- **Permission-aware UI**: `<Can>`, `RequirePermission`, `visibleNav` — UX only; the API re-checks everything.
- **Pages**: login, forced password change, dashboard (identity/access/connectivity — deliberately not a fake business
  dashboard), my sessions & security, 403/404, placeholders for planned modules (hidden outside development unless
  enabled), and the **Phase 1 administration area** (`features/admin`, `features/rbac`), every route behind
  `RequirePermission`:

  | Route                                     | Page                                                                                                                                                     | Needs                      |
  | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
  | `/admin`                                  | Overview: counts, configuration checklist, security events, recent admin activity (no fake metrics)                                                      | any section                |
  | `/admin/organization`                     | Profile, locale/currency/timezone, branding, contact, address; platform: create / (de)activate                                                           | organization.\*            |
  | `/admin/facilities`, `/admin/departments` | Server-side list, search, filters; create, details, edit, (de)activate with reason                                                                       | facility.\*, department.\* |
  | `/admin/users`, `/admin/users/:id`        | List/filter; create (one-time temporary password); profile & staff profile; lock/unlock/(de)activate/reset; role assignments with scope picker; sessions | user.\*, role.assign       |
  | `/admin/roles`, `/admin/roles/:id`        | System + custom roles; create/edit/clone/(de)activate/delete custom roles via a catalog permission picker                                                | role.\*                    |
  | `/admin/permissions`                      | Catalog with "which roles hold this"                                                                                                                     | permission.read            |
  | `/admin/sessions`                         | Active/revoked sessions of visible users; revoke                                                                                                         | session.\*                 |
  | `/admin/settings`                         | Working hours (organization/facility override), read-only security policy, links                                                                         | settings.\*                |
  | `/admin/audit`                            | Audit log (Phase 0)                                                                                                                                      | audit.read                 |

  The **Phase 2 patient area** (`features/patients`, sidebar section _Clinical_), every route behind
  `RequirePermission`; tabs and actions inside the workspace appear only when the user holds the matching permission
  (the API re-checks):

  | Route                    | Page                                                                                                                          | Needs                    |
  | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
  | `/patients`              | Search (name, MRN, mobile, e-mail, identifier), filters, masked mobile, status badges, server-side paging/sorting             | patient.read             |
  | `/patients/new`          | Registration → duplicate review ("new vs existing", acknowledge with reason) → create                                         | patient.create           |
  | `/patients/:id` (+ tabs) | Workspace header (alerts, status) with Overview · Personal · Contacts & IDs · Documents · Medical · Timeline · Access & audit | patient.read (+ per tab) |
  | `/patients/:id/edit`     | Demographics edit (allow-listed fields)                                                                                       | patient.update           |
  | `/patients/:id/merge`    | Survivor ← duplicate: side-by-side preview, typed-MRN confirmation, reason                                                    | patient.merge            |

  The **Phase 3 clinical-workflow area** (`features/appointments`, `scheduling`, `opd`, `encounters`; sidebar section _Clinical_), every
  route behind `RequirePermission` (the API re-checks everything; hospital-level and department-level users see only what they hold):

  | Route                                     | Page                                                                                                                                         | Needs                                       |
  | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
  | `/appointments`, `/appointments/calendar` | Filterable list (filters in the URL) and day/week time grid per provider                                                                     | appointment.read                            |
  | `/appointments/new`                       | Booking wizard: Patient → Provider → Date & time → Details → Confirm (availability is advisory; the server re-validates)                     | appointment.create                          |
  | `/appointments/:id`                       | Detail, history, confirm / reschedule / cancel / no-show / check-in with reasons                                                             | appointment.read                            |
  | `/schedules`                              | Provider weekly patterns, validity, blocks (leave); overlap and range validation                                                             | schedule.read (+ schedule.manage to change) |
  | `/opd`, `/opd/walk-in`                    | Front desk: today's appointments, check-in, walk-in registration with priority; token shown large                                            | opd.checkin / opd.register / queue.read     |
  | `/opd/queue`                              | Live queue board: server-ordered groups, priority, delay, detail pane, call next / call / skip / requeue / priority / reassign / cancel      | queue.read (+ queue.manage for actions)     |
  | `/workspace`                              | Doctor workspace: today's counts, my patients, start consultation                                                                            | encounter.complete                          |
  | `/encounters`, `/encounters/:id`          | Visit list; visit workspace — Consultation · Vitals · Diagnosis · Prescription · Notes · Orders tabs shown only with the matching permission | encounter.read (+ per tab)                  |
  | `/clinical/patients/:patientId`           | Clinical overview: visits, vitals trend, diagnoses, prescriptions, orders (each section only if returned)                                    | encounter.read                              |
  | `/prescriptions/:id/print`                | Print-ready prescription sheet                                                                                                               | prescription.read                           |

  Reusable clinical components live in `design-system/clinical/`: `PatientIdentityHeader`, `AppointmentStatusBadge`/`EncounterStatusBadge`,
  `QueueToken`, `QueuePatientCard`, `ClinicalSection`, `VitalCard`, `TimelineEvent`, `ProviderSelect`, `PatientSelector`,
  `SearchSelect`, `SlotPicker`/`DateStrip`, `TimeGrid`, `Stepper`, `Drawer`, `TabList`, `Segmented`, `Sparkline`, `StatTile`.
  The consultation editor (`useConsultationDraft`) autosaves after a pause, saves with the server's `revision`, keeps the doctor's text
  on a conflict (load latest / keep editing), and `useBlocker` guards leaving with unsaved changes. All times render in the facility's time
  zone (`lib/time.js`).

  Building blocks: `features/admin/common.jsx` (`useListQuery`, `FilterBar`, `ActionDialog` with audit reason,
  `TemporaryPasswordDialog`, `useAction`), `ScopePicker` (organization / facilities / one-facility departments; hides
  levels the signed-in administrator cannot grant — the API refuses them regardless), `PermissionPicker` (built on
  `@hospital-erp/shared`, so web and API share one permission definition; administrative permissions the administrator
  does not hold are disabled). Every page has loading, empty, error, validation and success states; destructive actions
  confirm; API field errors (422 and 409 `details[].path`) land on the matching form field.

- Production serving: nginx (non-root) serves the static build with CSP, proxies `/api` and `/socket.io` to the API
  (same origin ⇒ cookies work, no CORS), SPA fallback, immutable asset caching, gzip for static assets and API JSON (not `/api/v1/auth/*`).

## 11. Mobile application

Flutter (iOS + Android), Material 3. Layout: `core/` (config, network, storage, notifications, theme, widgets),
`features/` (auth, home, splash), `router/`.

- **Environment**: `--dart-define` (`API_BASE_URL`, `APP_ENV`); staging/production **must** be `https://` (validated at start).
- **API client** (Dio): `X-Client-Type: mobile`; same single-flight refresh as web; offline during refresh **does not**
  sign the user out; terminal codes end the session; every failure is an `ApiException`.
- **Tokens**: access in memory; refresh token in `flutter_secure_storage` (Keychain `first_unlock_this_device`,
  not synced to iCloud / Android Keystore); storage failures never block the app.
- **Routing/auth shell**: `go_router` with a pure, unit-tested `authRedirect` (splash → login → home; forced password
  change traps the user on that screen).
- **Patient profile (Phase 2)**: `features/patient` — a signed-in _patient_ sees their own profile, emergency contacts,
  allergies/alerts and documents (opened through short-lived signed URLs via a `UrlOpener` abstraction). The repository
  has only `/me/patient*` endpoints: the app never holds a patient id and cannot reach staff endpoints (they return 403).
- **Patient appointments (Phase 3)**: `features/appointments` — Upcoming / History / Visits tabs, appointment detail, and a "next appointment"
  card on the home screen, through `/me/appointments*` and `/me/visits` only (the patient is resolved from the login; no patient id is ever
  sent). Loading skeletons, empty and error states with retry, pull-to-refresh, and large-text/screen-reader semantics are covered by widget tests.
  The app does not book or cancel (D42).
- **Notification foundation**: `NotificationService` interface + `NoopNotificationService` that honestly reports push as
  unavailable; FCM/APNs plug in behind the interface in Phase 12/15 without touching screens.
- Platform config: Android release manifest has `INTERNET` and `usesCleartextTraffic=false`, backups off; debug/profile
  allow cleartext to a local API only. iOS ATS allows local networking only. iOS ≥ 15, Android minSdk ≥ 23.

## 12. Observability

Structured JSON logs with `requestId` (one access line per request; levels by status); readiness/liveness split;
`GET /ready` reports dependency state without leaking detail; audit stats counters. **Not yet**: metrics export,
error tracking, traces (BL-D-09). Log fields are stable so CloudWatch metric filters can be defined now.

## 13. Delivery

Pipeline, environments, deploy and rollback: `docs/DEPLOYMENT.md`. Config reference: `docs/ENVIRONMENT.md`.

## 14. Decision index

| ADR  | Decision                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------------------------- |
| 0001 | Monorepo with npm workspaces; Flutter alongside; scope deviations from the suggested tree                                   |
| 0002 | Modular monolith, layered modules, composition root                                                                         |
| 0003 | JWT access + rotating opaque refresh tokens; sessions in MongoDB; per-request session check                                 |
| 0004 | RBAC: code-owned permission catalog, scoped role assignments, deny-by-default engine                                        |
| 0005 | MongoDB conventions (credentials split, embedded role codes, soft delete, append-only audit, sanitizeFilter)                |
| 0006 | Email as global login identifier; patients are users with `userType: patient`                                               |
| 0007 | Redis optional behind provider abstractions with defined degradation                                                        |
| 0008 | Storage abstraction and server-generated, tenant-prefixed keys                                                              |
| 0009 | Real-time channels gated by permission; sockets are listen-only                                                             |
| 0010 | Web: in-memory access token, HttpOnly refresh cookie, same-origin proxy                                                     |
| 0011 | Mobile: Provider + go_router + Dio + secure storage                                                                         |
| 0012 | Password hashing with scrypt                                                                                                |
| 0013 | Deployment: Docker host behind ALB, health-gated release with automatic rollback                                            |
| 0014 | Dependency version policy (stable, proven majors for the foundation)                                                        |
| 0015 | Repository structure: `Backend/`, `Frontend/Web/`, `App/` (supersedes the layout of ADR-0001)                               |
| 0016 | Organization hierarchy (Organization → Facility → Department; units deferred) and User vs Staff identity                    |
| 0017 | Scoped assignments, delegation limits (anti-escalation), custom roles, reserved system roles                                |
| 0018 | Master-data conventions: allow-listed updates, lifecycle, immutability, server-side lists, settings registry                |
| 0019 | Patient identity: organization-wide MRN from an atomic counter, DOB + precision (age computed), controlled vocabularies     |
| 0020 | Patient ownership & access: organization-owned, facility associations, any-association reads, whole-footprint archive/merge |
| 0021 | Duplicate detection: deterministic scoring, bounded pool, scope-safe disclosure, unique-identifier hard stop                |
| 0022 | Patient documents: raw-body upload through the storage framework, metadata in MongoDB, signed URLs, soft delete             |
| 0023 | Patient timeline: append-only, registry-driven events with per-type permission                                              |
| 0024 | Patient merge: preview → typed confirmation, single transaction, non-destructive, participant registry                      |
| 0025 | Scheduling & appointments: weekly patterns, slots computed on demand, per-provider-day lock, UTC instants + zone            |
| 0026 | OPD visit & queue: one-transaction check-in, server-ordered queue, atomic call-next, signals-only real-time                 |
| 0027 | Encounter & consultation: embedded draft, optimistic revisions (no silent overwrite), guarded completion                    |
| 0028 | Clinical record foundation: vitals, diagnoses, notes, prescriptions, orders — separate permissions, no interpretation       |
| 0029 | Timeline integration & merge participation for Phase 3 records                                                              |
| 0030 | Notification foundation: in-app inbox now, provider-abstracted delivery later                                               |
| 0031 | Web read cache (stale-while-revalidate, de-duplication, bounded retry) and route-level code splitting                       |

## 15. Phase 3 — scheduling, OPD, encounters and the clinical foundation

New backend modules (routes → service → model, wired in `container.js`; mounted in `app.js`):

| Module          | Owns                                                                                             | Mount                               |
| --------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `scheduling`    | provider weekly schedules, blocks, availability (slots on demand), places & providers lookups    | `/schedules`                        |
| `appointments`  | booking, reschedule, confirm, cancel, no-show, calendar; patient self-view                       | `/appointments`, `/me/appointments` |
| `opd`           | check-in, walk-in, queue (tokens, call-next, priority), visit summary, completion-guard registry | `/opd`                              |
| `encounters`    | encounter lifecycle and the embedded consultation draft                                          | `/encounters`                       |
| `clinical`      | vitals, diagnoses, notes, prescriptions, clinical orders, patient clinical summary               | `/encounters/:id/…`, `/clinical`    |
| `notifications` | in-app inbox + channel registry                                                                  | `/notifications`                    |

Flow: **book** (`appointments`) → **check in** (`opd`: appointment → `checked_in`, encounter `waiting`, queue token — one transaction) →
**call / start** (queue and encounter move together; one active patient per provider) → **document** (`clinical`, revision-checked) →
**complete** (guards: documentation present, no stranded draft prescription; appointment, queue and encounter close together; timeline event).
Walk-ins skip the first step. Cross-module work goes through injected collaborators (the completion-guard registry, the merge participant
registry, the timeline registry), never through imports between modules. Concurrency control is the **transactional per-resource lock**
(`counter.acquireLock`) plus compare-and-set status updates plus partial unique indexes — see `docs/DATABASE_GUIDELINES.md` §5.
Out of scope by design: pharmacy dispensing, lab/radiology processing, billing, IPD, clinical decision support, SMS/e-mail delivery.
