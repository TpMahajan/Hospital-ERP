# ADR-0030 — Notification foundation: in-app inbox now, provider-abstracted delivery later

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Decision

- A `notifications` collection holds **in-app** notifications addressed to a user (`userId`, `type`, `title`, `body`, `readAt`, a typed
  reference to the source record). Reading and marking read need `notification.read` and only ever touch the caller's own rows.
- **Delivery goes through a provider registry** (`notification.service.js`): business code calls `notify({type, userIds, …})` and never
  mentions a channel. Phase 3 registers only the in-app provider (+ a `notification.created` socket event to `user:{id}` carrying only id, type, title and time; the client refetches the inbox). E-mail/SMS/push providers register the same way in Phase 12 and are chosen per type and per
  recipient preference there.
- **Delivery is best effort and never fails the business action**: an exception in a provider is logged (without content) and swallowed;
  the booking, check-in or completion has already committed.
- Phase 3 triggers: appointment booked, confirmed, rescheduled and cancelled — sent to the patient's linked portal user where one exists.
  Titles and bodies are short, generic, operational sentences (date and time), never clinical content, because a later channel may leave
  the system. No staff notifications are generated yet.
- The web notification centre is server-backed when the user holds `notification.read` (unread badge, mark read/all) and falls back to its
  local in-session list otherwise. The Flutter app does not yet render the inbox (BL-D-41).

## Consequences

Provider-neutral triggers now, real channels later without touching business code. − No retry queue or delivery status exists until Phase 12.
