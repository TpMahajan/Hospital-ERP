# Documentation conventions

The rule: **every fact has exactly one home.** Other documents _link_ to it instead of restating it, so documents
cannot contradict each other. When two documents seem to disagree, the owner in the table below wins, and the other
one is a bug to fix in the same pull request.

| Topic                                                                 | Owner (single source of truth)                                                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Product vision, domains, personas, business rules, Definition of Done | `Project Context.md` _(approved input — change only through product decisions)_                                            |
| Technology baseline and the rule for adding technology                | `Tech Stack.md` _(approved input)_                                                                                         |
| Page inventory / navigation contract                                  | `Pages and Modules.md` _(approved input; new pages arrive via the backlog)_                                                |
| Roadmap and phase exit criteria                                       | `Hospital_ERP_Development_Plan.pdf` → mirrored as epics in `PRODUCT_BACKLOG.md`                                            |
| What is planned, priority, acceptance criteria, dependencies          | `PRODUCT_BACKLOG.md`                                                                                                       |
| What was done, when, why, and what broke                              | `DEVELOPMENT_HISTORY.md` (append-only)                                                                                     |
| Open decisions awaiting an owner                                      | `docs/DECISIONS_PENDING.md`                                                                                                |
| Why an architectural choice was made                                  | `docs/adr/NNNN-*.md`                                                                                                       |
| How the system is built (shape, layers, flows)                        | `docs/ARCHITECTURE.md`                                                                                                     |
| API contract (envelopes, errors, pagination, rules for endpoints)     | `docs/API_CONVENTIONS.md` — machine-readable surface: `Backend/src/docs/openapi.js`                                        |
| Security design, token lifecycle, checklist                           | `docs/SECURITY.md`                                                                                                         |
| Database conventions, collections, indexes                            | `docs/DATABASE_GUIDELINES.md`                                                                                              |
| Environments and configuration variables                              | `docs/ENVIRONMENT.md`                                                                                                      |
| Build/release/rollback/runbook                                        | `docs/DEPLOYMENT.md`                                                                                                       |
| Phase deliverables (summary, matrices, results, limitations)          | `docs/PHASE0_REPORT.md`, `docs/PHASE1_REPORT.md`, `docs/PHASE2_REPORT.md` (snapshots; the owners above stay authoritative) |
| Roles × permissions                                                   | `packages/shared/src/{permissions,role-templates}.js` → **generated** `docs/RBAC_MATRIX.md`                                |
| Permission names, audit events, error codes, real-time names          | `packages/shared/src/*` (code is the authority; docs mirror it and tests check the mirror)                                 |

## Rules

1. **Docs change in the same PR as the behaviour they describe.** The PR template has the checkbox.
2. **Generated documents are never edited by hand** (`RBAC_MATRIX.md`); CI fails if they are stale (`npm run docs:rbac:check`).
3. **Facts that live in code are test-checked**: `Backend/tests/unit/docs.test.js` fails if an environment variable, error
   code, audit event or permission is missing from its document, if an ADR lacks a status/decision, or if a backlog item
   lacks required fields. Extend that test when you add a new code-level catalog.
4. **ADRs are immutable once Accepted.** To change a decision, add a new ADR that _supersedes_ it and set the old one's
   status to `Superseded by ADR-NNNN`. Use the template: Context · Decision · Consequences · Alternatives.
5. **Say what is verified and what is not.** Limitations belong in the document that owns the topic and, if they require
   work, in the backlog (`BL-D-…`). Never describe intended behaviour as implemented.
6. **No secrets, real hostnames, personal data or screenshots of real data** in any document or example.
7. Link to code with paths, not copied snippets that will rot; keep short illustrative examples only where they explain a contract.

## Adding a document

Put it under `docs/`, add one row to the table above stating what it owns, link it from the root `README.md`, and
decide whether any fact in it should be test-checked.
