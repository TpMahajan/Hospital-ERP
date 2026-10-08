# ADR-0024 — Patient merge: controlled, reviewed, transactional and never destructive

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2

## Decision

- **Authority.** `patient.merge` (delegation-restricted, held by no approved template) covering every association of **both** patients; same organization (a platform operator merging across organizations gets 422 `different_organization`; another tenant's record is 404). Only `active`/`inactive` records merge; deceased and archived records must be restored deliberately first; two patients that both have a login cannot be merged.
- **Review → confirm.** `POST /patients/:id/merge/preview` (audited as `PATIENT_MERGE_STARTED`) shows both records, conflicting values (the survivor's win), fields that could be copied from the duplicate (an allow-list the reviewer chooses from) and what will move. Confirmation needs a reason (≥ 10 characters) and the **typed MRN of the duplicate**.
- **One transaction.** The duplicate is saved as `merged` (`mergedIntoPatientId`, `mergedAt`, `mergedBy`, `mergeReason`; its identifiers become inactive, freeing unique values), then the survivor absorbs identifiers, contacts (de-duplicated by name+phone), facility associations and the portal login; every **merge participant** re-points its references (documents and timeline now; each later module registers once via `registerParticipant` and is included in every future merge); a permanent `patient_merge_records` document records exactly what moved; `PATIENT_MERGED` is audited strictly inside the transaction. If any step fails nothing changes.
- **Never deleted.** The duplicate stays readable, read-only, pointing at the survivor; `GET` shows `mergedInto`. Default lists exclude merged records.
- **Safe for the future.** All future clinical records reference `patientId`; because merge re-points through participants (and the duplicate keeps a forward pointer), no cascading deletion exists anywhere.

## Consequences

Merge is explainable, audited, atomic and extensible. − "Unmerge" is not implemented; the merge record keeps what a future unmerge needs (BL-D-35). − Concurrent merges of one duplicate are serialised by the transaction and the unique `mergedPatientId` record: exactly one succeeds (tested).
