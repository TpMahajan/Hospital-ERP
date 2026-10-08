# Phase 1 Report — Identity, Organization & Master Data

**Status: complete.** Date: 2026-10-03. Phase 0 (foundation) was reused, not rebuilt; Phase 2 has **not** been started.
Source decisions: ADR-0015 (repository structure), ADR-0016 (hierarchy & identity), ADR-0017 (scoped roles & delegation),
ADR-0018 (master-data conventions). Work items: `PRODUCT_BACKLOG.md` BL-1.00 – BL-1.17. Chronology: `DEVELOPMENT_HISTORY.md`.

## 1. Repository migration summary

Before any Phase 1 work the repository was restructured and verified (BL-1.01): inventory of 28 referencing files and a
283-file baseline, `mv` (no duplicate implementations), dependency/build output regenerated, references rewritten then reviewed
by hand (Dockerfiles, Compose, CI/publish/Dependabot, ESLint/Prettier/Docker ignores, `.env` path in Backend scripts, docs-test
repo-root depth). One defect was caught during verification: after `test/ → tests/` the Backend npm scripts still globbed
`test/**` and silently ran **0 tests**; fixed, and a structure guard (`npm run check:structure`) now fails on any active
`apps/*` reference. Verified from the new locations: Backend 206 · web 82 + build · shared 12 · Flutter 54 + analyze · Android
APK · both images · deploy + rollback rehearsal · 283 files before = 283 after.

## 2. Old → new structure

```
apps/api      → Backend/            (test/ → tests/)       apps/web → Frontend/Web/       apps/mobile → App/
packages/shared, docs/, infrastructure/, scripts/ unchanged; new root tests/ and scripts/check-structure.mjs; apps/ removed
```

Root `package.json` only orchestrates (`test`, `test:backend|web|app|shared`, `lint`, `lint:app`, `format`, `build`,
`docker:build`, `validate`, `check:structure`) and keeps three npm workspaces so `packages/shared` resolves for both
applications. Historical documents (history, Phase 0 report, ADR-0001) intentionally still name `apps/*`; the guard allow-lists them.

## 3. Organization architecture

`Organization → Facility → Department` (ADR-0016), one collection and one owner module each. A facility's organization and a
department's facility/organization are set **server-side from an authorized parent** and are immutable; `code` is immutable;
lifecycle is `active ⇄ inactive` with who/when/why; a parent with active children cannot be deactivated; children cannot be created
or re-activated under an inactive parent; deactivating an organization signs its members out. Organization configuration:
timezone (IANA), locale (BCP-47), currency (ISO-4217), branding (display name, colour, tagline), contact, address, legal name.
Facilities carry type, address, contact; departments carry type (`clinical|support|administrative`) and description — departments
are **data**, never an enum. Units/services are intentionally not modelled yet (BL-D-26).

## 4. User / staff architecture

`users` holds the **authentication identity** (email, status, `userType: staff|patient|service|external`, role assignments);
`credentials` holds secrets separately. The optional embedded **staff profile** (staff only) is the operational identity: employee
id (unique per organization via a partial index), designation, facility, department, joining date, ≤ 5 licence _references_.
Phase 1 creates `staff` and `external` users. Lifecycle: create (one-time temporary password, forced change) → edit → deactivate /
activate → administrative lock / unlock (not cleared by the lockout timer) → reset password; deactivate/lock/reset end sessions.
No administrator ever chooses or sees a user's password. The last active platform administrator is protected.

## 5. RBAC architecture

Phase 0's engine (catalog → roles → assignments → deny-by-default `AccessContext`) is unchanged. Phase 1 adds, in services and
`modules/rbac`: `guards` (404 when not visible, 403 + `ACCESS_DENIED` audit when visible but not permitted), `footprint`,
`delegation` (anti-escalation) and `scope-filter` extensions. Roles: **system** (code-owned, immutable via API), **hospital**
roles = **custom** roles owned by an organization (create / edit / clone / activate / deactivate / delete-if-unused, validated
against the shared catalog). Delegation rule: an administrator may only assign, create or edit roles whose _restricted_
permissions (administrative domains + `*.export`) they hold **at the target scope**; editing a role that already exceeds their
authority is refused too. Frontend and backend use the **same** catalog (`@hospital-erp/shared`); no duplicate definition exists.

