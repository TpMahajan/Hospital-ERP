# ADR-0026 — OPD visit and queue: server-ordered, atomic call-next, signals-only realtime

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Decision

- **A visit is one transaction.** Check-in of an appointment and a walk-in registration each create, together: the encounter, the queue entry
  (with its token) and — for check-in — the appointment transition. A patient with an appointment today is refused a walk-in (409
  `has_appointment`, pointing at the appointment); a patient cannot have two open visits in one department (partial unique index → 409 `visit_open`).
- **Tokens** are `<DEPT-CODE>-<NNN>` from an atomic counter per department per local day (`queueDate`); unique index
  `{departmentId, queueDate, tokenNumber}`.
- **Order is computed by the server**, never by the client: priority rank (emergency → urgent → routine) descending, then `orderAt`
  ascending (check-in time, or the original time on requeue), then token number. A priority change requires a reason and is audited.
- **Call-next is atomic**: a `findOneAndUpdate` with the status filter and that sort claims exactly one waiting entry for the provider
  (`providerId` is set on the entry so a pool patient becomes the provider's). Two doctors calling at once receive different patients. A
  provider may have only one `called`/`in_consultation` entry — enforced by a per-provider lock — so "one active patient" holds even with
  concurrent calls.
- **State machine** (`QUEUE_TRANSITIONS`): waiting → called → in_consultation → completed; called → skipped/waiting (requeue); any
  non-terminal → cancelled with a reason. The queue entry and the encounter move together; completion guards are registered by modules
  (`registerCompletionGuard`: documentation guard, draft-prescription guard) so the encounter module does not import them.
- **Realtime (extends ADR-0009)**: channels `queue → queue.read`, `appointments → appointment.read`, `encounters → encounter.read`; events
  `queue.entry.changed`, `appointment.status.changed`, `encounter.status.changed`. Payloads carry **ids, status and the token label only** —
  no names, no clinical text — and clients **refetch through REST**, which re-applies scope and permission. Sockets stay listen-only.
- **Delay** (a waiting patient beyond `opd.queue_delay_minutes`) is derived in the DTO, not stored.

## Consequences

Reception, nurses and doctors see one consistent queue without polling, and a missed signal costs nothing (the next fetch is
authoritative). − Realtime still needs the Redis adapter for more than one API instance (BL-D-10).

## Alternatives considered

Client-side ordering (inconsistent screens) · storing the queue position (rewrites on every change) · pushing patient names over the socket
(leaks past permission changes) · optimistic update from the socket payload (stale after a role change).
