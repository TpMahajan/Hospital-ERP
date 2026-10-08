# Product Backlog

**The master execution list.** Every feature, requirement and defect that is not done yet is an item here; nothing is
built that does not map to an item (or to a documented foundation requirement). Items are added or updated through
pull requests — do not rewrite the backlog ad hoc, and do not start work without an item.

Companion: `DEVELOPMENT_HISTORY.md` (what was actually done, append-only) · `docs/DECISIONS_PENDING.md` (open decisions).

## Conventions

| Field                      | Meaning                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ID**                     | `BL-<phase>.<nn>` completed/planned work within a phase; `BL-<phase>.00` = the phase epic; `BL-D-<nn>` = requirement **discovered** outside the phase plan (gaps, risks, deferred spec items) |
| **Domain**                 | The owning business/technical domain (system-of-record owner — Project Context §7)                                                                                                            |
| **Priority**               | **P0** blocks the product or safety/compliance · **P1** core product value · **P2** important · **P3** later / nice to have                                                                   |
| **Status**                 | `Planned` · `In progress` · `Blocked` · `Done` · `Dropped` (with reason)                                                                                                                      |
| **Discovered / Completed** | ISO-8601 timestamps with offset; set when the item is created / when its acceptance criteria are verified                                                                                     |
| **Depends on**             | Item IDs or phase names that must be done first                                                                                                                                               |
| **Acceptance criteria**    | Testable statements. An item is `Done` only when they pass **and** the Definition of Done below holds                                                                                         |

**Definition of Done** (Project Context §21): UI · API · validation · authorization · data model + indexes · error handling ·
audit handling · loading/empty/error states · tests · security review · logging · documentation · mobile/web behaviour where
relevant · integration behaviour · backward-compatibility consideration. A screen existing is not completion.

**Decision rules before starting any item** (Project Context §20): which persona uses it · which domain owns it · which
workflow it supports · what the source of truth is · which permissions and scope apply · configuration or product logic ·
real-time need · audit need · sensitive data · failure of integrations/Redis/network · how it is tested · does it belong in the current phase.

Build order (Project Context §22): **Foundation → Identity/RBAC → Master Data → Patient Core → Clinical → Diagnostics →
Pharmacy/Inventory → OT/IPD → Billing/Finance → Integrations → Analytics → Hardening → Scale.** Never reverse a dependency
without a documented reason.

> Timestamps for Phase 0 items were recorded retrospectively from the working session (minute precision, IST).

## Summary

