# ADR-0023 — Patient timeline: an append-only, extensible event stream

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2

## Decision

`patient_timeline_events` is an append-only stream (updates and deletes throw at the model level) of short, human-readable events with a typed reference to the source record. Only types registered in `TIMELINE_EVENT_TYPES` (`packages/shared`) can be recorded; each declares its source module and an optional extra permission required to _see_ events of that type (`requires`). A module contributes by registering its types in the phase that ships it — Phase 2 registers only events that exist (registration, demographic/contact/identifier/insurance/medical updates, status changes, facility association, portal login, document upload/removal, merge in/out). Appointments, lab, prescriptions, admissions, billing … are deliberately **not** listed. Reading is `patient.read`, paginated, newest first, filtered to the types the caller may see. Summaries carry no demographic or clinical values (field-group names only). Merge re-points events to the surviving patient (`viaMergedPatientId`) through the one sanctioned driver-level update inside the merge transaction.

## Consequences

One extensible view of a patient's journey with per-event visibility from day one; a new module adds a registry entry and calls `timeline.record`. − The stream is not a clinical record: detail lives in the owning module.
