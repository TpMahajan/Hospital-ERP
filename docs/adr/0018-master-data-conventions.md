# ADR-0018 — Master-data conventions and ownership

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 1

## Context

Hospitals configure themselves through the application (Phase 1 goal): organization, facilities, departments, and — in later phases — service catalogs, medicine catalogs, wards, tariffs. Without a shared convention each would reinvent lifecycle, uniqueness, pagination, search and audit differently.

## Decision

Every master-data resource follows the same recipe (`Backend/src/modules/master-data/`):

- **Owner.** One module owns the collection and its writes; other modules hold ObjectId references and read through the owner's service (ADR-0002).
- **Allow-listed updates.** A resource declares the updatable fields; PATCH bodies are strict zod objects, so mass assignment (`status`, `organizationId`, `code`…) is a 422. The audit entry contains a before/after diff of exactly those fields, and an unchanged re-submission writes no audit row.
- **Lifecycle** `active ⇄ inactive` with `statusChangedAt/By` and an optional reason; no silent deletes; a no-op transition is a 409 (`no_change`). Parents/children obey ADR-0016's rules.
- **Immutable identity.** `code` and parent references cannot change; they are set server-side from authorized parents, never from the request body.
- **Uniqueness by index**, reported as a field-level 409 (`saveUnique`); duplicate checks are never "read then insert".
- **Lists** are always server-side: `page/limit` (≤ 100), allow-listed `sort`, allow-listed filters, and a `q` search over normalised `searchTokens` (anchored prefix match on lower-cased, NFKC-normalised word tokens, indexed). Search text is escaped and treated literally. Every list is AND-ed with the caller's scope filter and tie-broken by `_id` for stable paging.
- **Configuration vs master data.** Hospital-changeable _values_ (not records) go through the typed settings registry (`settings.registry.js`): a key must be declared with a schema, the scopes it may be set at (organization, facility override) and a default; resolution is facility → organization → default; writes are audited. Secrets and infrastructure configuration stay in the environment.
- **Index discipline.** Each new index maps to a query written in `docs/DATABASE_GUIDELINES.md`.

## Consequences

- A new catalog is mostly configuration of these helpers plus its own schema; behaviour (pagination, audit, immutability, uniqueness) is uniform and tested once.
- − Prefix-token search is not full-text; substring-in-the-middle matching is not supported (revisit with a search engine if a real need appears).
- − `organizationId` is carried on every master-data document for scope filtering; the redundancy is intentional and guarded by immutability.

## Alternatives considered

A generic "master record" collection with a `type` discriminator (rejected: weak schemas, no per-type indexes); `$text` indexes (rejected: one per collection, poor prefix behaviour, language-stemming surprises); regex `contains` over names (rejected: cannot use an index).