| Phase | Item     | Title                                                                          | Priority | Status      |
| :---: | -------- | ------------------------------------------------------------------------------ | :------: | ----------- |
|   0   | BL-0.01  | Repository structure & engineering tooling                                     |    P0    | Done        |
|   0   | BL-0.02  | Configuration & environment strategy                                           |    P0    | Done        |
|   0   | BL-0.03  | API foundation (HTTP layer)                                                    |    P0    | Done        |
|   0   | BL-0.04  | Authentication foundation                                                      |    P0    | Done        |
|   0   | BL-0.05  | RBAC foundation                                                                |    P0    | Done        |
|   0   | BL-0.06  | MongoDB foundation                                                             |    P0    | Done        |
|   0   | BL-0.07  | Audit foundation                                                               |    P0    | Done        |
|   0   | BL-0.08  | Object storage abstraction                                                     |    P0    | Done        |
|   0   | BL-0.09  | Optional Redis foundation                                                      |    P0    | Done        |
|   0   | BL-0.10  | Real-time foundation                                                           |    P0    | Done        |
|   0   | BL-0.11  | API contract & OpenAPI                                                         |    P0    | Done        |
|   0   | BL-0.12  | Web application shell                                                          |    P0    | Done        |
|   0   | BL-0.13  | Design system foundation                                                       |    P0    | Done        |
|   0   | BL-0.14  | Flutter application shell (iOS + Android)                                      |    P0    | Done        |
|   0   | BL-0.15  | Docker foundation                                                              |    P0    | Done        |
|   0   | BL-0.16  | CI/CD foundation                                                               |    P0    | Done        |
|   0   | BL-0.17  | Documentation set & conventions                                                |    P0    | Done        |
|   0   | BL-0.18  | Baseline test suite                                                            |    P0    | Done        |
|   0   | BL-0.19  | Phase 0 security review                                                        |    P0    | Done        |
|   0   | BL-0.20  | Seed & demo data                                                               |    P0    | Done        |
|   1   | BL-1.00  | Identity, Organization & Master Data (epic)                                    |    P0    | Done        |
|   1   | BL-1.01  | Repository structure migration (technical architecture)                        |    P0    | Done        |
|   1   | BL-1.02  | Organization hierarchy & master-data foundation                                |    P0    | Done        |
|   1   | BL-1.03  | Organization management                                                        |    P0    | Done        |
|   1   | BL-1.04  | Facility management                                                            |    P0    | Done        |
|   1   | BL-1.05  | Department management                                                          |    P0    | Done        |
|   1   | BL-1.06  | User management & account lifecycle                                            |    P0    | Done        |
|   1   | BL-1.07  | Staff identity (staff profile)                                                 |    P1    | Done        |
|   1   | BL-1.08  | Role & permission administration (system / hospital / custom)                  |    P0    | Done        |
|   1   | BL-1.09  | Scoped role assignment, data isolation & privilege-escalation protection       |    P0    | Done        |
|   1   | BL-1.10  | Administrator session management                                               |    P1    | Done        |
|   1   | BL-1.11  | Settings: typed registry, working hours, security-policy visibility            |    P1    | Done        |
|   1   | BL-1.12  | Administration overview                                                        |    P1    | Done        |
|   1   | BL-1.13  | Administrative audit coverage                                                  |    P0    | Done        |
|   1   | BL-1.14  | Web administration application                                                 |    P0    | Done        |
|   1   | BL-1.15  | Demo seed data for Phase 1                                                     |    P1    | Done        |
|   1   | BL-1.16  | Phase 1 API documentation (OpenAPI)                                            |    P0    | Done        |
|   1   | BL-1.17  | Phase 1 tests and security review                                              |    P0    | Done        |
|   2   | BL-2.00  | Patient Core & Registration                                                    |    P0    | Done        |
|   2   | BL-2.01  | Patient identity model, MRN & counters                                         |    P0    | Done        |
|   2   | BL-2.02  | Registration & duplicate detection and review                                  |    P0    | Done        |
|   2   | BL-2.03  | Profile, contacts, guardians & identifiers                                     |    P0    | Done        |
|   2   | BL-2.04  | Patient lifecycle & soft archive                                               |    P0    | Done        |
|   2   | BL-2.05  | Patient search & list                                                          |    P0    | Done        |
|   2   | BL-2.06  | Patient documents (S3 + signed URLs)                                           |    P0    | Done        |
|   2   | BL-2.07  | Medical-profile & insurance reference foundation                               |    P1    | Done        |
|   2   | BL-2.08  | Patient timeline foundation                                                    |    P1    | Done        |
|   2   | BL-2.09  | Controlled patient merge                                                       |    P0    | Done        |
|   2   | BL-2.10  | Patient self-access & `/me` identity                                           |    P0    | Done        |
|   2   | BL-2.11  | Web patient application                                                        |    P0    | Done        |
|   2   | BL-2.12  | Flutter patient profile                                                        |    P1    | Done        |
|   2   | BL-2.13  | Demo seed data for Phase 2                                                     |    P1    | Done        |
|   2   | BL-2.14  | Phase 2 API documentation (OpenAPI)                                            |    P0    | Done        |
|   2   | BL-2.15  | Phase 2 tests and security review                                              |    P0    | Done        |
|   3   | BL-3.00  | Appointments, Reception & OPD                                                  |    P0    | Done        |
|   3   | BL-3.01  | Provider schedules, blocks & availability                                      |    P0    | Done        |
|   3   | BL-3.02  | Appointment domain                                                             |    P0    | Done        |
|   3   | BL-3.03  | Appointments web: list, calendar, booking wizard, detail                       |    P0    | Done        |
|   3   | BL-3.04  | OPD registration, check-in & walk-in                                           |    P0    | Done        |
|   3   | BL-3.05  | Queue domain                                                                   |    P0    | Done        |
|   3   | BL-3.06  | Queue board & real-time signals                                                |    P0    | Done        |
|   3   | BL-3.07  | Encounter domain                                                               |    P0    | Done        |
|   3   | BL-3.08  | Doctor workspace & consultation                                                |    P0    | Done        |
|   3   | BL-3.09  | Vitals                                                                         |    P0    | Done        |
|   3   | BL-3.10  | Diagnoses                                                                      |    P0    | Done        |
|   3   | BL-3.11  | Prescription foundation                                                        |    P1    | Done        |
|   3   | BL-3.12  | Clinical-order foundation                                                      |    P1    | Done        |
|   3   | BL-3.13  | Timeline integration & merge participation                                     |    P0    | Done        |
|   3   | BL-3.14  | Phase 3 RBAC, security & audit hardening                                       |    P0    | Done        |
|   3   | BL-3.15  | Flutter patient appointments                                                   |    P1    | Done        |
|   3   | BL-3.16  | Notification foundation                                                        |    P1    | Done        |
|   3   | BL-3.17  | Demo seed data for Phase 3                                                     |    P1    | Done        |
|   3   | BL-3.18  | Phase 3 API documentation (OpenAPI)                                            |    P0    | Done        |
|   3   | BL-3.19  | Phase 3 tests, E2E, visual QA and security review                              |    P0    | Done        |
|   4   | BL-4.00  | Diagnostics (Laboratory + Radiology) — re-scoped from "EMR / Clinical Core"    |    P0    | In progress |
|   4   | BL-4.01  | Diagnostic catalog and configurable lookups                                    |    P0    | In progress |
|   4   | BL-4.02  | Diagnostic orders: placing, derived lifecycle, cancel, accept/reject           |    P0    | In progress |
|   4   | BL-4.03  | Laboratory specimens, accession numbers and labels                             |    P0    | In progress |
|   4   | BL-4.04  | Laboratory results: entry, verification, return and amendment                  |    P0    | In progress |
|   4   | BL-4.05  | Laboratory report (composed, printable)                                        |    P1    | In progress |
|   4   | BL-4.06  | Radiology scheduling and studies                                               |    P0    | In progress |
|   4   | BL-4.07  | Radiology reporting, verification and amendment                                |    P0    | In progress |
|   4   | BL-4.08  | Doctor diagnostics workspace and result review                                 |    P0    | In progress |
|   4   | BL-4.09  | Patient diagnostics (workspace tab, timeline, self view)                       |    P1    | In progress |
|   4   | BL-4.10  | Diagnostic attachments in private object storage                               |    P1    | In progress |
|   4   | BL-4.11  | Diagnostics real-time signals and notifications                                |    P1    | In progress |
|   4   | BL-4.12  | Diagnostics web workspaces and shared clinical components                      |    P0    | In progress |
|   4   | BL-4.13  | Flutter patient diagnostics                                                    |    P1    | In progress |
|   4   | BL-4.14  | Diagnostics RBAC, security, audit and OpenAPI                                  |    P0    | In progress |
|   4   | BL-4.15  | Phase 4 tests, E2E, visual QA, accessibility baseline and Phase 3 regression   |    P0    | In progress |
|   5   | BL-5.00  | Laboratory                                                                     |    P1    | Planned     |
|   6   | BL-6.00  | Radiology                                                                      |    P1    | Planned     |
|   7   | BL-7.00  | Pharmacy & Inventory                                                           |    P1    | Planned     |
|   8   | BL-8.00  | IPD, Wards, Rooms, Beds & Nursing                                              |    P1    | Planned     |
|   9   | BL-9.00  | Operation Theatre                                                              |    P2    | Planned     |
|  10   | BL-10.00 | Billing, Payments & Insurance/TPA                                              |    P1    | Planned     |
|  11   | BL-11.00 | HR, Staff & Administration                                                     |    P2    | Planned     |
|  12   | BL-12.00 | Notifications & Communication                                                  |    P2    | Planned     |
|  13   | BL-13.00 | Reports, Analytics & Management                                                |    P2    | Planned     |
|  14   | BL-14.00 | Integrations                                                                   |    P2    | Planned     |
|  15   | BL-15.00 | Patient Mobile Completion                                                      |    P1    | Planned     |
|  16   | BL-16.00 | Security, Compliance, Performance & Hardening                                  |    P0    | Planned     |
|  17   | BL-17.00 | Production Launch & Operational Excellence                                     |    P0    | Planned     |
|   D   | BL-D-01  | Multi-factor authentication                                                    |    P1    | Planned     |
|   D   | BL-D-02  | Breached-password screening                                                    |    P2    | Planned     |
|   D   | BL-D-03  | Forgot/reset password and OTP verification                                     |    P1    | Planned     |
|   D   | BL-D-04  | Hospital/branch selector in the shell                                          |    P1    | Planned     |
|   D   | BL-D-05  | Post-upload verification of direct-to-S3 uploads                               |    P1    | Planned     |
|   D   | BL-D-06  | Malware scanning for uploads                                                   |    P1    | Planned     |
|   D   | BL-D-07  | Audit retention, archival and DB-level append-only                             |    P1    | Planned     |
|   D   | BL-D-08  | Dual-key JWT signing rotation                                                  |    P2    | Planned     |
|   D   | BL-D-09  | Metrics, error tracking and tracing                                            |    P1    | Planned     |
|   D   | BL-D-10  | Socket.IO Redis adapter for multi-instance                                     |    P2    | Planned     |
|   D   | BL-D-11  | Automated browser E2E suite                                                    |    P2    | Planned     |
|   D   | BL-D-12  | Push notification provider (FCM/APNs)                                          |    P1    | Planned     |
|   D   | BL-D-13  | Pin GitHub Actions to commit SHAs                                              |    P2    | Planned     |
|   D   | BL-D-14  | Move to ESLint 10                                                              |    P3    | Planned     |
|   D   | BL-D-15  | Mobile sessions & security screen                                              |    P2    | Planned     |
|   D   | BL-D-16  | Zero-downtime deployment                                                       |    P2    | Planned     |
|   D   | BL-D-17  | Web: charts and file upload/download components                                |    P2    | Planned     |
|   D   | BL-D-18  | Database migration runner                                                      |    P1    | Planned     |
|   D   | BL-D-19  | Mobile release pipeline and device verification                                |    P1    | Planned     |
|   D   | BL-D-20  | Verify pipelines and infrastructure on real GitHub/AWS                         |    P0    | Planned     |
|   D   | BL-D-21  | Accessibility audit of the web shell                                           |    P2    | Planned     |
|   D   | BL-D-22  | Language preference / i18n                                                     |    P3    | Planned     |
|   D   | BL-D-23  | Permission-aware global search                                                 |    P2    | Planned     |
|   D   | BL-D-24  | Shell extras: tasks, help, breadcrumbs, quick-create, keyboard shortcuts       |    P3    | Planned     |
|   D   | BL-D-25  | Image provenance: SBOM and signing                                             |    P3    | Planned     |
|   D   | BL-D-26  | Organization units & billable services model (wards, rooms, beds, services)    |    P1    | Planned     |
|   D   | BL-D-27  | User invitations and credential delivery (e-mail / SMS)                        |    P1    | Planned     |
|   D   | BL-D-28  | Lower-scope users reading their own parent records (placement read)            |    P3    | Planned     |
|   D   | BL-D-29  | Unbounded-organization session listing (replace the 5 000-user bound)          |    P2    | Planned     |
|   D   | BL-D-30  | Restrict assignable roles by user type (Patient role)                          |    P3    | Planned     |
|   D   | BL-D-31  | Per-organization security policy (password / session) and self-service profile |    P2    | Planned     |
|   D   | BL-D-32  | Server-provided assignable-scope endpoint for the admin UI                     |    P3    | Planned     |
|   D   | BL-D-33  | Field-level encryption of sensitive patient identifiers                        |    P1    | Planned     |
|   D   | BL-D-34  | Duplicate-matching tuning and review queue                                     |    P2    | Planned     |
|   D   | BL-D-35  | Un-merge (reversal of a patient merge)                                         |    P2    | Planned     |
|   D   | BL-D-36  | Guardian / proxy access and patient self-service updates                       |    P2    | Planned     |
|   D   | BL-D-37  | Patient photo and document preview in the UIs                                  |    P3    | Planned     |
|   D   | BL-D-38  | Local S3 for development without MinIO                                         |    P3    | Planned     |
|   D   | BL-D-39  | Resolve actor names in the patient audit tab                                   |    P3    | Planned     |
|   D   | BL-D-40  | Patient self-booking and cancellation                                          |    P2    | Planned     |
|   D   | BL-D-41  | Notification channels, reminders and the Flutter inbox                         |    P2    | Planned     |
|   D   | BL-D-42  | Cross-facility appointment booking and transfers                               |    P3    | Planned     |
|   D   | BL-D-43  | Clinical terminology and decision support                                      |    P1    | Planned     |
|   D   | BL-D-44  | Web bundle: split the main chunk                                               |    P3    | Done        |
|   D   | BL-D-45  | Waiting-room display board and token SMS                                       |    P3    | Planned     |
|   D   | BL-D-46  | Appointment extras: overbooking, waitlist, recurring, per-type durations       |    P3    | Planned     |
|   D   | BL-D-47  | Android build and a physical-device pass for the Flutter appointment screens   |    P2    | In progress |
|   D   | BL-D-48  | Consultation version history and collaborative editing                         |    P2    | Planned     |
|   D   | BL-D-49  | Clinical overview polish                                                       |    P3    | Planned     |
|   D   | BL-D-50  | Performance, responsiveness and resilience hardening (web, API, app)           |    P1    | Done        |
|   D   | BL-D-51  | Production web build publishes source maps                                     |    P2    | Planned     |
|   D   | BL-D-52  | Slimmer OPD board / patient identity payload                                   |    P3    | Planned     |
|   D   | BL-D-53  | Persistent offline cache and stale/offline indicators                          |    P3    | Planned     |
|   D   | BL-D-54  | EMR remainder: problem list, allergies, procedures, clinical templates         |    P1    | Planned     |

## Phase 0 — Foundation & Architecture Baseline (Done)

### BL-0.01 — Repository structure & engineering tooling

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T13:58:00+05:30
- **Depends on:** —
- **Acceptance criteria:** `npm ci && npm run lint` passes; Flutter app builds; no secrets tracked (`npm run check:secrets`).
- **Scope / notes:** npm workspaces monorepo (api, web, shared) + Flutter app; ESLint/Prettier/EditorConfig; .gitignore keeps env files and build output out of git; documented deviations from the suggested tree (ADR-0001).

### BL-0.02 — Configuration & environment strategy

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:06:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** Config unit tests incl. every hardening rule; docs-drift test fails if a variable is undocumented.
- **Scope / notes:** Zod-validated environment config with fail-fast errors; dev/test/staging/production matrix; production hardening gate refuses insecure staging/production settings; `.env` generator with random secrets; docs/ENVIRONMENT.md complete.

### BL-0.03 — API foundation (HTTP layer)

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:18:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** boot-and-http, rate-limit, logging, shutdown integration tests green; /health and /ready verified in containers.
- **Scope / notes:** Express 5 REST API under /api/v1; request/correlation ID; structured logging with redaction; central error handler and error-code catalog; zod request validation; standard success/error envelopes; pagination/sort/filter helpers; security headers; CORS allow-list; rate-limit abstraction; liveness/readiness endpoints; graceful shutdown.

### BL-0.04 — Authentication foundation

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:25:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** auth.test.js (33 tests) covers login, expiry, tampering, rotation, reuse detection, lockout, sessions, forced password change.
- **Scope / notes:** User/credential/session model; scrypt hashing; JWT access + rotating refresh tokens with theft detection; web cookie / mobile body transports; logout, logout-all, session list/revoke; account status; lockout; login auditing; change password with forced-change sessions; token lifecycle documented.

### BL-0.05 — RBAC foundation

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:30:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** access.test.js + authz.test.js prove deny-by-default, scope isolation and that user filters cannot widen scope; docs/RBAC_MATRIX.md is generated and CI-checked.
- **Scope / notes:** Permission catalog (142 codes), role templates for 17 personas, scoped role assignments (platform/org/facility/department), custom-role validation, pure authorization engine, route gate + record check + list scope filter, authorization-denied auditing, generated RBAC matrix.

