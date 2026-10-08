# ADR-0009 — Real-time channels gated by permission; sockets are listen-only

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Project Context §12/Tech Stack §11 allow Socket.IO only where it creates business value (queues, bed/OT status, lab results, alerts, notifications) and require authentication, authorization, naming conventions and disconnect handling.

## Decision

Handshake token in the `auth` payload (verified exactly like REST, including live session/user). By default a socket joins only `user:{id}` and `session:{id}`. A module registers a **channel** with a permission (`registerChannel('bed','ipd.bed.read')`); the server joins the socket to `<scope>#<channel>` rooms for each scope where the user holds that permission. Clients cannot join rooms or emit events. Event names `domain.entity.verb`, validated server-side. Sockets expire with their access token; logout/revocation/password change disconnect immediately.

## Consequences

- Holding _some_ role in an organization never subscribes you to anything; a patient cannot overhear ward traffic. − Channel membership is computed at connect (role changes apply on reconnect, ≤ one token lifetime). − Multi-instance needs the Redis adapter (BL-D-10).

## Alternatives considered

Client-requested room joins with per-join checks (rejected: more attack surface, easy to get wrong); org-wide rooms joined from any role (rejected during design review: leaks broadcasts).
