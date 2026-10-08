# ADR-0004 — RBAC: code-owned permission catalog, scoped role assignments, deny-by-default engine

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Project Context §5/§15 and Tech Stack §13 require User → Role(s) → Permission(s) with organization/facility/department scope, multiple roles, custom roles, consistent permission names, and authorization that is authoritative on the backend.

## Decision

- Permission codes `domain.action` / `domain.resource.action` are defined **in code** (`packages/shared`), mirrored into a `permissions` collection by the seed. 142 codes now; those not yet enforced are `planned` (reserved) so roles can be composed ahead of their module.
- A **role** is a named list of codes. `organizationId: null` roles are **system roles** (templates, code-owned, re-synced every deploy, immutable); organizations create **custom roles** (validated against the catalog).
- A **user** has `roleAssignments[] = {roleId, scope:{organizationId|null, facilityIds[], departmentIds[]}}`. `null` org = platform-wide; empty lists mean "everything below".
- The engine (`modules/rbac/access.js`) is pure: deny by default; scoped grants never cover a target that cannot be placed in an organization; facility/department-restricted grants never cover org-level records. Three query shapes: `hasPermission` (route gate), `can(code, target)` (record), `scopeFilter` (lists, always AND-ed).
- Ownership-based access (a patient seeing _their own_ records) is **not** role scope: it is enforced in the owning service (Phase 2/15) and expressed by the `self.*` permissions.

## Consequences

- One vocabulary for API, web nav, docs (the RBAC matrix is generated from the same code) and tests. + Adding a module = adding codes + a role-template line.
  − Changing a system role's permissions is a code change + deploy (intended; custom roles are the runtime lever). − The role-template contents are **proposals** pending clinical/product sign-off (`docs/DECISIONS_PENDING.md`).

## Alternatives considered

Permissions stored only in the database (rejected: no review/versioning, typo-prone); attribute-based policies (rejected: unnecessary complexity now; the scope model covers the stated requirements).