### BL-0.06 — MongoDB foundation

- **Domain:** Data · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:12:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** seed-and-schema tests: uniqueness, validation, TTL index, transaction commit/rollback; docs/DATABASE_GUIDELINES.md.
- **Scope / notes:** Connection lifecycle, transaction utility, base schema conventions, 10 foundation collections with documented indexes, soft-delete and strict schemas, trusted-query helpers, index sync script, idempotent seed.

### BL-0.07 — Audit foundation

- **Domain:** Audit & Compliance · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:28:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** audit.test.js: redaction, append-only, failure containment, rollback with transaction, index presence.
- **Scope / notes:** Reusable audit service with event catalog and categories, request-context capture, deep redaction, append-only model, strict/transactional mode, indexed query API with scope filtering.

### BL-0.08 — Object storage abstraction

- **Domain:** Files · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:35:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** storage.test.js (24) + s3-live.test.js against a SigV4-validating S3 server (signed PUT rejects wrong type/size).
- **Scope / notes:** StorageService over S3/memory providers: allow-list + magic-byte validation, size limits, safe names, server-generated tenant-prefixed keys, ownership checks, signed upload/download URLs with signed type/size/SSE, audit events, malware-scan hook.

### BL-0.09 — Optional Redis foundation

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:30:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** Tests with Redis disabled, dead, and live (redis-live.test.js).
- **Scope / notes:** Provider abstraction (disabled/redis) for cache and rate limiting; namespace + classification policy; graceful degradation; readiness reporting; queue flag reserved.

### BL-0.10 — Real-time foundation

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:30:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** realtime.test.js: auth refusal, logout drop, room isolation by permission and scope, naming validation.
- **Scope / notes:** Socket.IO gateway with token handshake, permission-gated channels/rooms, naming conventions in shared package, expiry/revocation disconnects, listen-only clients.

### BL-0.11 — API contract & OpenAPI

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:30:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** openapi.test.js; docs-drift test covers error codes.
- **Scope / notes:** docs/API_CONVENTIONS.md; OpenAPI 3.1 document for the Phase 0 surface; test that every documented path is routed and error codes match the catalog.

### BL-0.12 — Web application shell

- **Domain:** Web · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:46:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** 82 web tests; verified in a real browser against the live API (login, scoped nav, 403, live updates).
- **Scope / notes:** React/JSX SPA: routing, authenticated shell, role-aware sidebar, top bar, notification area with live status, user menu, error boundary, loading system, permission-aware actions, session handling with single-flight refresh, login/forced-password/dashboard/roles/permissions/audit/sessions pages, 403/404.

### BL-0.13 — Design system foundation

- **Domain:** Web · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:40:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** components.test.jsx; keyboard/aria checks in app tests.
- **Scope / notes:** Design tokens (light/dark), Button, Badge, Spinner/Skeleton/PageLoader, empty/error states, form components with a11y wiring and server-error mapping, DataTable (sort/pagination/states), Modal/ConfirmDialog, toasts, error boundary.

### BL-0.14 — Flutter application shell (iOS + Android)

- **Domain:** Mobile · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T15:15:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** 54 Flutter tests; analyzer clean; Android debug+release APK and iOS simulator builds; app signed in against the live API on a simulator.
- **Scope / notes:** Environment config, go_router auth shell, Dio API client with single-flight refresh, secure token storage, error handling, theme, reusable widgets, notification-service foundation, platform configs (ATS, cleartext, INTERNET, backups).

### BL-0.15 — Docker foundation

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T15:40:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** Images build; run as non-root; 0 fixable HIGH/CRITICAL Trivy findings; full stack smoke-tested.
- **Scope / notes:** Multi-stage non-root API and web images, HEALTHCHECKs, no secrets baked in, nginx with CSP/proxy/SPA fallback, development and production compose files.

### BL-0.16 — CI/CD foundation

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T15:55:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** YAML validated; deploy.sh + rollback rehearsed locally; not yet executed on GitHub/AWS (BL-D-20).
- **Scope / notes:** GitHub workflows: lint, API/web/mobile tests (real Mongo replica set + Redis), security checks, Docker build + Trivy, deploy rehearsal; publish by SHA; deploy with environments, approval, health check, smoke and automatic rollback; Dependabot; PR template with the Definition of Done.

### BL-0.17 — Documentation set & conventions

- **Domain:** Documentation · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T16:17:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** docs.test.js green; no contradictory architecture statements across documents.
- **Scope / notes:** README, ARCHITECTURE, API_CONVENTIONS, SECURITY, DATABASE_GUIDELINES, DEPLOYMENT, ENVIRONMENT, 14 ADRs, DECISIONS_PENDING, generated RBAC matrix, PRODUCT_BACKLOG, DEVELOPMENT_HISTORY, PHASE0_REPORT; docs that list code facts are test-checked for drift.

### BL-0.18 — Baseline test suite

- **Domain:** Quality · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T16:17:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** Shared 12 · API 210 (206 run by default + 4 live-S3 tests that auto-enable with TEST_S3_*) · Web 82 · Flutter 54 — all green; see docs/PHASE0_REPORT.md.
- **Scope / notes:** Unit + integration tests for boot, DB, health, auth, authorization, validation, error handling, storage, Redis-disabled behaviour, web rendering, Flutter startup; fixtures create real users/orgs; every test file isolated in its own database.

### BL-0.19 — Phase 0 security review

- **Domain:** Security · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T16:17:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** docs/SECURITY.md §11 checklist; npm audit 0; Trivy 0 fixable; gaps recorded as BL-D items.
- **Scope / notes:** Review of secrets, authentication, authorization, CORS, headers, uploads, logs, token storage, env vars, dependencies, Docker user, database exposure, S3 access, audit logging — findings fixed or recorded.

### BL-0.20 — Seed & demo data

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** 2026-10-03T14:42:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** seed-and-schema tests: idempotency, drift re-sync, weak-password refusal, production refusal.
- **Scope / notes:** Idempotent seed: permissions, system roles, bootstrap super admin (forced password change), optional demo org with one user per key persona (refused in production).

## Roadmap — Phases 1–17 (from the Development Plan)

### BL-1.00 — Phase 1: Identity, Organization & Master Data

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-0.00
- **Acceptance criteria:** An admin can create and configure organization structure, users and roles **without code changes** ✅ (verified in a real browser: facility → department → custom role → user → role → facility scope → department scope → restricted sign-in → allowed/denied → audit); every administrative action is audited ✅ (BL-1.13); custom roles validated against the catalog ✅; scope isolation tests per endpoint ✅ (BL-1.17); role-template sign-off (DECISIONS_PENDING D1, D27) — **still open, needs the clinical/product owner**.
- **Scope / notes:** Delivered by BL-1.01 – BL-1.17 below. Source decisions: ADR-0015 – ADR-0018; report: `docs/PHASE1_REPORT.md`. Deferred by design (see BL-D-26 – BL-D-32): units/services model, invitations, lower-scope own-placement reads, per-organization security policy.

### BL-1.01 — Repository structure migration (technical architecture)

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:20:00+05:30 · **Implementation started:** 2026-10-03T16:25:00+05:30 · **Completed:** 2026-10-03T16:32:00+05:30
- **Depends on:** BL-0.01
- **Acceptance criteria:** No active configuration references `apps/*`; Backend, Frontend/Web and App build and test independently; both Docker images build and run non-root; deploy + rollback rehearsal passes; file count before/after identical.
- **Scope / notes:** Technical architecture work, not a product feature. the former three `apps/` folders (API, web, mobile) became `Backend/`, `Frontend/Web/` and `App/`; ADR-0015; `scripts/check-structure.mjs`; history entry "Repository Structure Migration".

### BL-1.02 — Organization hierarchy & master-data foundation

- **Domain:** Master data · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.01
- **Acceptance criteria:** Organization → Facility → Department modelled with immutable parent links, unique codes by index, active⇄inactive lifecycle, parent/child rules, server-side searchable lists; shared helpers reusable by later catalogs.
- **Scope / notes:** ADR-0016, ADR-0018. `Backend/src/modules/organizations/organization.model.js`, `modules/master-data/*`, `core/db/searchable.js`, `modules/rbac/{scope-filter,guards}.js`. Units/services intentionally deferred (BL-D-26).

### BL-1.03 — Organization management

- **Domain:** Master data · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.02
- **Acceptance criteria:** View/edit profile (name, legal name, timezone, locale, currency, branding, contact, address); invalid timezone/locale/currency/colour rejected; platform-only create/activate/deactivate (deactivation signs members out); other tenants invisible; audited with before/after diff.
- **Scope / notes:** `/api/v1/organizations*`; web `/admin/organization`.

### BL-1.04 — Facility management

- **Domain:** Master data · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.03
- **Acceptance criteria:** List/search/filter/sort/paginate, create, details, edit, activate/deactivate (blocked while departments are active); organization derived server-side, never from the request; code immutable and unique per organization; facility administrators confined to their facility.
- **Scope / notes:** `/api/v1/facilities*`; web `/admin/facilities`. Defect fixed during Phase 1: scoped list endpoints failed (untrusted `$in`) — see history.

### BL-1.05 — Department management

- **Domain:** Master data · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.04
- **Acceptance criteria:** Same capabilities as facilities, plus facility association; organization taken from the facility; departments are data (any name); sibling-department isolation for department-scoped users.
- **Scope / notes:** `/api/v1/departments*`; web `/admin/departments`.

### BL-1.06 — User management & account lifecycle

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.02, BL-0.04
- **Acceptance criteria:** List/search/filter; create (one-time temporary password, forced change); view; edit; activate/deactivate; administrative lock/unlock (survives the lockout timer); reset password; mass-assignment blocked; unique email and employee id; last platform administrator protected; sessions end immediately on deactivate/lock/reset.
- **Scope / notes:** `/api/v1/users*`; web `/admin/users`, `/admin/users/:id`. Credentials never in audit/logs. Invitation delivery deferred (BL-D-27).

### BL-1.07 — Staff identity (staff profile)

