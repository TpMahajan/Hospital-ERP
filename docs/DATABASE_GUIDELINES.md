# Database Guidelines (MongoDB)

MongoDB is chosen for flexible clinical/document/workflow structures — but design stays disciplined
(Project Context §10, Tech Stack §8). Do **not** translate relational PK/FK thinking 1:1; document, per
relationship, whether data is embedded or referenced, which indexes serve which queries, and where transaction
boundaries are. Models live next to their module (`Backend/src/modules/*/*.model.js`) and are registered in
`Backend/src/models.js`.

## 1. Conventions (enforced by `core/db/base-schema.js` unless noted)

| Rule                 | Detail                                                                                                                                                                                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifiers          | ObjectId `_id`; JSON exposes `id` (string). Business numbers (patient no., invoice no.) are **separate fields** with their own unique indexes — never the `_id`.                                                                                                                                                            |
| Timestamps           | `createdAt` / `updatedAt` (UTC `Date`) on every collection. `audit_logs` has `createdAt` only.                                                                                                                                                                                                                              |
| Strictness           | Schemas use `strict: 'throw'`: unknown fields fail loudly instead of being silently dropped.                                                                                                                                                                                                                                |
| Soft delete          | Master/clinical data uses `deletedAt` (null = live) — organizations, facilities, departments, users. Hard delete is reserved for TTL-purged operational data (sessions) and is never used for clinical/financial records. Queries must filter `deletedAt: null`.                                                            |
| Audit fields         | Master data carries `createdBy` / `updatedBy` (User refs). Meaningful changes also emit audit events with before/after.                                                                                                                                                                                                     |
| Tenancy              | Every business collection carries `organizationId` (and `facilityId` / `departmentId` where the record lives at that level) so the RBAC scope filter applies **uniformly** (`scopeFilter` maps these three fields). A collection without `organizationId` must justify it in its schema comment (platform-level data only). |
| References           | ObjectId refs; the **owning module's service** is the only way another module reads/writes the entity. No copied "denormalised master data" without an owner and a refresh rule.                                                                                                                                            |
| Enumerations         | Stored as lowercase strings with schema `enum`.                                                                                                                                                                                                                                                                             |
| Time & money         | UTC instants; money as integer minor units + currency (Phase 10).                                                                                                                                                                                                                                                           |
| Operators in queries | Mongoose runs with `sanitizeFilter: true`. Server-built operators go through `core/db/query.js` (`inList`, `gt`, `between`, `startsWithText`, …) which accept **values only**. Never pass a request-derived object into a filter.                                                                                           |
| Search text          | Escape user text (`containsText` / `startsWithText`); never build a `$regex` from raw input.                                                                                                                                                                                                                                |

## 2. Embed vs reference

| Use **references** when                          | Use **embedding** when              |
| ------------------------------------------------ | ----------------------------------- |
| Data is large or unbounded                       | Data is tightly owned by one parent |
| It changes independently / has its own lifecycle | It is read together with the parent |
| Several workflows reuse it                       | Size is small and bounded           |
| Access control differs                           | It needs no independent lifecycle   |

Decisions made in Phase 0:

