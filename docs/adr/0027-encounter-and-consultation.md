# ADR-0027 — Encounter and consultation: one OPD encounter, one embedded draft, optimistic revisions

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Decision

- **Encounter** (`encounters`, `ENC-000001`) is the container of an OPD visit: patient, facility, department, provider, source
  (appointment / walk-in / direct), status (`registered → waiting → in_consultation → completed | cancelled`), times, and the linked
  appointment/queue entry. Only OPD exists in Phase 3; `type` is a closed vocabulary that later phases extend (IPD, emergency).
- **The consultation is embedded** in the encounter (structured sections, follow-up and `revision`) because it is one bounded, single-author
  document edited as a whole. Structured sections: chief complaint, history of present illness, past history, examination, assessment,
  plan. Free text is stored as typed; nothing is interpreted.
- **No silent overwrite.** Every save carries the `revision` the client loaded. The server updates with `{revision}` in the filter and
  increments it; a mismatch is **409 `stale_revision`**. The web client keeps the doctor's text on screen and lets them load the latest
  version or keep editing — it never merges or overwrites on its own. Autosave (after a pause) and "Save now" use the same endpoint;
  autosave is flagged so the audit trail can tell them apart.
- **Authorship.** Only the assigned provider holding `clinical.write` may edit; another clinician with `clinical.read` sees it read-only.
  A completed encounter is **frozen**; later additions are addendum notes (ADR-0028).
- **Completion** is guarded: something must be documented (a chief complaint, assessment or plan — or an active diagnosis; 409 `incomplete_documentation`) and no draft prescription with
  medications may be left behind unless the doctor chooses to discard it (409 `draft_prescription`). Completion moves the encounter,
  the queue entry and the appointment atomically and posts the timeline event.
- **Visibility.** Reception holds `encounter.read` (operational fields: who, when, status, token) but not `clinical.read`; the encounter DTO
  omits the consultation and clinical sections unless the caller holds the matching permission, and the web client does not request them.

## Consequences

A doctor never loses work and never overwrites a colleague silently. − Concurrent clinicians on the same encounter work through the
conflict banner rather than a merge. − Embedding means the consultation history is the sequence of audit rows (field names only), not
stored versions; formal versioning belongs to the notes model.