- **Domain:** Identity · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.06
- **Acceptance criteria:** Authentication identity and operational identity are separate; staff profile (employee id, designation, facility, department, joined on, ≤ 5 licence references) only for staff users; placement validated against active same-organization records; non-staff users have none.
- **Scope / notes:** ADR-0016. Full HR is Phase 11 (BL-11.00).

### BL-1.08 — Role & permission administration (system / hospital / custom)

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-0.05
- **Acceptance criteria:** View roles/permissions (catalog from `packages/shared` — no second definition); create/edit custom roles; clone; activate/deactivate; delete refused while in use; system roles never writable; role/permission changes audited incl. affected users; "who holds this permission" view.
- **Scope / notes:** `/api/v1/roles*`, `/api/v1/permissions*`; web `/admin/roles`, `/admin/roles/:id`, `/admin/permissions`. ADR-0017.

### BL-1.09 — Scoped role assignment, data isolation & privilege-escalation protection

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.06, BL-1.08
- **Acceptance criteria:** Assignments carry organization / facility / department scope in canonical form and are validated server-side; organization, facility and department isolation hold at the API; no self-modification; delegation rule blocks granting authority the actor lacks; footprint-based visibility and manageability.
- **Scope / notes:** ADR-0017. `modules/rbac/{footprint,delegation,guards}.js`; `users.scopeIndex`. Product decisions D20–D22.

### BL-1.10 — Administrator session management

- **Domain:** Identity · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.06
- **Acceptance criteria:** Administrators list and revoke sessions of users they may see/manage; other tenants' sessions invisible; secrets never serialised; revocation audited.
- **Scope / notes:** `/api/v1/sessions`, `/api/v1/users/:id/sessions*`; web `/admin/sessions`. Bound: BL-D-29.

### BL-1.11 — Settings: typed registry, working hours, security-policy visibility

- **Domain:** Configuration · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.03
- **Acceptance criteria:** Only declared keys are storable and validated; organization value with facility override, reset to inherited; audited; the environment-owned security policy is shown read-only; nothing from later phases is faked.
- **Scope / notes:** `/api/v1/settings*`; web `/admin/settings`. Registry: `settings.registry.js` (`hospital.working_hours`).

### BL-1.12 — Administration overview

- **Domain:** Administration · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.03 – BL-1.10
- **Acceptance criteria:** Shows organization, facility, department, user, role, session counts; configuration checklist; security events (24 h); recent administrative activity — each section only if the caller holds its read permission and computed through the caller's scope; no operational/clinical metrics.
- **Scope / notes:** `GET /api/v1/admin/summary`; web `/admin`. Defect fixed during Phase 1: aggregation pipelines do not cast string ids (history).

### BL-1.13 — Administrative audit coverage

- **Domain:** Audit · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-0.07
- **Acceptance criteria:** Organization, facility, department, user, role, role-assignment, permission, scope, session and settings changes are audited with actor, target, diff and reason; refusals audited with a machine-readable reason; no password/token/secret in any audit row (asserted across the whole collection).
- **Scope / notes:** Events documented in `docs/SECURITY.md` §8 (test-enforced).

### BL-1.14 — Web administration application

- **Domain:** Web · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.03 – BL-1.13
- **Acceptance criteria:** Pages for `/admin`, organization, facilities, departments, users, user detail, roles, role detail, permissions, sessions, settings; each with loading, empty, error, validation and success states, confirmation for destructive actions, permission-aware navigation/actions, 401/403 handling, accessible controls; built on the existing design system (no second UI framework).
- **Scope / notes:** `Frontend/Web/src/features/{admin,rbac}`; 132 web tests (50 new). Verified end-to-end in a real browser.

### BL-1.15 — Demo seed data for Phase 1

- **Domain:** Platform · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.02
- **Acceptance criteria:** One demo organization, two facilities, 13 departments, eight synthetic personas (admin, North Branch admin, doctor, nurse, receptionist, lab technician, pharmacist, auditor); idempotent; refused in production; no patient or clinical data.
- **Scope / notes:** `Backend/src/modules/seed/seed.service.js`; `npm run seed`.

### BL-1.16 — Phase 1 API documentation (OpenAPI)

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-0.11
- **Acceptance criteria:** Every implemented endpoint is documented with summary, parameters, body, responses, errors, authentication and required permission; a test fails if a route is undocumented.
- **Scope / notes:** `Backend/src/docs/openapi.js`; `openapi.test.js`.

### BL-1.17 — Phase 1 tests and security review

- **Domain:** Quality · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T16:35:00+05:30 · **Implementation started:** 2026-10-03T16:35:00+05:30 · **Completed:** 2026-10-03T22:10:00+05:30
- **Depends on:** BL-1.02 – BL-1.16
- **Acceptance criteria:** Unit + API integration + web + end-to-end coverage for rules, isolation, escalation, audit; security review table passes; lint, format, audit, secret scan, Docker builds, deploy rehearsal green.
- **Scope / notes:** Backend 322 tests (315 pass, 7 live-S3/Redis skipped without those services), web 132, shared 13, Flutter 54; security review in `docs/SECURITY.md` §11.

### BL-2.00 — Phase 2: Patient Core & Registration

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** A patient can be created, searched, viewed and safely updated with auditability ✅; merge is auditable and non-destructive ✅ (un-merge deferred — BL-D-35); documents flow through StorageService ✅; patient.* permissions enforced with scope ✅; role-template mapping for the new permissions — **still open, needs the product owner** (DECISIONS_PENDING D30).
- **Scope / notes:** Delivered by BL-2.01 – BL-2.15 below. Source decisions: ADR-0019 – ADR-0024; DECISIONS_PENDING D30 – D41; report: `docs/PHASE2_REPORT.md`. Deferred by design (see BL-D-33 – BL-D-39): field-level encryption, matching tuning, un-merge, guardian/proxy access and patient self-service updates, patient photo display, a MinIO-free local S3, actor names in the audit tab. Timestamps for Phase 2 were recorded at minute precision from the working session (start approximate).

### BL-2.01 — Patient identity model, MRN & counters

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** 20 parallel registrations → 20 distinct MRNs ✅; concurrent registration with the same unique identifier → exactly one wins ✅; age is computed, never stored ✅; ADR-0019/0020.
- **Scope / notes:** Patient aggregate (organization-owned, facility associations, DOB + precision, controlled genders/identifier types); MRN from an atomic per-organization counter, format from settings; unique `{organizationId, mrn}`; unique identifiers enforced by a partial unique index. `modules/patients/patient.model.js`, `patient.rules.js`, `modules/numbering/counter.model.js`; shared `patient.js`.

### BL-2.02 — Registration & duplicate detection and review

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Possible/strong matches require an explicit review ✅; out-of-scope matches disclosed as count + level only ✅; nothing merged automatically ✅; the decision is stored and audited ✅; ADR-0021.
- **Scope / notes:** Register at an authorized facility/department; deterministic duplicate scoring (identifier, mobile, e-mail, DOB, name similarity, address); review screen "new vs existing"; acknowledgement + reason; unique-identifier hard stop. `duplicate.js`, `patient.service.js` (`register`, `duplicateCheck`); web `RegisterPatientPage`, `DuplicateReview`.

### BL-2.03 — Profile, contacts, guardians & identifiers

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Mass assignment refused ✅; sensitive identifiers masked in every response ✅; bounded child lists ✅; every change audited by field name (never value) ✅.
- **Scope / notes:** Demographic update (allow-listed), emergency contacts / guardians / attendants (one extensible model), identifiers with masking, facility association. `patient.service.js`, `patient.schemas.js`, `patient.dto.js`; web `PersonalTab`, `ContactsTab`, `EditPatientPage`.

### BL-2.04 — Patient lifecycle & soft archive

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Illegal transitions refused ✅; archive needs whole-footprint coverage + `patient.archive` ✅; audited with reason ✅.
- **Scope / notes:** Status transitions active/inactive/deceased/archived/merged through one transition table; `patient.update` vs `patient.archive`; patients are never hard-deleted. `transitionPermission` in `patient.rules.js`; `POST /patients/{id}/status`.

### BL-2.05 — Patient search & list

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** `explain` shows no COLLSCAN on 1 500 patients ✅; query-operator injection inert ✅; scope cannot be widened by filters ✅; read rate limiter ✅.
- **Scope / notes:** Server-side search by name, MRN, mobile, e-mail, identifier, DOB, status, facility, registration date; masked mobile; bounded, index-backed. `GET /patients`; indexes in `docs/DATABASE_GUIDELINES.md` §4.

### BL-2.06 — Patient documents (S3 + signed URLs)

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** No public URL (unsigned → 403, verified against a real S3 server) ✅; access audited ✅; type/size/magic-byte validation ✅; ADR-0022. Fixed a Phase 0 audit defect found on the way (see DEVELOPMENT_HISTORY).
- **Scope / notes:** Raw-body upload through the Phase 0 storage framework, metadata in `patient_documents`, signed 300 s attachment URLs, soft delete retaining the object, profile photo classification. `patient-document.*`; web `DocumentsTab`.

### BL-2.07 — Medical-profile & insurance reference foundation

- **Domain:** Patients · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Bounded lists ✅; replaced as a whole section with audit ✅; alerts shown in the workspace header ✅; EMR/billing explicitly out of scope.
- **Scope / notes:** Allergies, alerts, conditions and emergency notes as patient-reported baseline data (not an EMR); insurance references (≤ 5) without claims. `PUT /patients/{id}/medical-profile`, `/insurance`; web `MedicalTab`.

### BL-2.08 — Patient timeline foundation

- **Domain:** Patients · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Mutation hooks throw ✅; viewers only see event types they may see ✅; later modules register types without editing this module ✅; ADR-0023.
- **Scope / notes:** Append-only timeline with registry-driven event types and a per-type permission, ready for later modules to contribute events. `patient-timeline.*`; shared `TIMELINE_EVENT_TYPES`; web `TimelineTab`.

### BL-2.09 — Controlled patient merge

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Non-destructive ✅; atomic with a rollback test ✅; concurrent merge → one winner ✅; cross-organization refused ✅; `patient.merge` delegation-restricted ✅; ADR-0024. **Un-merge is not built** (BL-D-35).
- **Scope / notes:** Preview (audited) → confirm with typed duplicate MRN + reason ≥ 10 → one transaction; the duplicate is kept as `merged`; participants registry re-points other modules' records; merge record. `patient-merge.service.js`; web `MergePage`.

