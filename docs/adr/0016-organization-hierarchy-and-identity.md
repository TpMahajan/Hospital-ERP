# ADR-0016 — Organization hierarchy, and User vs Staff identity

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 1

## Context

Project Context §5 defines `Organization → Facility/Branch → Department → Unit/Service`; the Phase 1 prompt warns against forcing every future hospital concept into it. Separately, §15 and the prompt require that **authentication identity** (a person who can sign in) is distinct from **operational hospital identity** (a staff member of a facility/department), and that not every user is staff (patients, platform administrators, external users).

## Decision

**Hierarchy.** Three levels are modelled now, each its own collection with its own owner module:

| Level        | Collection      | Parent link                                                             | Notes                                                                                          |
| ------------ | --------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Organization | `organizations` | —                                                                       | tenant root; unique `code`; timezone/locale/currency/branding/contact/address                  |
| Facility     | `facilities`    | `organizationId` (immutable, set server-side from an authorized parent) | unique `code` per organization                                                                 |
| Department   | `departments`   | `facilityId` + denormalised `organizationId` (both immutable)           | unique `code` per facility; departments are **data** (hospitals define their own), not an enum |

`organizationId` is denormalised onto departments so scope filters need no `$lookup`. Rules enforced in the services: a child cannot be created or re-activated under an inactive parent; a parent cannot be deactivated while it has active children; codes are immutable; nothing is hard-deleted (`deletedAt` is reserved).

**Units / services are deliberately not modelled.** Wards, rooms, beds, OT rooms and billable services arrive with the workflows that need them (IPD Phase 8, OT Phase 9, Billing Phase 10) as separate collections referencing `departmentId`. Adding them later is additive; modelling them now would invent structure no workflow has validated (BL-D-26).

**Identity.** One `users` collection holds the **authentication identity** (email, status, `userType`, role assignments); secrets live in `credentials` (ADR-0005). `userType` is `staff | patient | service | external`; Phase 1 can create `staff` and `external` users (patients arrive with Phase 2, service accounts with integrations). The **staff profile** is an optional embedded sub-document, only for `staff`: employee id (unique per organization, partial index), designation, facility, department, joining date and up to five licence _references_. It holds exactly what administration needs; rosters, attendance, leave and credential workflows (Phase 11) will extend it. A user with no staff profile is valid (a platform administrator, an external auditor).

## Consequences

- Scope filtering and uniqueness are index-backed with no joins. + The hierarchy is extensible without migration of existing collections.
- − `organizationId` on departments is a denormalisation that must never diverge; it is immutable and set only from the parent facility.
- − Until Phase 8/10 there is no way to express a ward or a billable service; that is intended.
- Staff placement (facility/department) is validated against active, same-organization records on every write and contributes to the user's _footprint_ (ADR-0017).

## Alternatives considered

A generic recursive tree of "organization units" (rejected: loses per-level semantics and uniqueness rules, and turns every query into a path query); embedding facilities in organizations (rejected: unbounded growth and different owners); one document for user and staff (rejected: forces non-staff users to carry meaningless staff fields and mixes lifecycle).
