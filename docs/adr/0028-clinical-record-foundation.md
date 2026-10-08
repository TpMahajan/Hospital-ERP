# ADR-0028 — Clinical record foundation: vitals, diagnoses, notes, prescriptions, orders

**Status:** Accepted · **Date:** 2026-10-04 · **Phase:** 3

## Decision

Clinical content has its own permissions, **separate from `patient.*`** (demographics and clinical content have different audiences):
`clinical.read/write`, `vitals.read/write`, `diagnosis.read/write`, `prescription.read/write`, `clinical.order.read/create/cancel`,
`encounter.read/create/update/complete`. All are scope-aware; everything is bound to an encounter, and the patient is derived from the
encounter on the server (never accepted from the client).

- **Vitals** are immutable measurements. Each field is range-validated (plausibility bounds, not interpretation); BMI is derived. A mistake
  is **voided** (reason required, original kept), never edited. The system produces no "normal/abnormal" labels or alerts (that is
  clinical decision support, out of scope).
- **Diagnoses** are free text with optional code (`system`, `code`); at most **one primary** per encounter (partial unique index +
  409 `primary_exists`); changes are updates with history, mistakes are voided.
- **Notes** (`draft → final → amended`) are for addenda and extra documentation; final notes are immutable and amended through a new
  revision that keeps the trail. The consultation draft (ADR-0027) is not a note.
- **Prescriptions** are a **foundation without pharmacy**: items (medication name free text, dosage, route, frequency, duration, quantity,
  instructions), statuses `draft → issued | cancelled`, **one draft per encounter** (partial unique index), `revision` for optimistic
  concurrency, issue needs at least one complete item. Issued prescriptions are immutable and can be cancelled with a reason. No stock,
  dispensing, interaction or dose checking exists (Phase 7 owns them).
- **Clinical orders** (`lab | radiology | pharmacy | procedure`) are requests only: `requested → cancelled`, with a free-text description.
  The owning modules (Phases 5–6) will take over the lifecycle; the order collection already carries the `{type, status}` worklist index.
- **Audit names fields and ids, never clinical text.** `CONSULTATION_SAVED` records which sections changed; `DIAGNOSIS_RECORDED` records the
  diagnosis id and rank, not the wording.
- **Patient timeline**: clinical events are posted as facts without wording (e.g. "Diagnosis recorded", never the diagnosis), and every type
  carries the permission needed to see it (ADR-0023, ADR-0029) so reception does not see clinical events.

## Consequences

A narrow, safe base that Phase 4 extends (problem list, templates, results review) without migrations of meaning. − Vocabulary for
medications and diagnoses stays free text until a formulary/terminology decision is made (D45, BL-D-43).