### BL-2.10 — Patient self-access & `/me` identity

- **Domain:** Identity · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** A patient reads only their own record ✅; staff endpoints 403 for a patient token ✅ (also verified live with a mobile login); guardians have no access ✅; read-only (BL-D-36).
- **Scope / notes:** `users.patientId` ⇄ `patients.userId` link; `/me/patient*` endpoints without a patient id; `/auth/me` returns the linked patient; portal account creation by staff. `patient-self.service.js`, `me.routes.js`, `user.service.js#createPatientAccount`.

### BL-2.11 — Web patient application

- **Domain:** Web · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Verified in a real browser: register with duplicate review → contact → document upload → signed link → timeline → audit; a Main-only user sees no North patient and no merge/documents/audit UI ✅; loading/empty/error/validation states ✅.
- **Scope / notes:** Patients list, registration with duplicate review, patient workspace (Overview, Personal, Contacts & IDs, Documents, Medical, Timeline, Access & audit), edit, merge — permission-aware. `Frontend/Web/src/features/patients/*`; 161 web tests.

### BL-2.12 — Flutter patient profile

- **Domain:** Mobile · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Repository has only `/me` endpoints ✅; non-patients do not see the entry ✅; widget tests + `flutter analyze` clean ✅; not run on a physical device (BL-D-19).
- **Scope / notes:** Signed-in patient sees their own profile, emergency contacts, allergies/alerts and documents (opened through signed URLs). `App/lib/features/patient/*`; 67 Flutter tests.

### BL-2.13 — Demo seed data for Phase 2

- **Domain:** Platform · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** Idempotent ✅; refused in production ✅; all synthetic ✅.
- **Scope / notes:** 10 synthetic patients (`DEMO-000001…`, incl. duplicate pair, archived, deceased, merged-ready, minor, approximate age), `records@` officer, `patient001@` portal login. `seedDemoPatients`, `ensureRecordsRole`.

### BL-2.14 — Phase 2 API documentation (OpenAPI)

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** The drift test fails on any undocumented route ✅.
- **Scope / notes:** Every patient endpoint documented incl. the raw upload and `/me/patient*`. `Backend/src/docs/openapi-patients.js`.

### BL-2.15 — Phase 2 tests and security review

- **Domain:** Quality · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T22:25:00+05:30 · **Completed:** 2026-10-03T23:45:00+05:30
- **Depends on:** BL-1.00
- **Acceptance criteria:** See `docs/SECURITY.md` Phase 2 review (S1–S14) and `docs/PHASE2_REPORT.md`.
- **Scope / notes:** Unit + API integration + web + Flutter + real-browser E2E; security review table. Suites `phase2-patients/documents/merge/hardening/seed`.

### BL-3.00 — Phase 3: Appointments, Reception & OPD

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-2.00
- **Acceptance criteria:** Reception can take a patient from registration to the doctor queue ✅; a doctor can complete an OPD encounter ✅; reception cannot edit clinical data ✅; the patient sees their own appointments in the mobile app ✅.
- **Scope / notes:** Delivered by BL-3.01 – BL-3.19 below, which also lay the foundation of Phase 4's clinical core (notes, vitals, diagnoses, prescriptions, orders — see BL-4.00). Source decisions: ADR-0025 – ADR-0030; DECISIONS_PENDING D42 – D52; report: `docs/PHASE3_REPORT.md`. Deferred by design (BL-D-40 – BL-D-49): patient self-booking, notification channels and the Flutter inbox, cross-facility booking, terminology/formulary, bundle splitting, a waiting-room display, overbooking/waitlists, an Android/device pass, consultation version history, clinical overview polish. Timestamps for Phase 3 were recorded from the working session at approximate precision (the first part of the session was not logged).

### BL-3.01 — Provider schedules, blocks & availability

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Slots are computed from the weekly pattern minus blocks and live bookings ✅; one active pattern per provider per place ✅; DST-safe (`zoned.js` unit tests) ✅; schedule and block changes audited ✅.
- **Scope / notes:** `modules/scheduling`: `doctor_schedules`, `schedule_blocks`, `availability.service.js`, places/providers lookups, `/schedules*`. ADR-0025.

### BL-3.02 — Appointment domain

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Book / confirm / cancel / no-show / reschedule with a transition table ✅; 20 concurrent bookings of one slot → exactly one wins ✅; reschedule keeps both rows linked ✅; every state change audited with history ✅.
- **Scope / notes:** `modules/appointments` (+ `/me/appointments*`). Per-provider-day lock + partial unique index. ADR-0025.

### BL-3.03 — Appointments web: list, calendar, booking wizard, detail

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Five-step wizard validates each step ✅; server refuses a taken slot and the UI recovers ✅; list filters live in the URL ✅; day/week grid ✅; actions follow server hints and permissions ✅.
- **Scope / notes:** `features/appointments`, `features/scheduling` (schedule editor, blocks), clinical design-system components.

### BL-3.04 — OPD registration, check-in & walk-in

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Check-in creates encounter + queue token in one transaction ✅; double check-in → one token ✅; walk-in for a patient with an appointment today refused with a pointer ✅; reception cannot read or write clinical content ✅.
- **Scope / notes:** `modules/opd/visit.service.js` (`checkIn`, `registerWalkIn`, `openDirect`), `features/opd` (front desk, walk-in).

### BL-3.05 — Queue domain

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Server-ordered queue (priority, arrival, token) ✅; atomic call-next — two doctors get different patients ✅; priority change needs a reason ✅; skip/requeue/reassign/cancel with transition table ✅; one active patient per provider ✅.
- **Scope / notes:** `queue.model.js`, `visit.service.js`. ADR-0026.

### BL-3.06 — Queue board & real-time signals

- **Domain:** OPD · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Board shows ordered groups, priority, delay and counts ✅; changes arrive without refresh via permission-gated channels with ids/status/token only ✅ (integration test + verified live in the browser); nurse sees no actions ✅.
- **Scope / notes:** `/opd/queue` web page, `useRealtimeEvent`, channels `queue`/`appointments`/`encounters`.

### BL-3.07 — Encounter domain

- **Domain:** Clinical · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** OPD encounter lifecycle registered → waiting → in_consultation → completed/cancelled ✅; encounter, queue entry and appointment move together ✅; completion guards ✅; frozen once completed ✅.
- **Scope / notes:** `modules/encounters`, completion-guard registry. ADR-0027.

### BL-3.08 — Doctor workspace & consultation

- **Domain:** Clinical · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Structured consultation with autosave and explicit save ✅; stale save → 409 and the doctor’s text is kept ✅; unsaved-changes protection ✅; read-only for non-owners and completed visits ✅; completion dialog surfaces the draft-prescription rule ✅.
- **Scope / notes:** `features/encounters` (workspace, `useConsultationDraft`, tabs), `PUT /encounters/{id}/consultation`. ADR-0027.

### BL-3.09 — Vitals

- **Domain:** Clinical · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Range-validated at keyboard and server ✅; immutable, void with a reason ✅; BMI derived ✅; no interpretation or alerts ✅.
- **Scope / notes:** `vitals.service.js`, `VitalCard`, vitals drawer.

### BL-3.10 — Diagnoses

- **Domain:** Clinical · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Free text + optional code ✅; one active primary per visit (index + 409) ✅; void with reason ✅; audit has no diagnosis text ✅.
- **Scope / notes:** `diagnosis.service.js`, `DiagnosisTab`. ADR-0028.

### BL-3.11 — Prescription foundation

- **Domain:** Clinical · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** One draft per encounter ✅; issue needs a complete item and freezes the record ✅; cancel with reason ✅; printable sheet ✅; no pharmacy, interaction or dose checking (by design) ✅.
- **Scope / notes:** `prescription.service.js`, `PrescriptionTab`, `/prescriptions/:id/print`. ADR-0028.

### BL-3.12 — Clinical-order foundation

- **Domain:** Clinical · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Request/cancel an order (lab, radiology, pharmacy, procedure) bound to the encounter ✅; no fulfilment (Phases 5–7) ✅.
- **Scope / notes:** `order.service.js`, `OrdersTab`.

### BL-3.13 — Timeline integration & merge participation

- **Domain:** Patients · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Operational and clinical events appear on the patient timeline, each visible only with its permission ✅; merge re-points all Phase 3 records ✅.
- **Scope / notes:** Shared timeline registry additions; merge participants registered in `container.js`. ADR-0029.

### BL-3.14 — Phase 3 RBAC, security & audit hardening

- **Domain:** Security · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Cross-tenant/facility/department ids are 404 ✅; forbidden-but-visible is 403 + `ACCESS_DENIED` ✅; mass-assignment and injection refused ✅; audit rows name fields/ids only, asserted over the whole collection ✅; new audit events and permissions documented ✅.
- **Scope / notes:** `phase3-security` suite; `docs/SECURITY.md` Phase 3 review; role templates (D43).

### BL-3.15 — Flutter patient appointments

- **Domain:** Mobile · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Patient sees upcoming, history and visits through `/me/*` only ✅; loading/empty/error/pull-to-refresh/large-text states ✅; widget tests ✅; built and exercised on the iOS simulator ✅. Android build not attempted (BL-D-47).
- **Scope / notes:** `App/lib/features/appointments`, home "next appointment" card.

### BL-3.16 — Notification foundation

- **Domain:** Platform · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** In-app inbox, provider-abstracted channel registry ✅; appointment notices to the patient ✅; a failing channel never fails the booking ✅; web bell is server-backed ✅.
- **Scope / notes:** `modules/notifications`. ADR-0030.

### BL-3.17 — Demo seed data for Phase 3

- **Domain:** Platform · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Second doctor, department schedules, demo data for the walk-through ✅; seed is idempotent ✅.
- **Scope / notes:** `seed.service.js` (`seedDemoSchedules`, `doctor2@demo.example`).

### BL-3.18 — Phase 3 API documentation (OpenAPI)

- **Domain:** Platform · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Every mounted route is documented (drift test) ✅; conflict codes documented ✅.
- **Scope / notes:** `Backend/src/docs/openapi-clinical.js`, `docs/API_CONVENTIONS.md` §9.

