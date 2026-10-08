# Phase 2 Report — Patient Core & Registration

Completed 2026-10-03. Scope: the authoritative patient identity and record foundation, built on Phases 0 and 1.
**Not started (by instruction): Phase 3, OPD/appointments, EMR.** Source documents: no conflicts found.

## 1. Patient architecture

One new domain module, `Backend/src/modules/patients`, layered like every other module (routes → service → model) with a
small `numbering` module beside it (atomic counters). The patient is an **organization-owned** record; facilities and
departments are _associations_ (`associations[{facilityId, departmentId?}]`, with derived `facilityIds` / `departmentIds`
for indexed scoping), so one person is one record across facilities.

| Part                                                         | Responsibility                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `patient.rules.js`                                           | pure rules: normalization, DOB/age, MRN format, status transitions                |
| `duplicate.js`                                               | pure, deterministic duplicate scoring                                             |
| `patient.model.js`, `patient-*.model.js`                     | persistence, indexes, hooks (derived keys, append-only)                           |
| `patient.service.js`                                         | registration, update, contacts, identifiers, lifecycle, search, medical/insurance |
| `patient-document.service.js`, `patient-timeline.service.js` | documents (via StorageService), timeline                                          |
| `patient-merge.service.js`                                   | merge preview/confirm, participant registry                                       |
| `patient-self.service.js`, `me.routes.js`                    | patient self-access (`/me/patient*`)                                              |
| `patient.dto.js`                                             | response shapes and masking (staff / list / self)                                 |
| shared `patient.js`                                          | vocabularies, timeline registry, defaults (web, API and Flutter agree)            |

ADRs: 0019 identity & MRN · 0020 ownership & access · 0021 duplicate detection · 0022 documents · 0023 timeline · 0024 merge.

## 2. MongoDB model / collection design

New: `patients`, `patient_documents`, `patient_timeline_events`, `patient_merge_records`, `counters`; extended: `users`
(`patientId`). Embedded children are bounded (identifiers ≤ 10, contacts ≤ 12, insurance ≤ 5, allergies ≤ 30, alerts ≤ 20,
conditions ≤ 30); unbounded or independently-lifecycled data (documents, timeline, merge records) is referenced. Age is
never stored. Patients are never deleted. Details and rules: `docs/DATABASE_GUIDELINES.md` §3.

## 3. MRN strategy

Atomic per-organization counter (`findOneAndUpdate` `$inc` with upsert inside the registration transaction), formatted from
setting `patient.mrn_format` (`{prefix, separator, digits}`; prefix defaults to the organization code → `DEMO-000001`).
Unique `{organizationId, mrn}` is the backstop. Never reused or edited. **Tested:** 20 concurrent registrations → 20 distinct
MRNs. Decision D31.

## 4. Duplicate detection strategy

Deterministic additive score from a bounded candidate pool (≤ 50, fetched through indexed keys): identifier +40, mobile +30,
e-mail +25, DOB +25 (adjusted for partial/conflicting precision), name similarity (Jaro-Winkler) +30/20/10, address +10,
gender conflict −20, first-name-differs −20. Levels: strong ≥ 75 · possible ≥ 50 · weak ≥ 30. A possible-or-stronger match blocks
registration until the caller acknowledges the review (strong also needs a reason); a **unique identifier already in use is a hard
409** (`identifier_in_use`). Matches outside the caller's scope are reported as count + level only. Nothing merges
automatically. The result lists human-readable reasons ("same mobile · same date of birth"). D35, D41.

## 5. Merge strategy

Preview (audited `PATIENT_MERGE_STARTED`) → confirmation with the duplicate's **typed MRN** and a reason ≥ 10 characters →
**one transaction** that moves identifiers/contacts/associations/portal link to the survivor, re-points documents, timeline
and any registered participant's records, sets the duplicate to `merged` (**kept**, never deleted), writes the merge record,
a timeline event and `PATIENT_MERGED`. Same organization only; only active/inactive records merge; concurrent merges → one
wins; rollback is tested. `patient.merge` is delegation-restricted. Un-merge is not built (BL-D-35). ADR-0024.

