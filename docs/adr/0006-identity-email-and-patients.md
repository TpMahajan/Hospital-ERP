# ADR-0006 — Email as the global login identifier; patients are users with `userType: patient`

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

A login identifier must be unique and stable; hospital groups have staff working across organizations; patients log into the mobile app and later the portal. Whether a patient _record_ and a patient _login_ are the same entity is a Phase 2 question.

## Decision

- `users.email` is **globally unique** (case-insensitive, stored lowercase). One person = one login even when their role assignments span several organizations.
- `users.userType ∈ staff | patient | service`. A **patient login** is a user with `userType: patient`, the `patient` system role (`self.*` permissions) and ownership-based access. The clinical **patient master record** (Phase 2) is a _separate_ domain entity that a patient user _links to_; it is not the login.

## Consequences

- Simple, secure login; cross-organization staff need no duplicate accounts.
  − Two organizations cannot independently own the same email as different people; a shared family email for patients is not supported (guardian/attendant modelling arrives with Patient Core).
  − Revisit if phone-number login or SSO is required (would add identifiers, not replace email).

## Alternatives considered

Per-organization email uniqueness (rejected: ambiguous login without an organization selector); separate `patients_auth` collection (rejected: duplicates the whole credential/session machinery).