### BL-3.19 — Phase 3 tests, E2E, visual QA and security review

- **Domain:** Quality · **Priority:** P0 · **Status:** Done
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-03T23:45:00+05:30 · **Completed:** 2026-10-04T21:30:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** See `docs/PHASE3_REPORT.md` for what was run and what was not.
- **Scope / notes:** Backend suites `phase3-*`, unit `phase3-rules`, web `phase3.test.jsx` + `clinical.test.jsx`, Flutter `appointments_test.dart`.

### BL-4.00 — Phase 4: Diagnostics (Laboratory + Radiology)

- **Domain:** Diagnostics · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** A doctor orders investigations; the laboratory collects, receives, resolves, enters, verifies (and, with a reason, amends) results; radiology schedules, performs, reports and verifies studies; the doctor reviews; the patient sees what is released; every step is permission-controlled, scope-isolated, audited, on the patient timeline and concurrency-safe. Items BL-4.01 – BL-4.15 below carry the detail.
- **Scope / notes:** **Re-scoped by the product owner on 2026-10-07**: Phase 4 became Diagnostics and replaces the roadmap's Phase 5 (Laboratory, BL-5.00) and Phase 6 (Radiology, BL-6.00) scope. The EMR remainder of the old Phase 4 (problem list, allergies, procedures, templates) moves to BL-D-54. Decisions: ADR-0032 – ADR-0036; DECISIONS_PENDING D53 – D62; report: `docs/PHASE4_REPORT.md`. Not built: pharmacy, IPD, OT, billing, PACS/DICOM server, external lab/radiology integrations.

### BL-4.01 — Diagnostic catalog and configurable lookups

- **Domain:** Diagnostics · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.02 — Diagnostic orders: placing, derived lifecycle, cancel, accept/reject

- **Domain:** Diagnostics · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.03 — Laboratory specimens, accession numbers and labels

- **Domain:** Laboratory · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.04 — Laboratory results: entry, verification, return and amendment

- **Domain:** Laboratory · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.05 — Laboratory report (composed, printable)

- **Domain:** Laboratory · **Priority:** P1 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.06 — Radiology scheduling and studies

- **Domain:** Radiology · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.07 — Radiology reporting, verification and amendment

- **Domain:** Radiology · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.08 — Doctor diagnostics workspace and result review

- **Domain:** Diagnostics · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.09 — Patient diagnostics (workspace tab, timeline, self view)

- **Domain:** Diagnostics · **Priority:** P1 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.10 — Diagnostic attachments in private object storage

- **Domain:** Diagnostics · **Priority:** P1 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.11 — Diagnostics real-time signals and notifications

- **Domain:** Platform · **Priority:** P1 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.12 — Diagnostics web workspaces and shared clinical components

- **Domain:** Web · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.13 — Flutter patient diagnostics

- **Domain:** Mobile · **Priority:** P1 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.14 — Diagnostics RBAC, security, audit and OpenAPI

- **Domain:** Security · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-4.15 — Phase 4 tests, E2E, visual QA, accessibility baseline and Phase 3 regression

- **Domain:** Platform · **Priority:** P0 · **Status:** In progress
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Implementation started:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** See `docs/PHASE4_REPORT.md` (verified items are ticked there when the phase closes).
- **Scope / notes:** ADR-0032 – ADR-0036.

### BL-5.00 — Phase 5: Laboratory

- **Domain:** Laboratory · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** A lab order moves doctor order → sample → result → verification → published report, with abnormal-result handling and audit at each step.
- **Scope / notes:** Lab catalog; orders; sample collection and tracking; technician worklist; result entry; verification; report generation; patient/doctor report access; optional equipment integration foundation.

### BL-6.00 — Phase 6: Radiology

- **Domain:** Radiology · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** Radiology workflow is traceable from order to final report.
- **Scope / notes:** Radiology catalog; orders; scheduling; technician worklist; report drafting/verification/publishing; PACS/DICOM integration boundary; patient/doctor report access.

### BL-7.00 — Phase 7: Pharmacy & Inventory

- **Domain:** Pharmacy · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-4.00
- **Acceptance criteria:** Prescription → dispensing → stock movement is consistent (transactional) and auditable; stock cannot go negative without an explicit authorised adjustment.
- **Scope / notes:** Medicine catalog; prescription queue; dispensing; batch/expiry; stock ledger; purchase requests/orders; goods receipt; transfers; returns; low-stock and expiry alerts.

### BL-8.00 — Phase 8: IPD, Wards, Rooms, Beds & Nursing

- **Domain:** IPD · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00, BL-4.00
- **Acceptance criteria:** A patient can be admitted, allocated a bed, managed by nursing workflows and prepared for discharge; bed occupancy is never double-booked.
- **Scope / notes:** Admission; ward/room/bed configuration; bed allocation; transfers; nursing dashboard; vitals; medication administration; nursing notes; care tasks; discharge preparation; bed-status real-time channel.

### BL-9.00 — Phase 9: Operation Theatre

- **Domain:** OT · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-8.00
- **Acceptance criteria:** A surgical case can be scheduled and tracked end-to-end with resource and clinical records.
- **Scope / notes:** OT rooms; procedure requests; surgery scheduling; staff/resource allocation; pre-op checklist; intra-op documentation; consumables; post-op workflow; OT utilization.

### BL-10.00 — Phase 10: Billing, Payments & Insurance/TPA

- **Domain:** Billing · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00, BL-5.00, BL-6.00, BL-7.00, BL-8.00
- **Acceptance criteria:** Clinical services generate controlled financial records; payments and claims are traceable; money is integer minor units; refunds need approval permission and audit.
- **Scope / notes:** Service catalog/pricing; estimates; invoices; packages; discounts/taxes; payments; receipts; refunds; outstanding balances; insurance eligibility/pre-auth; claims and settlement; reconciliation.

### BL-11.00 — Phase 11: HR, Staff & Administration

- **Domain:** HR · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-1.00
- **Acceptance criteria:** The hospital can manage its operational workforce and access controls.
- **Scope / notes:** Staff master; designations; shifts; rosters; attendance; leave; credentials; staff documents; administrative reports.

### BL-12.00 — Phase 12: Notifications & Communication

- **Domain:** Notifications · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-1.00
- **Acceptance criteria:** Critical workflow notifications are configurable and observable; delivery failures retry and are visible; forgot/reset password and OTP verification delivered through this channel (BL-D-03).
- **Scope / notes:** In-app notifications; push (FCM/APNs behind NotificationService); email; SMS; WhatsApp where approved; templates; triggers; reminders; escalation rules; delivery tracking/retries; background worker (apps/worker) with Redis queue.

### BL-13.00 — Phase 13: Reports, Analytics & Management

- **Domain:** Analytics · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00, BL-3.00, BL-5.00, BL-6.00, BL-7.00, BL-8.00, BL-9.00, BL-10.00
- **Acceptance criteria:** Management receives permission-aware, consistent operational and financial insights; exports are permissioned and audited (EXPORT_CREATED).
- **Scope / notes:** Operational dashboards; clinical reports; lab/radiology KPIs; bed occupancy; OT utilization; pharmacy/inventory analytics; revenue/collection dashboards; exports (audited); role-aware analytics; charts in the design system.

### BL-14.00 — Phase 14: Integrations

- **Domain:** Integrations · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-10.00, BL-5.00, BL-6.00
- **Acceptance criteria:** Each integration is isolated behind an adapter, has retries/error handling, and cannot corrupt core records when unavailable.
- **Scope / notes:** Payment gateway; accounting software; insurance/TPA APIs; PACS/DICOM; lab equipment; government/health portals; external drug databases; telemedicine providers.

### BL-15.00 — Phase 15: Patient Mobile Completion

- **Domain:** Mobile · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00, BL-3.00, BL-4.00, BL-5.00, BL-6.00, BL-7.00, BL-10.00, BL-12.00
- **Acceptance criteria:** A patient can complete the intended digital journey without relying on internal staff for routine visibility.
- **Scope / notes:** Appointments; reports; prescriptions; billing/payment; notifications; documents; follow-up; support; sessions & security screen; biometric unlock option.

### BL-16.00 — Phase 16: Security, Compliance, Performance & Hardening

- **Domain:** Security · **Priority:** P0 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-1.00, BL-2.00, BL-3.00, BL-4.00, BL-5.00, BL-6.00, BL-7.00, BL-8.00, BL-9.00, BL-10.00, BL-11.00, BL-12.00, BL-13.00, BL-14.00, BL-15.00
- **Acceptance criteria:** The system meets defined production-readiness criteria under expected load and failure conditions; restore rehearsed; pen-test findings closed.
- **Scope / notes:** Security testing; RBAC penetration checks; file security; rate-limit tuning; backup/restore verification; load testing; database/index optimization; cache policy validation; observability; disaster recovery; release/rollback procedures.

### BL-17.00 — Phase 17: Production Launch & Operational Excellence

- **Domain:** Operations · **Priority:** P0 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-16.00
- **Acceptance criteria:** Production launch is controlled, observable and supported by documented operational procedures.
- **Scope / notes:** UAT; data migration where required; training; runbooks (incl. incident response); monitoring dashboards; alerting; support process; release management; post-launch review; backlog re-prioritisation.

## Discovered requirements and risks (found during Phase 0)

### BL-D-01 — Multi-factor authentication

- **Domain:** Identity · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-D-03
- **Acceptance criteria:** TOTP (and/or OTP) enrolment, verification at login, recovery codes, per-role enforcement policy, audit events, mobile+web flows.
- **Scope / notes:** Pages §3 lists MFA/2FA verification and Security Settings → MFA policy.

### BL-D-02 — Breached-password screening

- **Domain:** Security · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.04
- **Acceptance criteria:** New/changed passwords are checked against a breached-password corpus (offline k-anonymity or local list) with a clear message; decision on argon2id recorded.
- **Scope / notes:** Password policy is length/similarity-based only; NIST recommends screening against known-breached passwords. Evaluate argon2id at the same time (ADR-0012).

### BL-D-03 — Forgot/reset password and OTP verification

