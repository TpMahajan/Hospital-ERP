# ADR-0001 — Monorepo with npm workspaces; Flutter alongside

**Status:** Accepted — **layout superseded by [ADR-0015](0015-repository-structure.md)** (monorepo and `packages/shared` decisions stand; the `apps/*` directory names do not) · **Date:** 2026-10-03 · **Phase:** 0

## Context

The Phase 0 brief suggests a monorepo (`apps/{web,mobile,api,worker}`, `packages/{shared,config,validation,ui}`, `infrastructure`, `docs`, `scripts`, `tests`) but says not to copy it blindly. The team is small, API/web/mobile must agree on permissions, audit vocabulary and error codes, and the repository was empty (nothing to preserve).

## Decision

One Git repository. npm **workspaces** for the JavaScript parts: `apps/api`, `apps/web`, `packages/shared`. `apps/mobile` (Flutter) lives in the same repo but is **not** an npm workspace (Dart tooling). Deliberate deviations from the suggested tree:

| Suggested             | Decision                                                     | Reason                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/worker`         | not created                                                  | No background jobs exist until notifications/reports (Phase 12–13). An empty service would be "microservices for appearance". Added when the first job exists (shares `packages/shared`, same image base). |
| `packages/ui`         | design system lives in `apps/web/src/design-system`          | Only one consumer (web); Flutter cannot share it. Extract if a second React app appears.                                                                                                                   |
| `packages/config`     | root `eslint.config.js`, `.prettierrc.json`, `.editorconfig` | Nothing to publish as a package.                                                                                                                                                                           |
| `packages/validation` | zod schemas live beside their endpoints in `apps/api`        | Shared _constants_ (permissions, errors, events) are in `packages/shared`; request schemas are API-internal.                                                                                               |
| `tests/`              | per-app tests; a top-level `tests/e2e` appears with BL-D-11  | Avoids an empty directory.                                                                                                                                                                                 |

`packages/shared` is the single source of truth for the permission catalog, role templates, audit events, error codes and real-time naming.

## Consequences

- One PR can change API, web and shared contracts atomically; one CI. + `npm ci` at the root is reproducible.
  − Flutter is outside the workspace graph, so its CI job is separate and error codes are mirrored by hand (documented, name-for-name).
  − A single repo means one access-control boundary. If external contractors need only the mobile app, split later.

## Alternatives considered

Polyrepo (rejected: contract drift across three repos for a small team); Nx/Turborepo (rejected: extra tooling with no current payoff — add if build times grow).
