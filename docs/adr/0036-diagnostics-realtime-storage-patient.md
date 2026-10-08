# ADR-0036 — Real-time, attachments and the patient's view

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** 4

## Decision

- **Real-time** (extends ADR-0009/0027): three permission-gated channels — `laboratory` (`lab.read`, at the **performing** department),
  `radiology` (`radiology.read`, performing) and `diagnostics` (`diagnostic.result.read`, **ordering**). Events `laboratory.item.changed`,
  `radiology.study.changed`, `diagnostic.result.ready` are **signals** (ids, a change label, a status) and are emitted after commit; a missing
  socket layer or Redis never fails an operation. Doctors are told about _results_, not about laboratory workflow.
- **Notifications.** On verification or amendment the ordering clinician gets an in-app notification with a generic title ("Laboratory results are
  ready") and the order number only (D51: in-app channel only).
- **Attachments.** `diagnostic_attachments` stores metadata in MongoDB and bytes in S3 through the existing storage abstraction (type allow-list,
  magic bytes, size bound, scan hook): private objects, server-generated tenant-prefixed keys, short-lived signed URLs, audited access. The key carries
  only opaque ids and a **generic file name** (`attachment.pdf`); the original name lives only in the database record. Upload needs the work-producing
  permission at the performing department; `patientVisible` needs a verifier; an ordering clinician reaches attachments only once something on the
  order is completed.
- **The patient's own view** (`/me/diagnostics`): never takes a patient id; an order id is looked up only among the patient's own orders (other ids →
  404). The DTO is built from an allow-list (friendly statuses, preparation, released results/reports) and carries no accession, specimen, technician,
  rejection, audit or scope data. **Release policy** (`diagnostics.patient_release`, per facility): `after_review` (default — the ordering clinician has
  reviewed it) or `on_verification`. An amended result is withdrawn until it is reviewed again.

## Consequences

The socket cannot become a side channel; attachments cannot leak patient identity through keys; the patient view cannot pick up a staff field by
accident. − Under `after_review`, a result nobody reviews is never released (the doctor's inbox surfaces it as waiting).