- **Domain:** Identity · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 12
- **Acceptance criteria:** Single-use, short-lived, hashed reset tokens; no account enumeration; rate-limited; all sessions revoked on reset; audited; web + mobile screens.
- **Scope / notes:** Pages §3: Forgot Password, Reset Password, Verify OTP. Needs email/SMS delivery (Phase 12).

### BL-D-04 — Hospital/branch selector in the shell

- **Domain:** Web · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 1
- **Acceptance criteria:** Users with multiple scopes can switch context; selection filters lists and is sent as scope context; audited for sensitive actions.
- **Scope / notes:** Pages §2.1 requires it; needs organization/facility APIs.

### BL-D-05 — Post-upload verification of direct-to-S3 uploads

- **Domain:** Files · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.08, Phase 2
- **Acceptance criteria:** After upload the server verifies the object (size, magic bytes, optional scan) before it is attached to a record; unverified objects are quarantined/expired.
- **Scope / notes:** Signed uploads bypass server-side magic-byte checks; the declared type is only enforced by the signature.

### BL-D-06 — Malware scanning for uploads

- **Domain:** Security · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.08
- **Acceptance criteria:** Chosen scanner (ClamAV or S3 malware protection) wired in; infected files rejected/quarantined with audit; failure mode defined (fail closed for new uploads).
- **Scope / notes:** StorageService has a no-op scanner hook; hospitals handle externally sourced documents.

### BL-D-07 — Audit retention, archival and DB-level append-only

- **Domain:** Audit & Compliance · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.07
- **Acceptance criteria:** MongoDB role limited to insert/find on audit_logs in staging/production; retention/archival policy implemented and tested; restore of archived audit data demonstrated.
- **Scope / notes:** Application enforces append-only; production DB user must also be unable to update/delete audit rows; retention is a compliance decision.

### BL-D-08 — Dual-key JWT signing rotation

- **Domain:** Security · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.04
- **Acceptance criteria:** Verify with current + previous key during a rotation window; documented rotation runbook; test for zero forced logouts beyond one refresh.
- **Scope / notes:** Rotating JWT_ACCESS_SECRET currently invalidates all access tokens.

### BL-D-09 — Metrics, error tracking and tracing

- **Domain:** Observability · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.03
- **Acceptance criteria:** Metrics exported (CloudWatch EMF or Prometheus) incl. request latency, DB latency, cache stats, socket count; error tracking for API/web/mobile; actionable alerts documented; measurements inform whether per-request session reads need caching (ADR-0003).
- **Scope / notes:** Tech Stack §19 lists API/DB latency, auth events, cache hit/miss, WebSocket connections, job metrics, error tracking. Only logs exist today.

### BL-D-10 — Socket.IO Redis adapter for multi-instance

- **Domain:** Platform · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.10, BL-0.09
- **Acceptance criteria:** With REDIS_ENABLED and >1 instance, events reach clients on other instances; LB stickiness documented; degraded behaviour without Redis defined and tested.
- **Scope / notes:** Real-time works on one API instance only.

### BL-D-11 — Automated browser E2E suite

- **Domain:** Quality · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.12
- **Acceptance criteria:** Playwright (or equivalent) suite in tests/e2e covering login, scoped navigation, forbidden routes, session expiry, forced password change; runs in CI against the compose stack.
- **Scope / notes:** The web flow was verified manually in a real browser; no automated cross-app E2E exists.

### BL-D-12 — Push notification provider (FCM/APNs)

- **Domain:** Mobile · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 12
- **Acceptance criteria:** Device token registration API, FCM/APNs integration behind the interface, permission UX, foreground/background handling, tokens revoked at logout.
- **Scope / notes:** NotificationService is an interface with a no-op implementation.

### BL-D-13 — Pin GitHub Actions to commit SHAs

- **Domain:** Platform · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.16
- **Acceptance criteria:** All third-party actions pinned to SHAs, kept current by Dependabot; policy documented.
- **Scope / notes:** Workflows reference major version tags.

### BL-D-14 — Move to ESLint 10

- **Domain:** Platform · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.01
- **Acceptance criteria:** Upgrade when plugins support it; lint config migrated; CI green.
- **Scope / notes:** ESLint 9 is pinned because eslint-plugin-react does not support 10 yet (ADR-0014).

### BL-D-15 — Mobile sessions & security screen

- **Domain:** Mobile · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 15
- **Acceptance criteria:** List/revoke own sessions, change password, optional biometric re-auth; tests.
- **Scope / notes:** Web has a sessions page; mobile does not.

### BL-D-16 — Zero-downtime deployment

- **Domain:** Platform · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.15, BL-D-20
- **Acceptance criteria:** Blue/green or rolling release with pre-switch health verification; rollback without user-visible failure; rehearsal in CI.
- **Scope / notes:** Single-host recreate causes a brief interruption and a failed release is briefly live before rollback.

### BL-D-17 — Web: charts and file upload/download components

- **Domain:** Web · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 2, Phase 13
- **Acceptance criteria:** Accessible chart components with table fallback; upload component with progress/validation/signed-URL flow; download with permission checks.
- **Scope / notes:** Tech Stack §3 lists charts and file upload/download; no data/modules need them yet.

### BL-D-18 — Database migration runner

- **Domain:** Data · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.06
- **Acceptance criteria:** Versioned migrations with a schema_migrations collection, run before the API starts, backward compatible; CI test applying all migrations to an empty and a seeded DB.
- **Scope / notes:** No migrations exist yet; policy is written in DATABASE_GUIDELINES §6.

### BL-D-19 — Mobile release pipeline and device verification

- **Domain:** Mobile · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.14
- **Acceptance criteria:** Android emulator + physical iOS/Android verification incl. Keychain/Keystore persistence; signed AAB/IPA built in CI; store submission checklist.
- **Scope / notes:** Builds were produced locally; the app was run on an iOS simulator only (unsigned: Keychain unavailable → in-memory fallback exercised).

### BL-D-20 — Verify pipelines and infrastructure on real GitHub/AWS

- **Domain:** Platform · **Priority:** P0 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.16, BL-0.15
- **Acceptance criteria:** First staging deploy performed end to end via deploy.yml; environments/secrets/reviewers configured; ALB health checks, Secrets Manager rendering, S3/IAM/CORS and MongoDB hardening (SECURITY §9) verified; fixes folded back.
- **Scope / notes:** Workflows and deploy scripts have been validated and rehearsed locally but never executed on GitHub Actions or AWS.

### BL-D-21 — Accessibility audit of the web shell

- **Domain:** Web · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.12
- **Acceptance criteria:** WCAG 2.1 AA audit with axe in CI + manual keyboard/screen-reader pass; findings fixed; contrast verified for both themes.
- **Scope / notes:** Semantic landmarks, labels, focus styles and aria are implemented and unit-tested, but no automated axe/manual screen-reader audit has been run.

### BL-D-22 — Language preference / i18n

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 1
- **Acceptance criteria:** Message catalogs, locale switching in web and mobile, date/number formatting by locale.
- **Scope / notes:** Pages §2.1 lists language preference; the user model stores `preferences.locale` only.

### BL-D-23 — Permission-aware global search

- **Domain:** Web · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 2
- **Acceptance criteria:** Search across permitted domains only; results never leak out-of-scope records; keyboard-first UX.
- **Scope / notes:** Pages §20; needs searchable domains.

### BL-D-24 — Shell extras: tasks, help, breadcrumbs, quick-create, keyboard shortcuts

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** Phase 1
- **Acceptance criteria:** Implemented per module needs; shortcuts documented and accessible.
- **Scope / notes:** Pages §2.1 lists them; they need modules to point at.

### BL-D-25 — Image provenance: SBOM and signing

- **Domain:** Platform · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T13:50:00+05:30 · **Completed:** —
- **Depends on:** BL-0.16
- **Acceptance criteria:** SBOM published per image; images signed (cosign) and verified at deploy.
- **Scope / notes:** Images are scanned but not signed and carry no SBOM.

### BL-D-26 — Organization units & billable services model (wards, rooms, beds, services)

- **Domain:** Master data · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00, BL-8.00, BL-10.00
- **Acceptance criteria:** Units/services modelled as separate collections referencing `departmentId`, following ADR-0018 conventions; no change to existing collections.
- **Scope / notes:** Deliberately deferred in ADR-0016 until a workflow needs them (decision D26).

### BL-D-27 — User invitations and credential delivery (e-mail / SMS)

- **Domain:** Identity · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-12.00
- **Acceptance criteria:** Administrators no longer see a temporary password; the user receives a single-use, expiring link; delivery is audited.
- **Scope / notes:** Phase 1 hands a one-time temporary password to the administrator (decision D23).

### BL-D-28 — Lower-scope users reading their own parent records (placement read)

- **Domain:** Identity · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-1.09
- **Acceptance criteria:** A department-scoped user can read the name of their own facility without gaining facility-level access.
- **Scope / notes:** A department grant never covers a facility-level record (found when verifying department isolation; decision D25).

### BL-D-29 — Unbounded-organization session listing (replace the 5 000-user bound)

- **Domain:** Identity · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-1.10
- **Acceptance criteria:** Administrator session lists work for organizations of any size without resolving user ids first (filter by `organizationId`/scope index on sessions).
- **Scope / notes:** `sessions.service.js` resolves visible users (≤ 5 000) then filters sessions by `userId`.

### BL-D-30 — Restrict assignable roles by user type (Patient role)

- **Domain:** Identity · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** The Patient system role can only be given to `userType: patient`; staff roles cannot be given to patients.
- **Scope / notes:** Seen in the UI: the Patient role is offered when assigning a staff role (decision D29). **Phase 2 update:** patient users are now linked to patient records (`users.patientId`); `/me/patient*` returns data only when the link agrees on both sides, so a staff user given the Patient role sees nothing — the exposure stays harmless, the restriction is still wanted.

### BL-D-31 — Per-organization security policy (password / session) and self-service profile

- **Domain:** Identity · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-1.11
- **Acceptance criteria:** Organizations may tighten (never loosen) password length/session lifetimes; users edit their own name/phone/preferences.
- **Scope / notes:** Phase 1 shows the policy read-only because it is deployment configuration (decision D5).

