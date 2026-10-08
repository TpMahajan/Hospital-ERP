# ADR-0034 — Results: entry, verification and amendment integrity

**Status:** Accepted · **Date:** 2026-10-07 · **Phase:** 4

## Decision

- **Structured results.** `laboratory_results` holds one row per catalog parameter (value, unit, the reference range **picked for this patient's
  sex and age**, flag, optional note). The structure belongs to the catalog: unknown keys are refused, numeric values must parse, qualitative values
  must be one of the configured options, an investigation with no parameters gets a single free-text row. **Flags** (`low`, `high`, `critical_low`,
  `critical_high`, `abnormal`, `normal`, `none`) are computed by the server by _comparing_ with the configured limits — a comparison, not a clinical
  interpretation — and every flag has a label and a symbol so it is never colour-only.
- **Three separate permissions.** Entering (`lab.result.write`), verifying (`lab.result.verify`) and amending (`lab.result.amend`); holding one never
  implies another. By default the person who entered or submitted a result **cannot verify it** (setting `diagnostics.separate_verifier`, per
  organization/facility, default on → 403 `separate_verifier_required` + `ACCESS_DENIED` audit). Radiology reports follow the same rule.
- **States.** `draft → submitted → verified`. A verifier may **return** a submitted result with a reason (back to `draft`). Drafts are
  revision-checked (stale save → 409 `stale_revision`); a submitted result is locked.
- **Verified content is never edited in place.** Verification writes **version 1** into `diagnostic_report_versions` (append-only: update and delete
  throw). An **amendment** (reason required, `contentVersion` checked) writes the next version, raises `contentVersion`, flags the investigation
  for **clinician re-review** and records `diagnostic.result.amended` + `diagnostic.report.amended` timeline events. The history endpoint returns
  every version, newest first, with who changed what, when and why, so previous values are always recoverable. Concurrent amendments or
  verifications: one wins, the other is 409.
- **No clinical text in the trail.** Audit rows and timeline summaries name ids, numbers and field names — never a value, an interpretation, a note or a
  finding (asserted over the whole audit and timeline collections in the tests). The amendment _reason_ is audited by design.

## Consequences

Integrity is enforced by guarded atomic updates and an immutable version store rather than by convention. − "Amended after release" withdraws the result
from the patient until it is reviewed again (D58).