| Relationship                                          | Choice                                                                                                                           | Why                                                                                                                                                                                                                  |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users.roleAssignments[] → roles`                     | **Embedded assignments** `{roleId, scope, assignedAt, assignedBy}` referencing the role                                          | Bounded (a handful per user), always read with the user for every request; the _role_ is a reference because it is shared and changes independently. Indexed on `roleAssignments.roleId` for "who holds this role?". |
| `roles.permissions`                                   | **Embedded array of permission codes**                                                                                           | Bounded (≤ ~150), read with the role on every authorization, codes are stable strings validated against the catalog. The `permissions` collection mirrors the catalog for tooling/admin UI.                          |
| `users → credentials`                                 | **Separate collection** (1:1, `userId` unique)                                                                                   | The password hash can never be loaded or projected by accident when reading users; different access pattern and sensitivity.                                                                                         |
| `users → sessions`                                    | Separate collection (1:N)                                                                                                        | Unbounded, own lifecycle (TTL purge), per-device.                                                                                                                                                                    |
| `facilities → organization`, `departments → facility` | References with denormalised `organizationId` on departments                                                                     | Needed for scope filtering without a `$lookup` on the hot path. The denormalised id is owned by the Organization module and immutable after creation.                                                                |
| `audit_logs.actor/target`                             | Ids stored **by value** (no refs/populates)                                                                                      | An audit row must stay meaningful if the referenced record is later changed or removed.                                                                                                                              |
| Files                                                 | **S3 object + metadata document** (`documents`, Phase 2) holding key, owner, patient/record ref, MIME, size, uploader, retention | Never store file bytes in Mongo (Project Context §11).                                                                                                                                                               |

## 3. Collections (created in Phase 0, given their API and extended in Phase 1)

| Collection        | Owner module  | Purpose                                                                                        | Notes                                                                                                                                                       |
| ----------------- | ------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations`   | organizations | Hospital group / tenant root                                                                   | soft-delete; unique `code`; IANA `timezone`, BCP-47 `locale`, ISO-4217 `currency`, branding, contact, address; status `active ⇄ inactive` with who/when/why |
| `facilities`      | organizations | Branch / site                                                                                  | `organizationId` + `code` immutable; unique `code` per organization; type, address, contact, status lifecycle                                               |
| `departments`     | organizations | Department within a facility                                                                   | `facilityId`, denormalised `organizationId`, `code` immutable; unique `code` per facility; departments are data, not an enum                                |
| `users`           | users         | Identity, status, role assignments, optional **staff profile**, preferences                    | email globally unique (ADR-0006); `userType: staff \| patient \| service \| external`; denormalised `scopeIndex` (ADR-0017); `searchTokens`                 |
| `credentials`     | users         | Password hash, failed-login counter, automatic lock, **administrative lock**, must-change flag | one per user; never exposed; `adminLocked` is not cleared by lock expiry                                                                                    |
| `roles`           | rbac          | Named permission bundle                                                                        | `organizationId: null` = **system role** (code-owned, immutable, re-synced each deploy); set = organization custom role                                     |
| `permissions`     | rbac          | Mirror of the code catalog                                                                     | removed codes become `deprecated`, never deleted                                                                                                            |
| `sessions`        | auth          | One per login/device; owns the refresh-token chain                                             | hashes only; TTL purge                                                                                                                                      |
| `audit_logs`      | audit         | Append-only audit trail                                                                        | updates/deletes throw; see SECURITY.md §8                                                                                                                   |
| `system_settings` | settings      | Runtime configuration: organization value + optional **facility override**                     | typed registry (`settings.registry.js`); only declared keys; not for secrets/infrastructure config                                                          |

