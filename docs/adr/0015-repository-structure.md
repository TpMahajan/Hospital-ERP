# ADR-0015 — Repository structure: Backend / Frontend/Web / App

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 1 (structure migration before Phase 1 work) · **Supersedes:** the directory layout of ADR-0001

## Context

Phase 0 placed the applications under `apps/{api,web,mobile}`. The project will be maintained as three clearly separated
application codebases — a backend, a web frontend and a mobile app — with the repository root reserved for project-level
control (documentation, infrastructure, scripts, backlog/history). The `apps/*` naming did not express that, and "api/web/mobile"
named technologies/transports rather than application roles. No history needed preserving (no commits existed).

## Decision

```
Backend/        Node.js API (was apps/api; tests/ was test/)
Frontend/Web/   React web application (was apps/web)
App/            Flutter application (was apps/mobile)
packages/shared shared contracts (unchanged)
docs/ infrastructure/ scripts/ tests/ + root README, PRODUCT_BACKLOG, DEVELOPMENT_HISTORY
```

- The three applications are the only places application code lives; the root `package.json` only orchestrates.
- `Frontend/` is a folder so further front-ends (e.g. a separate patient portal) can sit beside `Web/` without another reshuffle.
- `packages/shared` stays a root-level package: Backend and Frontend must agree on permissions, audit events and error codes, and
  putting it inside either application would make one depend on the other's directory. It is a contract package, not a fourth
  application. npm workspaces (`Backend`, `Frontend/Web`, `packages/shared`) are kept because they are what resolves it for both
  consumers and for the Docker builds; no additional workspace machinery was introduced.
- Docker builds still use the **repository root as the build context** (they need `packages/shared` and the lockfile);
  Dockerfiles live beside their application: `Backend/Dockerfile`, `Frontend/Web/Dockerfile`.
- Package names: `@hospital-erp/backend`, `@hospital-erp/web`, `@hospital-erp/shared`. The Flutter package name
  (`hospital_erp_mobile`) is unchanged — renaming it would touch every import for no benefit.
- `npm run check:structure` guards the layout: required directories exist, `apps/` does not, and no active file references the old paths.
  Historical records (append-only history, the Phase 0 report snapshot, ADR-0001) are allow-listed.

## Consequences

- Clear ownership boundaries; each application is understandable and runnable on its own after a root `npm ci`.
- One authoritative copy of everything (the move was verified file-for-file: 283 files before and after; the only additions are the structure guard and the ADR/docs).
  − Capitalised directory names require care in case-insensitive file systems and in scripts (all references were updated and are guarded).
  − Anyone with local notes/branches referring to `apps/*` must adapt; the history documents record the mapping.
  − Git history does not exist yet, so no rename tracking was needed; from now on moves must use `git mv`.

## Alternatives considered

Keep `apps/*` (rejected: does not match how the project is maintained); separate repositories (rejected again, see ADR-0001: contract drift);
move `packages/shared` into `Backend/` (rejected: would force Frontend to import from Backend's tree).
