# ADR-0035 — Radiology workflow, reporting and the timeline

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** 4

## Decision

- **Study lifecycle.** `radiology_studies`: `scheduled → in_progress → completed` (or `cancelled`, which returns the investigation to the waiting queue
  so it can be scheduled again). One **live** study per order item (partial unique index), so two technicians scheduling at once get one 201 and one 409. A named **room** cannot be double-booked (a per-room lock serialises schedulers; overlapping live studies → 409 `room_busy`); studies without a
  room are not checked. Accession `R-…`. Modality comes from the catalog (configurable lookup), body part defaults from the catalog, laterality is an enum.
- **Reporting.** `diagnostic_reports` (technique, **findings**, **impression** — separate fields, visually distinct in the UI) with
  `draft → submitted → verified`; only a **completed** study can be reported; only the author edits or submits a draft; verification is a separate
  permission and, by default, a different person; amendments append versions exactly as in ADR-0034. The ordering clinician sees **only a verified report**.
- **PACS/DICOM.** Not implemented; the study has optional reserved fields for a later integration and nothing consumes them.
- **Timeline** (ADR-0029 registry): `diagnostic.order.created|cancelled`, `specimen.collected|received|rejected`, `diagnostic.result.entered|verified|amended`,
  `diagnostic.report.completed|amended`, `diagnostic.result.reviewed`. Each declares the permission that shows it (`diagnostic.order.read`, `lab.read`,
  `diagnostic.result.read`), so reception sees none, a technician sees specimen events but not results. Summaries are short generic sentences with
  the order number — no investigation name, value or finding.
- **Doctor review.** `diagnostic_reviews` records a clinician acknowledging a verified result at a **content version**; idempotent per clinician and
  version (a duplicate key is handled outside the transaction — a duplicate inside one would abort it); an amendment makes the result "waiting for
  review" again.

## Consequences

Radiology has the same integrity guarantees as laboratory with no separate mechanism. − Room checking only works when a room is named.