**Phase 1 created no new collections**: it gave the ten foundation collections their administration API/UI and extended the
documents (staff profile, `scopeIndex`, `searchTokens`, admin lock, facility-level settings). Ownership, references and
lifecycle for each are in ADR-0016 (hierarchy, identity) and ADR-0018 (master-data conventions). References are ObjectIds
(`facilityId`, `departmentId`, `roleId`, `userId`…); the only embedded children are bounded and share their parent's
lifecycle (role assignments, staff profile, licence references ≤ 5, a role's permission codes). Nothing is hard-deleted:
master data uses `status` (+ `deletedAt` reserved), users are deactivated.

**Search.** Organizations, facilities, departments, users and roles carry `searchTokens` (lower-cased word and whole-value
tokens, ≤ 24 × 40 chars, `select: false`, recomputed on every `save()` — never write these documents with `updateOne`).
A list `q` becomes anchored prefix matches on that indexed multikey array (`core/db/searchable.js`).

### Phase 2 collections (patient core)

| Collection                | Owner module | System of record for                                    | Shape / lifecycle                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `patients`                | patients     | the person's identity and baseline demographics         | Organization-owned. Embedded, **bounded** children (identifiers ≤ 10, contacts ≤ 12, insurance ≤ 5, allergies ≤ 30, alerts ≤ 20, conditions ≤ 30). DOB + `dobPrecision` only — **age is computed, never stored**. Never hard-deleted: `status` active · inactive · deceased · archived · merged. |
| `patient_documents`       | patients     | document **metadata** (the bytes are in object storage) | One row per file; `objectKey` generated server-side; soft delete (`status: deleted`) keeps the object. `originalPatientId` records where a merge moved it from.                                                                                                                                  |
| `patient_timeline_events` | patients     | the patient-visible history                             | **Append-only** (mutation hooks throw). Event types come from the shared registry; each carries the permission needed to see it. A merge re-points rows with a driver-level update inside its transaction.                                                                                       |
| `patient_merge_records`   | patients     | what a merge did and why                                | One row per merged-away patient (unique `mergedPatientId`) with the counts and ids of what moved (`moved`); the duplicate patient document is **kept** with `status: merged`.                                                                                                                    |
| `counters`                | numbering    | per-organization sequences                              | `{organizationId, key, value}`, advanced with one atomic `findOneAndUpdate` (`$inc`, upsert). The MRN is the formatted counter value — collision-free under concurrency (tested with 20 parallel registrations).                                                                                 |

Rules specific to patients:

- **Facility association is data, not ownership.** `associations[{facilityId, departmentId?}]` is authoritative;
  `facilityIds` / `departmentIds` are _derived_ arrays maintained by the model hook purely so scoped list queries are
  indexed. Never write them by hand.
- **Unique identifiers.** Identifier types flagged unique (e.g. national id) write a normalized value into the flat
  `uniqueKeys` array; the **partial** unique index `{organizationId, uniqueKeys}` (only when the array is non-empty)
  makes the database, not the application, the arbiter. Non-unique types (e.g. insurance member id) never collide.
  _Why a flat array:_ a unique multikey index over `identifiers.key` indexes `null` for a patient whose identifiers are
  all non-unique, so a second such patient collided (found in Phase 2 testing).
- **Search keys.** `keys.phones` / `keys.email` hold normalized values (phone key = last ten digits; lower-cased
  e-mail) and `searchTokens` hold name/MRN prefixes — all recomputed on `save()`; never write patients with
  `updateOne` on name or contact fields.
- **Queries go through `core/db/query.js`** (`inList`, `ne`, `elemMatch`, `startsWithToken`…): `sanitizeFilter` is on, and
  a unit test forbids hand-written operators. `aggregate()` does not cast string ids — use `countDocuments`.
- **Merge is a transaction** (ADR-0024): survivor update, duplicate → `merged`, participant re-pointing, merge record,
  timeline and audit commit or roll back together.

### Phase 3 collections (scheduling, OPD, encounters, clinical foundation)

| Collection         | Owner module  | System of record for                             | Shape / lifecycle                                                                                                                                                                                    |
| ------------------ | ------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor_schedules` | scheduling    | a provider's weekly working pattern at one place | Weekly day → ranges, `slotMinutes`, validity window. **One active pattern per provider per place** (partial unique index); deactivated patterns are kept. Slots are **computed**, never stored.      |
| `schedule_blocks`  | scheduling    | leave / blocked time                             | Time ranges (`startAt`/`endAt`, UTC) with a reason; removed with `status`, not deleted.                                                                                                              |
| `appointments`     | appointments  | a booked slot                                    | `startAt`/`endAt` (UTC) + `localDate`, `startTime`, `timezone`; `holdsSlot` is derived from status. Bounded `history[]` of transitions. Reschedule retires the old row and creates a new linked one. |
| `encounters`       | encounters    | an OPD visit and its consultation draft          | Embedded consultation (one bounded, single-author document with a `revision`); `isOpen` derived from status; links to appointment and queue entry. Frozen once completed.                            |
| `opd_queue`        | opd           | the queue entry and its token                    | One per encounter. Token from an atomic per-department-per-day counter; `priorityRank` + `orderAt` give the service order; derived delay is not stored.                                              |
| `vitals`           | clinical      | immutable measurements                           | One document per measurement set; voided (reason), never edited.                                                                                                                                     |
| `diagnoses`        | clinical      | diagnoses of a visit                             | Free text + optional code; one **active primary** per encounter (partial unique index); voided, never deleted.                                                                                       |
| `clinical_notes`   | clinical      | addenda / additional documentation               | `draft → final → amended` with a bounded amendment trail; final notes immutable.                                                                                                                     |
| `prescriptions`    | clinical      | prescriptions (foundation, no pharmacy)          | Embedded bounded `items[]`; **one draft per encounter** (partial unique index); issued rows are immutable, only cancellable.                                                                         |
| `clinical_orders`  | clinical      | requests for lab / radiology / procedures        | Request only (`requested → cancelled`); the `{type, status}` worklist index is ready for the modules that will fulfil them.                                                                          |
| `notifications`    | notifications | in-app inbox rows                                | Addressed to a user; `readAt`; no clinical content. Provider channels read from here in Phase 12.                                                                                                    |

Rules specific to Phase 3:

- **Anything that must not happen twice has a database backstop.** Double booking `{providerId, startAt}` (partial: `holdsSlot`), one
  encounter per appointment, one queue entry per encounter, unique token per department-day, one open visit per patient per department,
  one active primary diagnosis, one draft prescription per encounter, one active schedule per provider per place.
- **Overlap and "at most one active X" cannot be unique indexes**, so they run under a **transactional lock**: `counter.acquireLock(orgId, key,
{session})` increments a counter document inside the transaction, which serialises concurrent transactions on that key (per provider-day
  for bookings, per provider for "one active patient"). The unique indexes stay as the final guard.
- **Status changes are compare-and-set**: `findOneAndUpdate({_id, status: expected}, …)`. Derived fields (`holdsSlot`, `isOpen`,
  `priorityRank`) must be set **explicitly** in that update — validate/save hooks do not run on updates.
- **Time**: instants are UTC `Date`s; the organization-local calendar day is stored beside them (`localDate`, `queueDate`) for indexed
  day queries; conversion lives in `core/time/zoned.js` (DST-safe, tested around a spring-forward gap and an autumn overlap).
- **Patient references** are by id only (never copied demographics); every collection holding a `patientId` registers a **merge participant**
  (`container.js`) so a merge re-points it.
- **Clinical text never reaches audit rows or logs** — metadata holds ids and field names only.

Collections from the Tech Stack list that are **not** created yet (lab, billing, inventory, …) are created
by their phase after a per-workflow design review. Do not add speculative collections.

## 4. Indexes (every one maps to a query; justify new ones the same way)

| Collection              | Index                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Serves                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| organizations           | `{code}` unique · `{status}` · `{searchTokens}`                                                                                                                                                                                                                                                                                                                                                                                                                                                   | lookups by code; status filters; name/code search                                                                                                                                                                                                           |
| facilities              | `{organizationId, code}` unique · `{organizationId, status, name}` · `{organizationId, searchTokens}`                                                                                                                                                                                                                                                                                                                                                                                             | uniqueness (duplicate check is the index); scoped lists; scoped search                                                                                                                                                                                      |
| departments             | `{facilityId, code}` unique · `{organizationId, facilityId, status, name}` · `{facilityId, searchTokens}`                                                                                                                                                                                                                                                                                                                                                                                         | uniqueness; scoped lists; per-facility search                                                                                                                                                                                                               |
| users                   | `{email}` unique · `{organizationId, status}` · `{scopeIndex.organizationIds, status}` · `{scopeIndex.facilityIds, status}` · `{scopeIndex.departmentIds, status}` · `{searchTokens}` · `{organizationId, staffProfile.employeeId}` unique **partial** (only when set) · `{roleAssignments.roleId}`                                                                                                                                                                                               | login; "users visible to this administrator" (org / facility / department) without scanning; search; unique employee id; role-holder and role-in-use queries                                                                                                |
| credentials             | `{userId}` unique                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | login credential fetch                                                                                                                                                                                                                                      |
| permissions             | `{code}` unique · `{domain}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | catalog sync; domain filter                                                                                                                                                                                                                                 |
| roles                   | `{organizationId, key}` unique · `{searchTokens}`                                                                                                                                                                                                                                                                                                                                                                                                                                                 | uniqueness per owner (system keys are unique because `null` is one value); name search                                                                                                                                                                      |
| sessions                | `{userId, revokedAt, expiresAt}` · `{organizationId, revokedAt, expiresAt}` · `{purgeAt}` **TTL (expireAfterSeconds: 0)**                                                                                                                                                                                                                                                                                                                                                                         | own and administrator-viewed active sessions; organization deactivation sweep; physical purge                                                                                                                                                               |
| audit_logs              | `{organizationId, createdAt:-1}` · `{actor.userId, createdAt:-1}` · `{event, createdAt:-1}` · `{category, createdAt:-1}` · `{target.type, target.id, createdAt:-1}`                                                                                                                                                                                                                                                                                                                               | org timeline (scoped list), user activity, event type, category tabs, history of one record                                                                                                                                                                 |
| system_settings         | `{organizationId, facilityId, key}` unique                                                                                                                                                                                                                                                                                                                                                                                                                                                        | resolution (facility → organization → default)                                                                                                                                                                                                              |
| patients                | `{organizationId, mrn}` unique · `{organizationId, uniqueKeys}` unique **partial** · `{organizationId, identifiers.key}` · `{organizationId, keys.phones}` · `{organizationId, keys.email}` · `{organizationId, dateOfBirth}` · `{organizationId, searchTokens}` · `{organizationId, status, createdAt}` · `{organizationId, facilityIds, createdAt}` · `{organizationId, departmentIds, createdAt}` · `{organizationId, sortName}` · `{userId}` unique partial · `{mergedIntoPatientId}` partial | MRN uniqueness and lookup; one holder per unique identifier; duplicate candidates by identifier / phone / e-mail / DOB; name & MRN prefix search; default, facility-scoped and department-scoped lists; name sort; portal link (self-access); merge lineage |
| patient_documents       | `{patientId, status, createdAt}` · `{objectKey}` unique · `{originalPatientId}`                                                                                                                                                                                                                                                                                                                                                                                                                   | a patient's documents; object-key uniqueness; merge bookkeeping                                                                                                                                                                                             |
| patient_timeline_events | `{patientId, occurredAt:-1, _id:-1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                              | the timeline page (stable newest-first ordering)                                                                                                                                                                                                            |
| patient_merge_records   | `{mergedPatientId}` unique · `{survivorPatientId, mergedAt:-1}`                                                                                                                                                                                                                                                                                                                                                                                                                                   | a patient can be merged away once; merge history of a survivor                                                                                                                                                                                              |
| counters                | `{organizationId, key}` unique                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | atomic increment target                                                                                                                                                                                                                                     |

Rules: no index without a documented query; verify with `explain()` before adding; weigh write cost (audit_logs
is write-heavy — keep its index count low); compound indexes lead with the equality fields then the sort field.
**Index builds in production** are an explicit deploy step (`npm run db:indexes`, `MONGODB_AUTO_INDEX=false`) so they
never run implicitly during a traffic burst. `syncIndexes()` also **drops** indexes missing from the schema — read its output.

## 5. Transactions

`db.withTransaction(async (session) => …)` (`core/db/database.js`) — requires a replica set (the dev compose file runs
a single-node one so behaviour matches production; Atlas/DocumentDB clusters qualify). Use for multi-document
invariants — e.g. "dispense medicine → stock movement → invoice line", "bed allocation", refund approval (Phase 7–10).
Pass `session` to **every** operation inside. Audit entries that must commit/rollback with the business change use
`audit.record(entry, { strict: true, session })` (covered by a test that proves rollback). Keep transactions short;
no external calls (S3, HTTP, e-mail) inside them. `MONGODB_TRANSACTIONS_ENABLED=false` exists for constrained dev
setups and is rejected in staging/production. **Per-resource locks (Phase 3):** `counter.acquireLock(orgId, key, {session})` increments a
counter document inside the transaction so that concurrent transactions on one key (a provider's day, a provider's active consultation)
queue behind each other; use it for interval-overlap and "at most one active" rules a unique index cannot express, and keep a partial
unique index as the backstop where one can.

**Operational requirement — file descriptors.** `mongod` keeps one file per collection and index open, so it needs a
high `nofile` limit (MongoDB recommends **64000**). A runtime default of 1024 makes it abort with `TooManyFilesOpen`
(seen during Phase 0: a test run created many short-lived databases and the dev container crashed). The dev compose file
and the CI MongoDB container set it explicitly; managed services handle it for you; self-managed hosts must set it.
Interrupted test runs can leave `hospital_erp_test_*` databases behind — `npm run test:cleanup -w Backend` removes them.

## 6. Seeding & migrations

- **Seed** (`npm run seed`, idempotent, safe every deploy): ensure indexes → sync permissions → sync system roles →
  bootstrap super admin (only if absent; never resets a password) → optional demo data (**refused in production**;
  Phase 2 adds 10 synthetic patients `DEMO-000001…`, a records officer and one patient portal login).
- **Schema migrations**: Phase 0 has none (nothing is deployed). Policy from the first release that needs one:
  versioned scripts in `Backend/src/migrations/NNNN-description.js`, recorded in a `schema_migrations` collection,
  run once per environment **before** the new API version starts, written to be **backward compatible**
  (expand → migrate data → contract across two releases) so rollback to the previous image stays possible.
  Backlog: BL-D-18 (migration runner).

## 7. Retention, backup, recovery

| Data                             | Retention                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`                       | Purged 30 days after absolute expiry (TTL)                                                                                              |
| `audit_logs`                     | **Never auto-deleted.** Retention/archival policy (e.g. export older than N months to S3 Glacier) is a compliance decision — BL-D-07    |
| Clinical/financial records       | Soft delete only; statutory retention periods to be confirmed with the hospital's legal/compliance owner (open decision)                |
| Patients                         | **Never deleted** — archived or merged instead; a merged-away record is retained for lineage (D-patient-retention in DECISIONS_PENDING) |
| Patient documents                | Soft delete: metadata kept, the S3 object **retained** (no purge job exists; retention period is a compliance decision)                 |
| Patient timeline / merge records | Append-only; never edited or deleted                                                                                                    |

Backups: managed-service snapshots + point-in-time recovery; **a restore is rehearsed before go-live** (Phase 16/17).
S3: versioning + lifecycle on the bucket. Nothing in this repo takes or verifies backups yet — that is infrastructure.

## 8. Writing a new collection — checklist

1. Which module owns it, and what is the system-of-record statement (Project Context §7)?
2. `organizationId` (+ facility/department) present? Soft delete? `createdBy/updatedBy`?
3. Embedded vs referenced for each relationship — written down in the schema comment.
4. Indexes: list the queries, then the indexes. Unique constraints where the business demands them.
5. Which permission codes guard it (catalog first), and which audit events does it emit?
6. Seed/migration impact and rollback compatibility.
7. Tests: schema validation, unique constraints, scope isolation through the API.