### BL-D-32 — Server-provided assignable-scope endpoint for the admin UI

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T21:55:00+05:30 · **Completed:** —
- **Depends on:** BL-1.09
- **Acceptance criteria:** The scope picker asks the API which scope levels the caller may grant instead of inferring from grants.
- **Scope / notes:** The UI currently hides levels from the caller's own grants; the API remains the authority.

### BL-D-33 — Field-level encryption of sensitive patient identifiers

- **Domain:** Security · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** Government-style identifiers (and other values flagged `sensitive`) are encrypted at rest with a managed key while remaining searchable by a blind index.
- **Scope / notes:** Identifiers are masked in every response but stored as normalized plaintext keys (needed for uniqueness and duplicate search). Needs a KMS decision (D9/D10).

### BL-D-34 — Duplicate-matching tuning and review queue

- **Domain:** Patients · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** Scoring thresholds are tuned against real registration data; a back-office queue lists unresolved strong matches for records officers.
- **Scope / notes:** Phase 2 thresholds (D41) were validated on synthetic data only.

### BL-D-35 — Un-merge (reversal of a patient merge)

- **Domain:** Patients · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** A records supervisor can reverse a merge: records re-pointed by the merge return to the original patient, with audit.
- **Scope / notes:** Merge is non-destructive and keeps `moved` ids to make this possible; participants need an `unmerge` hook (ADR-0024).

### BL-D-36 — Guardian / proxy access and patient self-service updates

- **Domain:** Patients · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** A legal guardian can act for a minor/incapacitated patient with consent and identity proofing; patients can request profile changes that staff approve.
- **Scope / notes:** Phase 2 stores guardians as data only (D36) and keeps self-access read-only (D37).

### BL-D-37 — Patient photo and document preview in the UIs

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** Profile photo shown in the workspace header and Flutter profile; inline preview for images/PDF through the signed URL.
- **Scope / notes:** The `profile_photo` classification and `GET /patients/{id}/photo` exist; neither UI renders it yet (downloads are forced `attachment`).

### BL-D-38 — Local S3 for development without MinIO

- **Domain:** Platform · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** `docker compose --profile s3` starts an S3-compatible service from an obtainable image; `s3-live.test.js` and document E2E run against it.
- **Scope / notes:** The MinIO images could not be pulled in the Phase 2 environment (access denied); the E2E used `zenko/cloudserver` instead.

### BL-D-39 — Resolve actor names in the patient audit tab

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-03T23:30:00+05:30 · **Completed:** —
- **Depends on:** BL-2.00
- **Acceptance criteria:** The Access & audit tab shows the actor's name/role instead of a short user reference.
- **Scope / notes:** Needs a scoped, minimal user lookup that does not widen user visibility.

### BL-D-40 — Patient self-booking and cancellation

- **Domain:** OPD · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** Patients can book/cancel from the app within clinic rules (`self.appointment.create/cancel`).
- **Scope / notes:** Needs the policies first (cancellation window, who may be booked, no-show handling) — D42; Phase 15.

### BL-D-41 — Notification channels, reminders and the Flutter inbox

- **Domain:** Platform · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** E-mail/SMS/push providers behind the notification registry; appointment reminders; staff alerts; the mobile app shows the inbox.
- **Scope / notes:** ADR-0030; Phase 12. Needs templates and consent.

### BL-D-42 — Cross-facility appointment booking and transfers

- **Domain:** OPD · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** A scheduler can book at a facility they do not work at; a visit can be transferred between departments.
- **Scope / notes:** Booking uses the places the caller holds the permission at; org-wide scheduling needs an explicit rule.

### BL-D-43 — Clinical terminology and decision support

- **Domain:** Clinical · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** Medication formulary and ICD/SNOMED search behind the existing free-text + code fields; allergy, interaction and dose checks.
- **Scope / notes:** D45; Phase 4/7 — licensing and clinical sign-off required.

### BL-D-44 — Web bundle: split the main chunk

- **Domain:** Web · **Priority:** P3 · **Status:** Done
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** 2026-10-07T15:00:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** The main chunk is substantially smaller and area code loads on demand ✅ (551 → 368 kB raw, 165 → 118 kB gzip; the production build no longer emits the chunk-size warning). Delivered by BL-D-50 (administration and patients are now lazy chunks, `socket.io-client` loads on first use).
- **Scope / notes:** Vendor splitting (react/router in their own long-cached chunk) is not needed to clear the warning and is left out.

### BL-D-45 — Waiting-room display board and token SMS

- **Domain:** OPD · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** A read-only public screen showing called tokens, without names.
- **Scope / notes:** Needs a token-only, unauthenticated-safe design (kiosk credential) — not built.

### BL-D-46 — Appointment extras: overbooking, waitlist, recurring, per-type durations

- **Domain:** OPD · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** Configurable overbooking, a waitlist for full days, recurring follow-ups, durations per appointment type.
- **Scope / notes:** D47 chose strict rules.

### BL-D-47 — Android build and a physical-device pass for the Flutter appointment screens

- **Domain:** Mobile · **Priority:** P2 · **Status:** In progress
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** The patient screens run on a physical iOS and Android device. Android debug and release APKs build ✅ (2026-10-07); the debug build installed and ran on an Android 15 emulator: sign-in as a patient, home, next-appointment empty state, appointments tabs ✅. Physical devices ☐; appointment/visit data states on Android ☐ (covered by widget tests and the iOS run).
- **Scope / notes:** The release APK is signed with the debug key (no release keystore yet). On the emulator the guest could not reach `10.0.2.2` ("Network is unreachable"); `adb reverse tcp:4000 tcp:4000` with `API_BASE_URL=http://localhost:4000` works.

### BL-D-48 — Consultation version history and collaborative editing

- **Domain:** Clinical · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** Previous consultation versions can be viewed/compared; concurrent editors are merged rather than blocked.
- **Scope / notes:** ADR-0027 stores the current draft only; the audit trail records field names, not text.

### BL-D-49 — Clinical overview polish

- **Domain:** Web · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-04T21:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** The vitals trend shows a value for a single reading; charts for more vitals; sidebar phase labels do not wrap (✅ fixed 2026-10-07 — the label wraps, the badge stays on one line).
- **Scope / notes:** Cosmetic findings from the Phase 3 visual QA.

### BL-D-50 — Performance, responsiveness and resilience hardening (web, API, app)

- **Domain:** Platform · **Priority:** P1 · **Status:** Done
- **Discovered:** 2026-10-07T14:00:00+05:30 · **Implementation started:** 2026-10-07T14:10:00+05:30 · **Completed:** 2026-10-07T15:00:00+05:30
- **Depends on:** BL-3.00
- **Acceptance criteria:** Existing UI and workflows preserved ✅; web reads go through a shared stale-while-revalidate cache with request de-duplication, bounded retry and invalidation after writes ✅; every web request has a timeout and identical in-flight writes are collapsed ✅; area chunks load on demand with preloading ✅; polling pauses while the tab is hidden ✅; static assets and API JSON are compressed (not `/auth`) ✅; a real contrast failure and touch-target sizes fixed ✅; Flutter reads retry a bounded number of times, timeouts are reported plainly and lists refresh on app resume ✅; tests added for the cache, client resilience, polling and resume refresh ✅; no API contract or database change ✅.
- **Scope / notes:** ADR-0031; `lib/queryClient.js`, `lib/useApiGet.js`, `lib/usePolling.js`, `lib/apiClient.js`, `app/preload.js`, `features/*/pages.js`; nginx template; `visit.service.js` (summary counts in parallel); Flutter `ApiClient`, `PagedFeed`, `ResumeRefresh`. Measured before/after in `DEVELOPMENT_HISTORY.md`.

### BL-D-51 — Production web build publishes source maps

- **Domain:** Security · **Priority:** P2 · **Status:** Planned
- **Discovered:** 2026-10-07T14:30:00+05:30 · **Completed:** —
- **Depends on:** BL-D-50
- **Acceptance criteria:** Source maps are either not served publicly or are uploaded to an error-tracking service and removed from the image.
- **Scope / notes:** `vite.config.js` sets `build.sourcemap: true`; the nginx image serves `/assets/*.map` (~1.8 MB for the main script). Not a performance issue for users (maps load only in dev tools) but it exposes readable source — a product-owner decision (D-pending).

### BL-D-52 — Slimmer OPD board / patient identity payload

- **Domain:** OPD · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-07T14:30:00+05:30 · **Completed:** —
- **Depends on:** BL-D-50
- **Acceptance criteria:** The board item omits fields the board never shows (e.g. both `mobile` and `mobileMasked`, the full age object) behind a compact representation, without breaking existing clients.
- **Scope / notes:** Measured: 250 entries = 229 kB (~917 B per entry) per board refetch; compression brings that to ~20 kB on the wire, so this is only worth doing if mobile data or server CPU matter. Needs an API versioning decision (docs/API_CONVENTIONS.md).

### BL-D-53 — Persistent offline cache and stale/offline indicators

- **Domain:** Platform · **Priority:** P3 · **Status:** Planned
- **Discovered:** 2026-10-07T14:30:00+05:30 · **Completed:** —
- **Depends on:** BL-D-50
- **Acceptance criteria:** Domain-by-domain classification of operations (safe to queue / unsafe / online-only) is agreed; read caches survive a restart where policy allows; a visible "showing saved data" indicator appears when a refresh fails.
- **Scope / notes:** The in-memory cache already keeps content on screen when a refresh fails (`refreshError`), but no screen shows it yet and nothing is persisted. PHI at rest in browser/device storage needs a security decision first.

### BL-D-54 — EMR remainder: problem list, allergies, procedures, clinical templates

- **Domain:** Clinical · **Priority:** P1 · **Status:** Planned
- **Discovered:** 2026-10-07T17:00:00+05:30 · **Completed:** —
- **Depends on:** BL-3.00
- **Acceptance criteria:** A patient problem list, structured allergies, recorded procedures and reusable clinical templates exist, each with its own permissions and audit trail.
- **Scope / notes:** What the roadmap's original Phase 4 ("EMR / Clinical Core") still needed after Phase 3's foundation; displaced when Phase 4 was re-scoped to Diagnostics (BL-4.00).
