# ADR-0017 — Scoped role assignments, delegation limits and custom roles

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 1 · **Extends:** ADR-0004

## Context

ADR-0004 gave us scoped assignments and a deny-by-default engine. Phase 1 puts administration of that model in the hands of hospital administrators, which creates the classic risks: privilege escalation (granting yourself or others more than you hold), scope widening, modifying people you should not see, locking everyone out, and corrupting platform-owned roles.

## Decision

**Roles.** Three kinds, two storage forms. _System roles_ (`organizationId: null`, `isSystem`) are code-owned templates, re-synced on every deploy and **never writable through the API** (edit, deactivate, delete, rename all return 403 `reserved`; creating a custom role named like a system role is a 409). _Custom roles_ (`organizationId` set) are composed by an organization from catalog permissions; "hospital roles" are simply custom roles. A role is cloneable (`POST /roles/:id/clone`) into a custom role; the `key` is derived from the name and is stable across renames. Deleting a role in use is refused (409); deactivating a role removes its grants immediately without removing assignments.

**Scope canonical form.** An assignment scope is `{organizationId|null, facilityIds[], departmentIds[]}`. A department scope must name **exactly one** facility, and every department must belong to it; a platform scope names neither. `organizationId: null` (platform) must be sent explicitly — omission is a validation error, so a missing field can never widen access. Scope ids are always validated against the database (exists, active, same organization/facility) — client-supplied ids are never trusted.

**Footprint.** A user's _footprint_ is the set of `(organization, facility?, department?)` elements they hold roles in, are placed in (staff profile), or belong to (home organization). It is denormalised into `users.scopeIndex` on every save so "which users can this administrator see" is an indexed query.

**Authority rules** (`rbac/delegation.js`, `users/user.service.js`, `roles/role.service.js`):

1. **Visible** — a user/session is visible when _any_ footprint element is inside the caller's `*.read` scope; otherwise it "does not exist" (404). Other tenants are never confirmed to exist.
2. **Manageable** — a user may be changed only when the caller covers the user's **whole** footprint for the specific permission. A facility administrator can see, but not modify, someone who also works at another facility or is organization-wide.
3. **Never self** — nobody can change their own status, lock, roles or scope through these endpoints (audited as `self_modification`).
4. **Delegation (anti-escalation)** — a role may be assigned, created or edited only if the caller holds, **at the target scope**, every _restricted_ permission the role contains. Restricted = the administrative domains (`organization`, `facility`, `department`, `user`, `role`, `permission`, `session`, `audit`, `settings`) and every `*.export`. Clinical permissions are not restricted: a hospital administrator may create a "Ward Clerk" role with `patient.read` without holding clinical roles. Editing or deleting a role that already holds restricted permissions the editor lacks is also refused, so editing cannot be used to bypass the rule.
5. **Survival** — the last active platform administrator can never be deactivated, locked or have the super-admin assignment removed.
6. **Organization-level operations** (create / activate / deactivate an organization) are platform-only; a hospital cannot create siblings or switch itself off.
7. Every refusal is an `ACCESS_DENIED` audit entry with a machine-readable `reason` (`scope_outside_caller`, `privilege_escalation`, `self_modification`, `user_outside_scope`, `platform_only`, `reserved`…).

**Credentials.** Administrators never set or see a user's password. Creating a user and resetting a password return a one-time strong temporary password to the administrator (never stored in clear, logged or audited); the account is flagged `mustChangePassword`, which restricts the session to the change-password endpoint. Administrative lock is a separate flag (`credentials.adminLocked`) that the automatic lockout timer cannot clear.

## Consequences

- Escalation, scope widening, cross-tenant access and role corruption are closed at the service layer and covered by API-level tests. Frontend hiding is UX only.
- − The "whole footprint" rule is deliberately strict: day-to-day an organization administrator manages multi-site staff, a facility administrator does not. Relaxing it is a one-line decision in `assertManageable`.
- − A department-scoped grant never covers the parent facility record, so a department-scoped user cannot read their own facility's details (documented limitation; BL-D-28).
- − Temporary passwords are handed over manually until invitation e-mail exists (Phase 12; BL-D-27).

## Alternatives considered

Letting any holder of `role.assign` assign anything (rejected: trivial escalation); a separate "grantable permissions" list per role (rejected: more configuration, same outcome as "you can only give what you hold"); allowing admins to set passwords (rejected: they would know user credentials).
