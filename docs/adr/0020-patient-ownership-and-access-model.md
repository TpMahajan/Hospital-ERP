# ADR-0020 — Patient ownership, facility associations and the access model

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2 · **Extends:** ADR-0004, ADR-0017

## Context

A patient may visit several branches of one hospital group; facility-level authorization must still hold; patients and guardians have their own, narrower, access; and patient records are the most sensitive data in the system.

## Decision

**Ownership.** A patient belongs to an **organization** (`organizationId`, immutable). Facilities are _associations_ (`associations[] = {facilityId, departmentId?}`), created at registration and — in later phases — whenever a module brings the patient to a facility (`patients.associate(...)`). `facilityIds`/`departmentIds` are denormalised from the associations for indexed access paths.

**Staff access = scope covers an association.** A caller acts on a patient when their scope for the permission covers **any** association element ("organization-wide" patients with no association are visible to organization-wide grants only). List queries apply the same rule at query level (`visibilityFilter`), so a user holding `patient.read` never sees beyond their organization/facility/department. High-risk actions (`patient.archive`, `patient.merge`) require the permission to cover **every** association of every record involved (the "whole footprint" rule of ADR-0017). Out-of-scope records are `404` (never confirm existence); visible-but-forbidden actions are `403` + `ACCESS_DENIED` audit — the Phase 1 convention, unchanged.

**Registration scope.** The organization is derived from an authorized facility; clients never send `organizationId`. A caller limited to one facility (or one department) registers there by default. Associating a facility later requires `patient.update` at the facility being added.

**Cross-facility duplicates.** Duplicate detection scans the whole organization (so a patient who visited branch A is found at branch B) but returns details only for candidates the caller may read; matches outside their scope are reported as a **count and a level only**. Unique identifiers are a hard conflict across the organization regardless of scope.

**Patient (self) access.** A patient's login (`userType: patient`) is linked both ways (`users.patientId` ⇄ `patients.userId`, unique, both must agree). `GET /api/v1/me/patient` (+ documents) resolves the record from the authenticated login on the server and **takes no patient id**; patients hold only `self.*` permissions, so every staff endpoint is closed to them. `/auth/me` also returns the linked patient (`{id, mrn}`) for clients. A login is created by `POST /patients/:id/portal-account`, which needs `patient.update` on the patient **and** `user.create` for the whole organization; the one-time temporary password follows ADR-0017.

**Guardians/attendants.** A guardian or attendant is a _contact record_ (optionally referencing another patient), not an identity or an authority: in Phase 2 they receive **no** access. A later phase may grant it explicitly through a linked login with a stated scope.

**Permissions.** No new codes: the Phase 0 catalog already holds `patient.*`, `file.*`, `self.*`; Phase 2 marks them enforced. `patient.merge` and `patient.archive` are added to the delegation-restricted set (ADR-0017), so nobody can mint a role carrying them without holding them. The approved role templates are **unchanged** (sign-off pending, D30); the demo organization gets a demo-only custom "Medical Records Officer" role.

## Consequences

- Facility isolation, department isolation and organization isolation are properties of the query, not of the UI.
- − A patient with several associations can be edited by staff of any one of them; archive/merge are stricter.
- − A department-scoped user sees patients associated with their department only (not the whole facility), consistent with Phase 1.
- − Until encounters exist, a patient seen at a second branch becomes visible there only through an explicit association (or registration at that branch with duplicate review).

## Alternatives considered

Patient bound to one facility (rejected: multi-branch groups); every `patient.read` holder searches the organization (rejected by the brief); sharing by default across facilities (rejected: facility-level authorization is a requirement); guardian access by relationship alone (rejected: relationship ≠ authority).