## 6. Patient access-control model

- **Visibility** is applied inside the query (`visibilityFilter`); an out-of-scope patient is indistinguishable from a missing
  one → **404**; a visible patient the caller may not act on → **403** + `ACCESS_DENIED` (Phase 1 rule kept, D32).
- **Read/update:** coverage of _any_ associated facility. **Archive/merge:** coverage of the _whole_ footprint, and the
  permission is delegation-restricted (D33, D34).
- **Patient self-access:** `/me/patient*` only — no patient id in the URL; `users.patientId` and `patients.userId` must agree;
  read-only (D37). A patient token gets 403 on staff endpoints. **Guardians: no access** (D36).
- Strict zod bodies (mass-assignment), sensitive identifiers masked, mobile masked in lists, audit by field names only.

## 7. Document storage architecture

The file is the **raw request body** (`POST /patients/:id/documents?filename=&classification=`), validated by the Phase 0
storage framework (MIME allow-list, extension match, magic bytes, size, blocked names), stored under a server-generated
tenant-prefixed key; metadata in `patient_documents`. Download = a **300 s signed URL**, forced `attachment`, audited. Soft
delete keeps the object. Profile photo = a document classification. No public URL exists (verified: unsigned → 403 on a real
S3 server). ADR-0022, D38.

## 8. Timeline architecture

`patient_timeline_events` is append-only (mutation hooks throw; the merge uses a driver-level update inside its transaction).
Event types come from a shared registry where each type declares the permission needed to see it, so later modules add
their events without touching the patients module. ADR-0023.

## 9. API endpoints (28 new)

| Group     | Endpoints (all under `/api/v1`)                                                                                                           | Permission                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Search    | `GET /patients` · `GET /patients/form-options`                                                                                            | `patient.read` / `patient.create`                                                             |
| Register  | `POST /patients/duplicate-check` · `POST /patients`                                                                                       | `patient.create`                                                                              |
| Record    | `GET /patients/{id}` · `PATCH /patients/{id}` · `POST /patients/{id}/status`                                                              | `patient.read` · `patient.update` · `patient.update` or `patient.archive` (per target status) |
| Contacts  | `GET/POST /patients/{id}/contacts` · `PATCH …/contacts/{contactId}`                                                                       | `patient.read` / `patient.update`                                                             |
| IDs       | `POST /patients/{id}/identifiers` · `DELETE …/identifiers/{identifierId}`                                                                 | `patient.update`                                                                              |
| Medical   | `GET/PUT /patients/{id}/medical-profile` · `PUT /patients/{id}/insurance`                                                                 | `patient.read` / `patient.update`                                                             |
| Placement | `POST /patients/{id}/facilities` · `POST /patients/{id}/portal-account`                                                                   | `patient.update` (+ `user.create`)                                                            |
| Timeline  | `GET /patients/{id}/timeline`                                                                                                             | `patient.read` (+ per event type)                                                             |
| Documents | `GET/POST /patients/{id}/documents` · `GET …/documents/{documentId}/url` · `DELETE …/documents/{documentId}` · `GET /patients/{id}/photo` | `file.read` / `file.upload` / `file.delete`                                                   |
| Merge     | `POST /patients/{id}/merge/preview` · `POST /patients/{id}/merge`                                                                         | `patient.merge`                                                                               |
| Self      | `GET /me/patient` · `GET /me/patient/documents` · `GET /me/patient/documents/{documentId}/url`                                            | `self.profile.read` / `self.record.read`                                                      |

`/auth/me` now also returns the linked patient. The brief's separate `/patient-search` is the filterable `GET /patients`
(D40). All documented in OpenAPI (`openapi-patients.js`); a drift test fails on undocumented routes.

## 10. Web pages

