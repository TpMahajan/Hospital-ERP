# ADR-0032 — Diagnostics architecture: catalog → order → items, extending the clinical order

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** 4

## Context

Phase 3 left a generic `clinical_orders` request (lab / radiology / pharmacy / procedure) that could only be created and cancelled.
Phase 4 builds the diagnostics subsystem on top of it. The brief forbids disconnected systems: it must reuse organization, facility,
department, user, patient, encounter, timeline, audit, storage and Socket.IO, and it must not copy any of them.

## Decision

- **Catalog.** `diagnostic_catalog` is organization-level master data (code, name, category, `laboratory | radiology`, specimen type or
  modality, preparation, fasting, turnaround, performing department, per-facility availability, free metadata) plus, for laboratory
  investigations, the **result parameters** (key, label, numeric / qualitative / text, unit, sex- and age-specific reference ranges,
  critical limits, allowed values). Specimen types, specimen **rejection reasons** and **modalities** are configurable `diagnostic_lookups`
  (defaults seeded per organization on first use; retiring never breaks old records). Nothing clinical is hard-coded in the web app.
- **Order = header, item = unit of work.** `diagnostic_orders` is the request (one performing service, one department, one priority, one
  clinical indication). `diagnostic_order_items` is one investigation and carries its own status machine; the catalog definition is
  **snapshotted** into the item so catalog edits never alter work in flight. An order's status is **derived** from its items by one pure
  function (`deriveOrderStatus`, shared and unit-tested) and recomputed inside the same transaction as every item change.
- **Extends the clinical order.** Placing a diagnostic order also creates the linked generic `clinical_orders` row (`diagnosticOrderId`), whose
  status mirrors the diagnostic status, so the visit's Orders list stays truthful. The generic endpoint no longer accepts `lab` / `radiology`
  (422 `use_diagnostic_orders`) and a linked order cannot be cancelled through it (409 `managed_by_diagnostics`). This is a deliberate Phase 3
  behaviour change; the Phase 3 tests that created laboratory orders through the generic endpoint now use `procedure`.
- **Two authorization sides.** Every record carries the **ordering** department (doctors, the patient's chart: `diagnostic.order.*`,
  `diagnostic.result.*`) and the **performing** department (`lab.*`, `radiology.*`). A record is visible to a caller holding the read
  permission of either side at the matching place, otherwise it does not exist (404); an action the caller can see but not do is 403 +
  `ACCESS_DENIED`. Performing-side roles deliberately do **not** hold `diagnostic.order.read`/`diagnostic.result.read` — a radiology technician
  must not read laboratory orders through the ordering side (found and fixed during Phase 4 testing).
- **Single performing department per order.** Items that are done in different departments are placed as separate orders (the web order entry
  splits them automatically); the server refuses a mixed order (422 `mixed_performing_departments`).
- **Permissions re-planned.** The reserved `lab.order.*`, `lab.sample.*`, `lab.result.create`, `lab.report.publish`, `radiology.catalog/order/report.*`
  placeholders are replaced by the set in the brief: `diagnostic.catalog.read|manage`, `diagnostic.order.read|create|update|cancel`,
  `diagnostic.result.read|review`, `lab.read|manage|collect`, `lab.result.write|verify|amend`, `lab.report.read`, `radiology.read|manage`,
  `radiology.study.write`, `radiology.report.write|verify|amend`, `self.diagnostic.read`. A separate `lab.report.verify` was **not** added: a
  laboratory report is composed from verified results, so result verification _is_ report verification.
- **Not built:** PACS/DICOM server, external laboratory/radiology integrations, pharmacy, billing. Studies carry reserved external references
  (`studyInstanceUid`, `externalStudyId`, `pacsRef`, `dicomMetadataRef`) and nothing else.

## Consequences

One state machine per unit of work, atomic precondition-guarded transitions, and a roll-up that cannot disagree with its items. − An order of
mixed departments needs several orders. − Two permission families to reason about (ordering vs performing).
