# ADR-0033 — Laboratory: specimens, accession numbers and the work queues

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** 4

## Decision

- **Specimens.** `specimens` is one collected container; it may serve several investigations that need the same specimen type. Statuses
  `collected → received → processing → completed`, or `rejected` from any open state (transitions in `@hospital-erp/shared`). Every transition
  is **one `findOneAndUpdate` with a status precondition** inside a transaction together with its items and the order roll-up, so two people can
  never both collect, receive or reject the same tube (the loser gets 409 `invalid_transition`).
- **Rejection** uses configurable reasons (`rejection_reason` lookups; `other` requires an explanation). Rejecting returns the investigation to
  "waiting for collection" with `recollectionRequired`, keeps the rejected specimen (with its own accession), discards an unverified draft result of
  that specimen and is refused once results are submitted.
- **Accession numbers** — `L-MAIN-261007-0042` (type · facility code · facility-local date · daily sequence per facility and type; radiology uses
  `R-`). Allocated by one atomic `$inc` on a counter row (`accession.<facilityId>.<l|r>.<yyyymmdd>`) inside the collecting transaction, with a
  unique index `(organization, accessionNumber)` as the backstop. Gaps are possible and acceptable; duplicates are not. The date is the
  facility's local day (D52).
- **Label foundation.** `GET /laboratory/specimens/:id/label` returns the printable data (specimen number, accession, MRN, short investigation
  names, specimen type, collection time, facility) and a Code 128 barcode _value_ (the accession). The web renders the barcode in SVG; no special
  hardware is required and no patient name is on the label data.
- **Work queues.** The dashboard answers "what is waiting for me": awaiting collection (urgent first, then oldest), collected / received /
  processing specimens, results awaiting verification, completed and rejected today. Counts are plain indexed `countDocuments`; queue lists are the
  top eight by priority and age.

## Consequences

Concurrency safety needs no application locks for specimens; recollection history is preserved. − The specimen model is "one specimen, one type",
so a pooled/split specimen workflow would extend it later.