`/patients` (search/filter/sort/paging) · `/patients/new` (registration + duplicate review) · `/patients/:id` workspace with
Overview, Personal information, Contacts & IDs, Documents, Medical information, Timeline, Access & audit · `/patients/:id/edit`
· `/patients/:id/merge`. Tabs and actions appear only when the user holds the permission; forms are driven by
`/patients/form-options` (no hard-coded genders or ID types); loading, empty, error, validation and success states throughout.

## 11. Mobile changes

Flutter patient profile (`/profile`, "My profile" for patients): demographics, emergency contacts, allergies/alerts, documents
via signed URLs (`UrlOpener` over `url_launcher`). The repository holds only `/me/patient*` endpoints.

## 12. Permission changes

Activated in the catalog (reserved in Phase 0): `patient.read`, `patient.create`, `patient.update`, `patient.archive`,
`patient.merge`, `file.read`, `file.upload`, `file.delete`, plus the existing `self.profile.read` / `self.record.read` now
enforced. `HIGH_RISK_PERMISSIONS` = `patient.merge`, `patient.archive` (delegation-restricted). Catalog size unchanged (142).
**System role templates were not changed**; the proposed mapping is D30. `docs/RBAC_MATRIX.md` regenerated.

## 13. Audit events (14, category `data`)

`PATIENT_CREATED`, `PATIENT_UPDATED`, `PATIENT_VIEWED`, `PATIENT_STATUS_CHANGED`, `PATIENT_ARCHIVED`, `PATIENT_CONTACT_CREATED`,
`PATIENT_CONTACT_UPDATED`, `PATIENT_FACILITY_ASSOCIATED`, `PATIENT_PORTAL_LINKED`, `PATIENT_DOCUMENT_UPLOADED`,
`PATIENT_DOCUMENT_ACCESSED`, `PATIENT_DOCUMENT_DELETED`, `PATIENT_MERGE_STARTED`, `PATIENT_MERGED` — field names, never values.
List/search results are not audited (D39).

## 14. Indexes

`patients`: 13 (MRN unique, unique identifiers partial, identifier / phone / e-mail / DOB / search tokens, status, facility,
department, name sort, user link, merge lineage) · `patient_documents`: 3 · `patient_timeline_events`: 1 ·
`patient_merge_records`: 2 · `counters`: 1 · `users`: `patientId` partial unique. Every index maps to a query
(`docs/DATABASE_GUIDELINES.md` §4); `explain` on 1 500 patients shows no COLLSCAN for search and scoped lists.

## 15. Seed data

10 synthetic patients `DEMO-000001…000010` (adult, minor, elderly, approximate age, unknown DOB, archived, deceased, and a
**duplicate pair** Neha Chavan / Neha Chauhan across both facilities), `records@demo.example` (medical records officer: custom
role with `patient.*` + `file.*`), `patient001@demo.example` (portal login linked to DEMO-000001); idempotent, refused in
production. Demo users: 10 in total.

## 16. Security test results

Review table S1–S14 in `docs/SECURITY.md` (all ✅): organization/facility/department isolation, authorization boundaries,
patient self-access, mass assignment, query injection, MRN and unique-identifier integrity under concurrency, merge safety,
document security, sensitive-data exposure (audit rows and captured logs contain no PII), audit coverage, rate limiting,
timeline integrity. **Stop conditions checked: none triggered** (no MRN collision, no cross-tenant leakage, no public document
URL, no destructive merge, no PII in logs).

## 17. Backend test results

**423 tests: 416 pass, 7 skipped (live Redis / live S3 — need those services), 0 fail.** New: unit `patient-rules` (19),
`patient-dto` (7); integration `phase2-patients` (46), `phase2-documents` (11), `phase2-merge` (11), `phase2-hardening` (4),
`phase2-seed` (3); updated `authz`, `phase1-workflow`, `seed-and-schema`, `query-safety`, `storage`, `openapi`.
Shared package: 14 pass.

## 18. Web test results

**161 pass**, production build green (new `patients.test.jsx`; `app.test.jsx` and `navigation.test.js` updated).

## 19. Flutter test results

**67 pass**, `flutter analyze` — no issues (new `patient_profile_test.dart`).

