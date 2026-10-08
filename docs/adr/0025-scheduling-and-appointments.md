# ADR-0025 — Scheduling and appointments: weekly patterns, slots on demand, a lock per provider-day

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Context

Appointments must never double-book a provider, must respect leave and blocks, and must be correct across daylight-saving changes. The
approved documents ask for provider schedules, slots, booking, rescheduling, cancellation, no-show and a patient-facing view.

## Decision

- **A provider is an existing staff user** holding `clinical.write` at the place (facility/department) — no second "doctor" table. A
  `doctor_schedules` row is a **weekly pattern** (day → ranges, `slotMinutes`, validity window) for one provider at one facility +
  department; `schedule_blocks` are leave/blocked time. **Slots are computed on demand** (`availability.service.js`) from the pattern, blocks
  and live appointments — there is no slot collection to drift out of sync.
- **Time is the organization's time zone.** An appointment stores `startAt`/`endAt` (UTC instants), `localDate`, `startTime` and the
  `timezone` it was booked in. `core/time/zoned.js` converts wall time to UTC; nonexistent wall times (DST gap) are skipped when generating
  slots, ambiguous ones resolve to the first occurrence. The booking window is the setting `appointment.booking_window_days`.
- **Booking is re-validated inside a transaction.** `book`/`reschedule` take a per-provider-day lock (an atomic counter increment,
  `acquireLock`) and re-run `assertSlotBookable` (inside schedule, not blocked, not in the past, within the window, no overlap). A **partial
  unique index** on `{providerId, startAt}` for slot-holding statuses is the database backstop. The client's slot list is advisory only; a
  lost race returns **409 `slot_taken`**.
- **State machine** (`APPOINTMENT_TRANSITIONS`, shared): scheduled → confirmed → checked_in → in_progress → completed; cancel/no-show/
  reschedule only while the transition table allows it. Every transition is an atomic compare-and-set (`findOneAndUpdate` with the expected
  status); derived fields such as `holdsSlot` are written explicitly because validation hooks do not run on updates. Each change appends to
  `history[]` (`from`, `to`, `at`, `by`, `reason`).
- **Numbers** (`APT-000001`) come from an atomic per-organization counter. **Patient self-service** is read-only in Phase 3
  (`/me/appointments`, patient resolved from the login — never from the request); patient booking is deliberately absent (D42).
- **Visibility** follows the Phase 1/2 convention: invisible → 404; visible but forbidden → 403 + `ACCESS_DENIED`. Reads use
  `scopeFilter`, and a department-scoped user sees only their department's appointments.

## Consequences

No slot table to repair; leave and pattern edits take effect immediately. − Availability is computed per request (bounded by the booking
window and a provider cap), which is cheap now and a candidate for caching if volumes demand. − A pattern edit never moves existing
appointments; they keep their instant (reported by the schedule drawer).

## Alternatives considered

Pre-generated slot rows (drift, mass rewrites on every pattern change) · optimistic booking with only the unique index (no friendly
conflict reasons, no leave/pattern re-check) · storing floating local times without a zone (wrong across DST).
