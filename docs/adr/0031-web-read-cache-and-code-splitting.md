# ADR-0031 — Web read cache (stale-while-revalidate) and route-level code splitting

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** Cross-cutting (performance & resilience hardening, BL-D-50)

## Context

`useApiGet` re-fetched from scratch on every mount and every `reload()`: the screen fell back to a skeleton each time, three
widgets asking for the same resource sent three requests, a realtime burst re-rendered an empty board, a failing refresh replaced
good content with an error, and nothing bounded a hanging request. The main script was 551 kB (165 kB gzip) because only the
Phase 3 screens were split, and nginx served it uncompressed.

## Decision

- **One read cache per API client** (`lib/queryClient.js`, in memory only). `useApiGet` keeps its signature and adds `refreshing`,
  `placeholder` and `refreshError`; `loading` now means "nothing to show yet".
  - **Stale-while-revalidate**: a screen that mounts with a cached answer renders it at once and refreshes quietly.
  - **One request per key** (in-flight de-duplication); a newer fetch aborts and supersedes an older one (**latest wins**).
  - **Per-kind freshness**: default `staleTime` 0 (always revalidate on mount); lookup data (facilities, departments, roles,
    form options, places, providers) uses `REFERENCE_TTL` (5 min).
  - **A single record (`…/<id>`) is not shown from the cache as current on mount** (`swr: false` by default for such paths): those answers
    feed editors and the clinical workspace, where a stale copy could be edited and saved. Later `reload()`s still keep content visible.
  - **A failed refresh never blanks content** (`refreshError`); a failed first load is an error, not an empty list.
  - **Bounded read retry** (two retries, 0.4 s / 1.2 s) for network errors, timeouts and 502/503/504 only. Writes are never retried.
  - **Targeted invalidation**: a successful write marks entries of the same resource stale; writes to admin/reference resources also mark
    long-lived lookups stale. Nothing refetches blindly.
  - **Lifecycle**: on tab focus and when the network returns, only entries a mounted screen uses and that are older than 15 s refetch.
    `usePolling` runs a timer only while the tab is visible (the queue board and doctor workspace safety-net refresh).
  - **Security**: data stays in memory and is dropped when the session ends (the API client emits `cleared` on sign-out, expiry and
    revocation); nothing is persisted; the entry count is bounded.
- **API client**: every request has a deadline (reads 20 s, writes 30 s, uploads 2 min → `TIMEOUT`); an identical write already in flight
  (same method, path, body — a double-click) shares one request instead of creating a second record.
- **Code splitting by area**: administration (with roles, permissions and audit) and patients join the existing appointments / scheduling /
  OPD / encounters chunks; `socket.io-client` loads on first use; chunks are preloaded on link hover/focus/touch and, when idle, for the
  areas the user can open (`app/preload.js`); a thin progress bar shows while a route loads.
- **Delivery**: nginx compresses static assets and `/api` JSON (never `/api/v1/auth/*`, whose bodies carry tokens).

## Consequences

Back-navigation and list paging feel immediate and shed duplicate requests; transient outages degrade to stale content instead of blank
screens. − Cached data can be briefly stale (bounded by revalidation on mount/focus). − Screens that initialise form state from a fetched
list item should key it by `revision`/`updatedAt` (single-record paths already wait for fresh data). − The cache is per tab: another
browser's change arrives on the next revalidation or realtime signal.