## 20. E2E results (real browser, throwaway database, real S3-compatible server)

- Records officer: list of 10 → register a patient matching two existing ones → review screen shows both as **strong** with
  reasons, nothing saved → acknowledged with a reason → `DEMO-000011` created → emergency contact added → PDF uploaded → signed link
  works (200) and the same URL **without** the signature is **403** → timeline and Access & audit show the five events.
- Restricted user (`reception@`): sees only the 7 Main Campus patients; the North patient is 404; no Documents/Merge/audit UI;
  documents 403, merge 403, archive 403 + `ACCESS_DENIED`; deactivate allowed.
- Patient identity (`patient001@`, mobile client type): `/me/patient` returns only their record; `/patients` 403; admin routes 404.
- Not done: iOS Simulator / physical device pass (BL-D-19); the E2E was driven by hand through the browser pane, not by an
  automated suite (BL-D-11).

## 21. Docker / build results

`npm run validate` green (ESLint, Prettier, structure guard, RBAC matrix, secret scan — 383 files clean, `npm audit`: 0
vulnerabilities). Both images build (API and web). **Deploy + rollback rehearsal passed** (failed release rejected and rolled
back; smoke passed). Not run: Android/iOS release builds with `url_launcher` (`launchUrl` needs no manifest `<queries>`).

## 22. Known limitations

- Sensitive identifiers are masked but **not encrypted at rest** (BL-D-33); no malware scanning (BL-D-06); no post-upload
  verification for direct uploads (BL-D-05).
- Duplicate scoring is tuned on synthetic data only (BL-D-34); no un-merge (BL-D-35).
- Guardians cannot act for a patient; patient self-access is read-only (BL-D-36).
- Profile photo and document preview are not rendered in the UIs (BL-D-37); audit tab shows a short user reference (BL-D-39).
- Role templates do not yet grant the new permissions to real roles beyond the receptionist (D30) — until decided, only custom
  roles (e.g. the demo records officer) can archive, merge or handle documents.
- The compose `s3` profile's MinIO image could not be pulled here; the E2E used another S3 server (BL-D-38).
- CI/CD and cloud infrastructure remain unverified on real GitHub/AWS (BL-D-20).
- A **Phase 0 defect** was found and fixed: storage audit rows (`FILE_UPLOADED/ACCESSED`) were silently dropped because the
  audit `target.id` exceeded 64 characters, and the filename reached an error log. Nothing was deployed at the time.

## 23. Decisions requiring approval

D30 – D41 in `docs/DECISIONS_PENDING.md`: role-template mapping (D30, the important one), MRN scope/format, 404 vs 403, cross-facility
visibility, delegation-restricted merge/archive, unique identifiers, guardian access, self-access, document retention, audit
scope, routes, duplicate thresholds.

## 24. Backlog changes

BL-2.00 → Done with BL-2.01 – BL-2.15; discovered BL-D-33 – BL-D-39; BL-D-30 annotated.

## 25. Development-history changes

Three entries appended (start & decisions with the defects, web & Flutter, E2E).

## 26. Recommended Phase 3 scope — Appointments, Reception & OPD (BL-3.00)

1. **Decide D30 first** (role templates for reception, doctors, nurses, records) so Phase 3 does not rely on custom roles.
2. Doctor schedules and slot generation (per facility/department, working hours from settings).
3. Appointment booking / reschedule / cancel and walk-ins, linked to `patientId` only (no patient data copied).
4. Check-in and queue / token management — the first real-time channel (permission-gated room per facility).
5. OPD encounter shell (visit record + reception-visible vs clinical-only fields), with **no** EMR content — reception must not
   edit clinical data.
6. Register Phase 3 modules as **merge participants** and **timeline event types** (appointments, visits) so merge and the timeline
   keep working; add the matching tests.
7. Reception and doctor-dashboard web pages; Flutter appointment viewing remains Phase 15.

Out of scope for Phase 3: clinical notes/orders (Phase 4), billing, lab/radiology/pharmacy.
