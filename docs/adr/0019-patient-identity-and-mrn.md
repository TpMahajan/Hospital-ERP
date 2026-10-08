# ADR-0019 — Patient identity: one canonical record, MRN strategy, age and gender

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2

## Context

Every later module (appointments, OPD, lab, radiology, pharmacy, IPD, OT, billing) must refer to _the same_ patient. Project Context makes the patient the central entity and assigns "Patient identity → Patient domain". The Phase 2 prompt requires a stable human-readable identifier independent of MongoDB, no stored age, no assumptions about gender, controlled identification types, and explicit lifecycle.

## Decision

- **One identity.** The `patients` collection (owner: the Patient module) is the only place a patient's identity lives. Other modules store `patientId` (ObjectId) and nothing else about identity. Stable references survive merges (ADR-0024).
- **MRN.** `mrn` is generated server-side from an **atomic per-organization counter** (`counters` collection, one `findOneAndUpdate({$inc})` per allocation — serialised by MongoDB, so concurrent registrations can never collide) and formatted as `<prefix><separator><zero-padded sequence>`. The prefix defaults to the organization code; digits (4–10) and separator come from the organization setting `patient.mrn_format`. Changing the format affects only new numbers; the sequence continues, so an MRN is never re-issued. MRN is **unique per organization** (`{organizationId, mrn}` unique index) — a decision recorded as D30: patients belong to the organization, so the number is organization-wide, not facility-specific. Gaps are possible (a number is consumed even if the surrounding write fails) and acceptable: the contract is uniqueness and order, not gaplessness. The MRN is independent of the ObjectId and never derived from personal data.
- **Date of birth, never age.** Stored truth is `dateOfBirth` + `dobPrecision ∈ {exact, approximate, unknown}`. An approximate age at registration is converted to an estimated date and flagged approximate; age is always computed (`age.display`, `~40 y` when approximate). `dateOfBirth` and `approximateAgeYears` in one request are refused, so they can never disagree.
- **Gender** is a controlled code validated against the organization's list (setting `patient.gender_options`, default male/female/other/unknown). Nothing is inferred from names, titles, phones or identifiers.
- **Identification** is a bounded embedded list of typed identifiers. Types are organization configuration (`patient.identifier_types`: code, label, `unique`, `sensitive`). A `unique` type allows at most one _active_ holder per organization, enforced by a unique index over a flat derived array `uniqueKeys` (an index over the embedded field would treat "missing" as a duplicate value for patients that also hold non-unique identifiers — found and fixed in Phase 2). `sensitive` values are masked in every response and never logged. Identifiers are deactivated, never erased.
- **Lifecycle** `active · inactive · deceased · archived · merged` with a transition table in `packages/shared` (who may perform which transition is a permission, not code scattered through services). `merged` is reachable only through the merge workflow and means "absorbed", never "deleted". Nothing is hard-deleted; archiving records who/when/why.
- **Reachability.** A patient must have a mobile number or an active contact with a phone, so the hospital can always reach someone.
- **Embedding.** Identifiers (≤ 10), contacts (≤ 12), insurance references (≤ 5) and the medical profile (bounded lists) are embedded: they are always read with the patient, share its lifecycle, and merge moves them atomically. Documents and timeline events are separate collections (unbounded, different lifecycles).

## Consequences

- One write for registration (plus counter), atomic uniqueness for identifiers, no cross-collection consistency work.
- − Format changes affect only new MRNs; old and new styles coexist by design.
- − Sensitive identifiers are stored in clear in MongoDB (masked on output); field-level encryption is a backlog item (BL-D-33).

## Alternatives considered

MRN from the ObjectId or a timestamp (rejected: not human-friendly, leaks creation time, depends on storage details); a counter per facility (rejected: breaks the one-patient-per-organization model); storing age (rejected: goes stale and conflicts with the date); a separate `patient_identifiers` collection (rejected for Phase 2: needs a transaction for every registration and merge for no gain at these bounds).