## 6. Scope model

Assignment scope = `{ organizationId | null, facilityIds[], departmentIds[] }`. `null` = platform (explicit; omission is a 422);
empty lists mean "everything below"; a department scope names exactly one facility that owns every listed department. All ids are
validated against the database (exists, active, same organization/facility) — never trusted. A user's **footprint** (assignments +
staff placement + home organization) drives: **visibility** (any element inside the caller's `*.read` scope, otherwise 404),
**manageability** (the caller covers the _whole_ footprint for that permission), and the denormalised `scopeIndex` (indexed
"users I may see" queries). Nobody modifies their own status/lock/roles/scope.

## 7. MongoDB collections / models

No new collections — the ten foundation collections were extended and given their API/UI:

| Collection                              | Phase 1 additions                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `organizations`                         | locale/currency/branding/contact/address/legal name, status audit fields, `searchTokens`                                                         |
| `facilities`                            | type, address, contact, status audit fields, immutable `organizationId`/`code`, `searchTokens`                                                   |
| `departments`                           | type, description, denormalised immutable `organizationId`, status audit fields, `searchTokens`                                                  |
| `users`                                 | `userType` incl. `external`, staff profile, per-assignment `_id`/`assignedBy`, `scopeIndex`, `searchTokens`, soft-delete/`createdBy`/`updatedBy` |
| `credentials`                           | administrative lock (`adminLocked`, `adminLockedAt/By`)                                                                                          |
| `roles`                                 | `defaultScope`, `description`, `status`, `searchTokens`, created/updated by                                                                      |
| `system_settings`                       | gained `facilityId` (override) and a typed registry                                                                                              |
| `permissions`, `sessions`, `audit_logs` | unchanged shape; sessions gained an organization index for the administrator view; new audit events                                              |

Ownership, references, lifecycle and soft-delete rules: `docs/DATABASE_GUIDELINES.md` §2–3 and ADR-0016/0018. No SQL-style
foreign keys; independent entities are referenced by ObjectId, bounded children are embedded.

## 8. Indexes created

organizations `{code}` unique · `{status}` · `{searchTokens}`; facilities `{organizationId, code}` unique · `{organizationId, status, name}` ·
`{organizationId, searchTokens}`; departments `{facilityId, code}` unique · `{organizationId, facilityId, status, name}` ·
`{facilityId, searchTokens}`; users `{email}` unique · `{organizationId, status}` · `{scopeIndex.organizationIds|facilityIds|departmentIds, status}` ·
`{searchTokens}` · `{organizationId, staffProfile.employeeId}` unique partial · `{roleAssignments.roleId}`; roles `{organizationId, key}` unique ·
`{searchTokens}`; sessions `{userId, revokedAt, expiresAt}` · `{organizationId, revokedAt, expiresAt}` · TTL `{purgeAt}`;
system_settings `{organizationId, facilityId, key}` unique. Every index maps to a documented query (`DATABASE_GUIDELINES.md` §4);
duplicate checks are the unique indexes, not read-then-insert.

## 9. API endpoints (49 administration endpoints under `/api/v1`; 58 in total)

| Resource      | Endpoints                                                                                                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| organizations | `GET /` · `POST /` · `GET /{id}` · `PATCH /{id}` · `POST /{id}/activate` · `POST /{id}/deactivate`                                                                                                                                                                 |
| facilities    | `GET /` · `POST /` · `GET /{id}` · `PATCH /{id}` · `POST /{id}/activate` · `POST /{id}/deactivate`                                                                                                                                                                 |
| departments   | `GET /` · `POST /` · `GET /{id}` · `PATCH /{id}` · `POST /{id}/activate` · `POST /{id}/deactivate`                                                                                                                                                                 |
| users         | `GET /` · `POST /` · `GET /{id}` · `PATCH /{id}` · `POST /{id}/(activate\|deactivate\|lock\|unlock\|reset-password)` · `POST /{id}/role-assignments` · `PATCH\|DELETE /{id}/role-assignments/{assignmentId}` · `GET /{id}/sessions` · `POST /{id}/sessions/revoke` |
| roles         | `GET /` · `POST /` · `GET /{id}` · `PATCH /{id}` · `DELETE /{id}` · `POST /{id}/clone` · `POST /{id}/(activate\|deactivate)`                                                                                                                                       |
| permissions   | `GET /` · `GET /{code}` (adds "roles that hold this")                                                                                                                                                                                                              |
| sessions      | `GET /` · `DELETE /{id}`                                                                                                                                                                                                                                           |
| settings      | `GET /` · `GET /security-policy` · `PUT /{key}` · `DELETE /{key}`                                                                                                                                                                                                  |
| admin         | `GET /summary`                                                                                                                                                                                                                                                     |

Each has authentication, a permission gate, zod validation, record-level scope enforcement, audit where it mutates, tests and an
OpenAPI entry (summary, parameters, body, responses, errors, auth and permission). Lists: `page`, `limit ≤ 100`, allow-listed
`sort` and filters, `q` search.

## 10. Web pages

`/admin` · `/admin/organization` · `/admin/facilities` · `/admin/departments` · `/admin/users` · `/admin/users/:id` · `/admin/roles` ·
`/admin/roles/:id` · `/admin/permissions` · `/admin/sessions` · `/admin/settings` (plus the Phase 0 `/admin/audit`). All use the
existing design system, are permission-gated and permission-aware, and have loading, empty, error, validation and success states
and confirmation for destructive actions. Detail in `docs/ARCHITECTURE.md` §10. The Flutter app needed **no** change (authentication
and shared contracts are unchanged); the admin area is not duplicated in Flutter (no documented business requirement).

## 11. Seed data

`npm run seed` (idempotent, refused in production, synthetic only): 1 organization (_Demo Hospital Group_), 2 facilities (Main Campus,
North Branch), 13 departments (General Medicine, Cardiology, Orthopedics, Emergency, Laboratory, Radiology, Pharmacy, Operation Theatre,
Billing, Administration at Main; General Medicine, Laboratory, Pharmacy at North) and 8 staff personas on `@demo.example`:
hospital admin (organization), North Branch admin (facility), doctor (Cardiology department), nurse (General Medicine department),
receptionist, lab technician, pharmacist (facility), auditor (organization). Re-running three times changes nothing (tested).

## 12. Audit events

Emitted by Phase 1 (all documented in `docs/SECURITY.md` §8, test-enforced): `ORGANIZATION_CREATED|UPDATED|STATUS_CHANGED`,
`FACILITY_…`, `DEPARTMENT_…`, `USER_CREATED|UPDATED|ACTIVATED|DEACTIVATED|LOCKED|UNLOCKED|PASSWORD_RESET|ROLE_ASSIGNED|ROLE_REMOVED|SCOPE_CHANGED`,
`ROLE_CREATED|CHANGED|STATUS_CHANGED|DELETED`, `PERMISSION_CHANGED` (added/removed/affected users), `SETTINGS_CHANGED`, `SESSION_REVOKED`,
and `ACCESS_DENIED` with a `reason` (`scope_outside_caller`, `privilege_escalation`, `self_modification`, `user_outside_scope`,
`platform_only`, `reserved`, …). Entries carry actor, target, before/after diff and reason; no password, token or secret appears
in any row (asserted over the whole collection).

## 13. Security tests

Organization, facility and department isolation (read/write/list/filter/search/settings/sessions); privilege escalation (assigning
Hospital/Super Admin or organization-wide scope as a facility administrator; creating a role beyond one's own powers; editing,
deactivating or deleting a more powerful role; cloning the Super Admin role; assigning one's own roles or scope); reserved-role
protection for every actor including the platform operator; mass assignment (`status`, `code`, `organizationId`, `passwordHash`,
`roleAssignments`); injection (operator-style query keys inert, regex metacharacters literal, **static guard against hand-written
operators and scope-filter pipelines**); sensitive-field exposure; session revocation effects; last platform administrator;
forced password change. Review table: `docs/SECURITY.md` §11 ("Phase 1 security review", P1–P14, all ✅).

## 14. Unit test results

Backend unit suites (access engine, footprint, delegation, scope filter, search tokens, master-data helpers, settings registry,
locale validators, query safety, docs drift): all pass without a database (`npm run test:unit`). Shared 13/13. Web (vitest) 132/132.

## 15. Integration test results

Backend **322** tests, **315 pass, 0 fail, 7 skipped** (the live-S3 and live-Redis suites, which need those services). New in
Phase 1: organization/facility/department 27, users + sessions 31, roles/permissions/settings/overview 18, workflow + seed 3,
query safety 3 — **82** tests. Three defects found by them were fixed (see `DEVELOPMENT_HISTORY.md`): hand-written Mongo operators
neutralised by `sanitizeFilter` (broke scoped lists and the last-admin guard), facility administrators unable to create users, and
overview counts of zero for scoped callers.

## 16. End-to-end results

Real browser (API + Vite against a throwaway database): admin sign-in → overview → create facility → create department → create
custom role → create user (one-time password) with the role at facility scope → narrow to department scope → user signs in, changes
the temporary password, sees only the permitted navigation and **only its department (1 of 14)** → server checks from that session:
own department 200; sibling department and another organization's department **404**; other organization's facility/organization,
users, facilities, roles, settings, create/edit department, create user in another organization **403** → admin audit log shows every
administrative action and nine `ACCESS_DENIED` for the restricted user. Also a UI 403 page for an unauthorized URL.

## 17. Docker results

Both images build from the new locations (`npm run docker:build`), run non-root (`node` uid 1000 / `nginx` uid 101), and the deploy +
**automatic-rollback rehearsal** passed (healthy release → deliberately crashing release rejected and rolled back → smoke passes).

## 18. Known limitations

- A **department**-scoped grant never covers the parent facility record, so such a user cannot read their facility's details (D25, BL-D-28).
- Administrator session lists resolve visible users first (bounded at 5 000 users) (BL-D-29).
- Temporary passwords are handed over manually until invitation e-mail exists (BL-D-27).
- Cross-tenant records return **404** (not 403) by design (D20).
- Search is word-**prefix** based, not substring/full-text.
- Units/wards/rooms/billable services are not modelled (BL-D-26); full HR is Phase 11.
- Role-template contents are still proposals pending clinical/product sign-off (D1, D27).
- CI/CD workflows and AWS infrastructure have still never run on real GitHub/AWS (BL-D-20); the 7 live-service tests were skipped locally;
  accessibility has not had a formal audit (BL-D-21); the web E2E was run by hand, not yet automated (BL-D-11).

## 19. Decisions requiring approval

`docs/DECISIONS_PENDING.md` D20 – D29 (404 vs 403, delegable authority, whole-footprint rule, credential hand-over, organization
creation, department-scope facility reads, units deferral, administrator role templates, staff-profile contents, Patient role).

## 20. Backlog changes

BL-1.00 → **Done**; added and completed BL-1.01 – BL-1.17; discovered BL-D-26 – BL-D-32 (all `Planned`). Nothing deleted.

## 21. Development-history changes

Appended: repository migration (earlier), Phase 1 start/decisions/backend, integration tests and defects, web application,
verification gates and E2E, documentation and completion. History remains append-only.

## 22. Recommended next phase

**Phase 2 — Patient Core & Registration (BL-2.00)**, after the product owner has (a) signed off the role templates and the Phase 1
decisions D20–D29 that affect it (especially D20, D25, D29), and (b) decided the patient identifier strategy. It builds directly on
the scoped identity model: patient records will be organization/facility-scoped through the same `scopeFilter`/guards, and the
`self.*` ownership-based access for patient users arrives with patient–user linking.
