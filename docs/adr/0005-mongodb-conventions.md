# ADR-0005 — MongoDB conventions

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

MongoDB needs explicit discipline (Project Context §10): ownership, references, indexes, soft delete, audit fields, transactions, tenant scoping. Foundation choices will be copied by every later module.

## Decision

See `docs/DATABASE_GUIDELINES.md`. Key decisions: `credentials` in a **separate collection** from `users`; role permission codes **embedded** in roles; role assignments embedded in users; soft delete via `deletedAt` for master data; `audit_logs` append-only (application-enforced, DB privileges to be restricted in production); `organizationId` on every business collection so one `scopeFilter` works everywhere; `strict: 'throw'` schemas; mongoose `sanitizeFilter: true` with explicit `trusted()` helpers for server-built operators; indexes only with a documented query; index builds are a deploy step in production; transactions via `withTransaction` (replica set required, enforced in staging/production).

## Consequences

- A hash can't leak through ordinary user queries; one scoping mechanism; typos fail loudly.
  − `sanitizeFilter` makes every server-built operator need a helper (a missed one fails loudly in tests, never silently widens a query). − `strict: 'throw'` makes schema evolution a conscious act.

## Alternatives considered

Relational-style normalisation (rejected: against the MongoDB principle in the context docs); per-tenant databases (rejected for now: operational overhead; tenant field + scope filter is sufficient; revisit for data-residency requirements).
