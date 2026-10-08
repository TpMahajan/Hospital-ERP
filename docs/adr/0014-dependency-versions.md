# ADR-0014 — Dependency version policy: stable, proven majors for the foundation

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

At the time of writing newer majors exist for several tools (e.g. React Router 8, Vite 8, ESLint 10). Foundations are copied by every later feature; unproven combinations risk churn.

## Decision

Use the latest _well-understood_ major that the whole toolchain supports: React 19, React Router 7, Vite 7, Vitest 5, Express 5, Mongoose 9, zod 4, ESLint 9 (`eslint-plugin-react` does not support 10 yet), Node 24 LTS in images/CI (developed on a newer Node locally). Lockfile committed; `npm ci` everywhere; Dependabot weekly; `npm audit` and Trivy gate CI. Adding a technology requires the seven-point justification in Tech Stack §21.

## Consequences

- Fewer surprises during the foundation. − Planned catch-up: ESLint 10 when plugins support it (BL-D-14), React Router 8 when a feature needs it.
  − `npm` prints a deprecation notice for ESLint 9; it is dev-only.

## Alternatives considered

Always-latest (rejected for the foundation phase); exact pinning without ranges (rejected: the lockfile already pins; ranges let Dependabot propose updates).
