# ADR-0029 — Timeline integration and merge participation for Phase 3 records

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Decision

- **Timeline.** Phase 3 registers these types in `packages/shared` (each with its source module and the permission needed to _see_ it):
  `appointment.booked|confirmed|rescheduled|cancelled|no_show` (`appointment.read`), `opd.checked_in|walk_in` (`opd.read`),
  `queue.token_issued` (`queue.read`), `encounter.opened|started|completed|cancelled` (`encounter.read`), `vitals.recorded`
  (`vitals.read`), `diagnosis.recorded` (`diagnosis.read`), `prescription.issued` (`prescription.read`), `clinical_note.added`
  (`clinical.read`), `clinical_order.requested` (`clinical.order.read`). Summaries contain no clinical wording. Reception therefore sees
  operational events and not clinical ones; a nurse sees vitals and prescriptions but not diagnoses.
- **Merge.** Phase 3 registers participants with the Phase 2 registry (ADR-0024): `appointments`, `visits` (encounters and queue entries),
  `vitals`, `diagnoses`, `clinical_notes`, `prescriptions`, `clinical_orders`. The merge transaction re-points them to the survivor and records
  the counts. A merged (non-surviving) patient can no longer be booked or registered (409), and the patient's visits remain visible
  under the survivor. Notifications are addressed to users, not patients, and are not re-pointed.
- **Patient self-access** is by `/me/*` only: the server resolves the patient from the login and never trusts a client-supplied patient id;
  a login with no linked patient, and any staff login, receives no data from `/me/*`.

## Consequences

One history per person across Phases 2–3 and a merge that does not orphan visit data (covered by the Phase 3 clinical suite).
− Each later phase must register its own participants and timeline types; nothing enforces this automatically, so it stays a checklist item
(`docs/DATABASE_GUIDELINES.md` §8).
