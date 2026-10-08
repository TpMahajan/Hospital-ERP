# Security

Security is a first-class requirement (Project Context §15). This document is the single description of the
Phase 0 security design, what is **verified** (with the test that proves it) and what is **not yet done**.
The status key: ✅ implemented and tested · ◐ implemented, needs infrastructure/ops to be effective ·
☐ not implemented (tracked in `PRODUCT_BACKLOG.md`).

## 1. Threat model (summary)

| Asset                             | Threats considered                                                                  | Primary controls                                                                                                                                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patient/clinical & financial data | Cross-tenant reads, privilege escalation, IDOR, data export abuse                   | Deny-by-default RBAC with organization/facility/department scope enforced in the API; scope AND-ed into every list query; 404 instead of 403 for cross-tenant records; audit of access and exports |
| Credentials & sessions            | Brute force, credential stuffing, token theft/replay, session fixation, CSRF        | scrypt hashing, lockout + per-IP rate limits, short-lived access tokens, rotating refresh tokens with theft detection, HttpOnly/SameSite=Strict cookie + Origin check                              |
| Files (reports, images, IDs)      | Malicious uploads, path traversal, cross-tenant object access, public buckets       | Allow-listed types + magic-byte checks, server-generated keys, org-prefix ownership check, short-lived signed URLs, SSE                                                                            |
| API surface                       | Injection (NoSQL/operator), mass assignment, oversized/malformed input, enumeration | zod validation on every input, `$`-key rejection, mongoose `sanitizeFilter`, strict schemas, uniform login errors                                                                                  |
| Secrets                           | Commit/leak, baked into images, logged                                              | Env-only config, `.gitignore`, secret scans (local + CI), log redaction, no secrets in bundles                                                                                                     |
| Availability                      | Abuse, dependency outage                                                            | Rate limiting (memory/Redis with fallback), optional Redis never on the critical path, liveness vs readiness split, graceful shutdown                                                              |
| Supply chain                      | Vulnerable dependencies/images                                                      | `npm audit` and Trivy gate in CI, non-root minimal images, lockfile + `npm ci`, Dependabot                                                                                                         |

Out of scope for Phase 0 (tracked): MFA, password reset by email/OTP, breached-password screening, WAF, DDoS
protection (edge/ALB concern), SIEM integration, formal pen-test (Phase 16).

## 2. Authentication

**Model.** Email + password → short-lived **access token** (JWT) + rotating **refresh token** bound to a **session**
(one per login/device). Implementation: `Backend/src/modules/auth`.

### Token lifecycle

```
login ─────────────► session S created (device, IP, UA, expiries) ─► access token A1 (15 min) + refresh token R1
  │
  │  every API request:  verify A (signature, iss, aud, alg=HS256, exp)
  │                      → load session S (not revoked, not past absolute expiry)
  │                      → load user (active)  → load roles → AccessContext      ← all from the DB, every time
  │
  │  A expires ────────► 401 TOKEN_EXPIRED ──► client calls /auth/refresh with R1
  │                         validate R1 against S.refreshTokenHash (constant-time)
  │                         rotate: R2 issued, hash(R1) kept as "previous", S.expiresAt slides (idle TTL, capped by absolute TTL)
  │                         → new access token A2 + R2
  │
  │  R1 replayed AFTER rotation (outside the 10 s grace) ──► treated as theft:
  │                         S revoked, sockets dropped, AUTH_TOKEN_REUSE_DETECTED audited → everyone on S must log in again
  │  R1 retried WITHIN the grace window ──► accepted (lost response on a flaky network); rotates again
  │
  └─ logout / revoke / password change / deactivate ──► S.revokedAt set; A stops working on the very next request
```

| Property                           | Value                                                                                                                                                                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access token                       | JWT `HS256`; claims `iss`, `aud`, `sub` (user), `sid` (session), `iat`, `exp` only — **no roles or permissions inside**. Lifetime `ACCESS_TOKEN_TTL_SECONDS` (default 900).                                                                                                      |
| Why session is checked per request | Revocation, deactivation and role changes must apply **immediately**, not at token expiry. Cost: three indexed reads per request (ADR-0003); caching is deliberately not applied to authorization data.                                                                          |
| Refresh token                      | Opaque `<sessionId>.<256-bit random>`. Only `SHA-256(secret)` is stored (a database leak does not yield usable tokens).                                                                                                                                                          |
| Rotation                           | Every use. Concurrent refreshes are serialised by a compare-and-swap on the stored hash.                                                                                                                                                                                         |
| Lifetimes                          | Idle TTL 7 d (slides on use) · absolute TTL 30 d (hard cap) · both configurable. Session documents are physically purged 30 days after the absolute expiry (TTL index) so they remain available for investigations.                                                              |
| Web transport                      | `hms_rt` cookie: `HttpOnly`, `Secure` (non-dev), `SameSite=Strict`, `Path=/api/v1/auth`. JavaScript can never read it; the **access token lives only in JS memory** (never `localStorage`). Cookie-authenticated endpoints additionally require an allow-listed `Origin` header. |
| Mobile transport                   | Refresh token in the JSON body, stored in **Keychain / Android Keystore-backed storage** (`flutter_secure_storage`); access token in memory only. Storage failures degrade to "session lasts this run" and never wedge the app.                                                  |
| Restricted sessions                | An account flagged `mustChangePassword` (e.g. the bootstrap super admin) gets a session that can only call `/auth/me` and `/auth/change-password`; every other endpoint returns `PASSWORD_CHANGE_REQUIRED`.                                                                      |
| Key rotation                       | Rotating `JWT_ACCESS_SECRET` invalidates all access tokens (clients refresh transparently; refresh tokens are unaffected). Dual-key rotation without a refresh storm is backlog item BL-D-08.                                                                                    |

### Passwords

- **scrypt** (Node built-in, no native addon), `N=2^17, r=8, p=1` (OWASP minimum), 16-byte random salt per hash,
  parameters stored inside the hash so cost can be raised and old hashes still verify (upgrade-on-login is
  implemented via `needsRehash`). NFKC-normalised input.
- Policy (`password-policy.js`): length ≥ 12 (configurable), ≤ 128, not whitespace-only, must differ from the
  current password, must not contain the email's local part. A breached-password check is ☐ BL-D-02.
- Responses never reveal whether an email exists: unknown user and wrong password are byte-identical, and the unknown
  path burns equivalent CPU (`verifyDummy`). Account status (`inactive`) is only revealed **after** a correct password.
- **Lockout:** 5 consecutive failures → locked 15 min (`ACCOUNT_LOCKED`), audited. Guessing the _current_ password
  through `change-password` counts toward the same lockout. Trade-off: a locked account is distinguishable, so an
  attacker can confirm an account exists _by locking it_; mitigated by the per-IP login rate limit (10/min).
- Changing a password revokes every other session and disconnects their sockets.

## 3. Authorization (RBAC)

`User → role assignments → (role permissions, scope) → AccessContext` (`Backend/src/modules/rbac/access.js`,
documented as pure functions; 15 unit tests plus the HTTP-level `authz` suite).

- **Permissions** are `domain.action` / `domain.resource.action` codes from one catalog
  (`packages/shared/src/permissions.js`, 142 codes). Roles hold lists of codes; **system roles are code-owned** and
  re-synced on every deploy; hospitals build **custom roles** by composition (validated against the catalog).
- **Scope.** Each assignment is `{ organizationId | null, facilityIds[], departmentIds[] }`; `null` = platform-wide,
  empty lists mean "everything below", never "nothing". Multiple assignments = multiple roles with different scopes.
- **Deny by default.** No permission without an _active_ role that grants it. A target that cannot be placed in an
  organization is never covered by a scoped grant. Facility/department-restricted grants never cover org-level
  records.
- **Three query shapes** (use the right one — see the JSDoc in `access.js`):
  `hasPermission(code)` route-level gate (held anywhere) · `can(code, target)` record-level (throws if you forget the
  target) · `scopeFilter(access, code)` for lists (always AND-ed with user filters).
- **Backend is authoritative.** The web and mobile apps filter navigation/buttons from `/auth/me` for UX only; hiding a
  button is never relied on. Every Phase 0 endpoint has tests for: no token (401), wrong permission (403 +
  `ACCESS_DENIED` audit), other-organization isolation, facility isolation, and "user filters cannot widen scope".
- **Administration authority (Phase 1, ADR-0017).** Administrators are subject to extra rules beyond "do you hold the
  permission": a user/session is **visible** only if part of their footprint is in the caller's scope (otherwise 404 —
  other tenants are never confirmed to exist); a user is **manageable** only if the caller covers their _whole_
  footprint; nobody changes **their own** status/lock/roles/scope; a role may only be assigned, created or edited if the
  caller holds every administrative or export permission it contains _at the target scope_ (**anti-escalation**);
  system roles are **never writable** through the API; the **last platform administrator** cannot be removed, locked or
  deactivated; creating/deactivating organizations is platform-only. Scope ids (organization, facility, department)
  in request bodies are validated against the database and never trusted; a facility/department is always resolved from
  an authorized parent. Every refusal writes `ACCESS_DENIED` with a machine-readable `reason`.
- **Credentials handed to administrators.** Creating a user or resetting a password returns a strong one-time temporary
  password exactly once; it is never stored in clear, logged or audited, and the account must change it at first sign-in
  (the session is restricted to the change-password endpoint until then). An administrative lock survives the automatic
  lockout timer. Deactivating a user/organization or locking/resetting revokes the affected sessions immediately.
- **Patient records (Phase 2, ADR-0020).** Patients are organization-owned; a facility/department is an _association_,
  not ownership. `visibilityFilter` is applied **in the query** (not after loading), so a record outside the caller's scope
  is indistinguishable from one that does not exist (404). Read/update need coverage of **any** associated facility;
  `patient.archive` and `patient.merge` need coverage of the patient's **whole** footprint and are
  **delegation-restricted** (`HIGH_RISK_PERMISSIONS`). A visible patient the caller may not act on is 403 +
  `ACCESS_DENIED`. The body of every write is a strict schema (no `organizationId`, `status`, `mrn`, merge or derived
  fields are accepted). Duplicate checks never reveal an out-of-scope identity (count and level only). Patients reach
  their own record **only** through `/me/patient*` — no patient id in the URL, and the `users.patientId` ⇄
  `patients.userId` link must agree on both sides; a patient token gets 403 on every staff endpoint. Guardians have no
  access. Sensitive identifiers (flagged `sensitive` in `patient.identifier_types`) are masked in every response; mobile
  numbers are masked in lists; audit rows hold field _names_, never values, and request bodies never reach logs.
- **Real-time** subscriptions follow the same rule: a socket joins a broadcast room only for scopes where the user
  holds that channel's permission (`gateway.js`), clients cannot join rooms, sockets die with their token/session.
- Full matrix: **`docs/RBAC_MATRIX.md`** (generated from the same code that seeds roles; CI fails if stale).

- **Clinical records (Phase 3, ADR-0025 – ADR-0030).** Clinical content has its own permissions, separate from `patient.*`
  (`clinical.*`, `vitals.*`, `diagnosis.*`, `prescription.*`, `clinical.order.*`, `encounter.*`); reception holds
  `encounter.read` (who/when/status/token) but not `clinical.read`, and the encounter DTO omits clinical sections the caller may not read.
  The patient of a clinical write is **derived from the encounter on the server**, never accepted from the client. Records invisible to
  the caller are 404; visible-but-forbidden actions are 403 + `ACCESS_DENIED` (D20/D32). Scheduling and queue reads are narrowed by
  `scopeFilter` (a department-scoped user sees only their department). Patient self-access is `/me/appointments*` only — the patient is
  resolved from the login. Real-time channels (`queue`, `appointments`, `encounters`) are permission-gated and carry **ids/status/token
  label only**; clients refetch through REST. Consultation saves are revision-checked (409 `stale_revision`), vitals are immutable
  (void with a reason), issued prescriptions are immutable, completed encounters are frozen.

## 4. Input handling & injection

- Every input is validated by a **zod** schema before a handler runs (`validate()`), handlers read `req.valid.*` only.
- `rejectOperatorKeys` rejects `$…` and dotted keys anywhere in bodies/queries (400). Mongoose runs with
  `sanitizeFilter: true`; server-built operators use the `trusted()` helpers in `core/db/query.js`, which accept
  **values only**.
- Mongoose schemas are `strict: 'throw'` (a mistyped/unknown field fails loudly instead of being dropped).
- List queries: sort fields and filters are allow-listed; text search is regex-escaped; `limit` bounded.
- Body size limit 100 kB (`413`), JSON-only (`415`).

## 5. Transport, headers, CORS

- Helmet with `default-src 'none'` CSP (JSON API), `frame-ancestors 'none'`, `no-referrer`, `nosniff`,
  `X-Powered-By` removed, HSTS in staging/production (also set by the load balancer). The SPA's CSP is set by nginx
  (`script-src 'self'`, no inline scripts; `connect-src 'self' ws: wss:`).
- **CORS**: exact-origin allow-list, credentials on, no wildcard (the config gate refuses `*` and non-https in
  staging/production). Requests without `Origin` (mobile, curl) are not CORS requests.
- TLS terminates at the load balancer; the API trusts `TRUST_PROXY` hops only.
- **CSRF**: `SameSite=Strict` refresh cookie + required allow-listed `Origin` + custom `X-Client-Type` header.
- Responses are `Cache-Control: no-store`.

## 6. Rate limiting & abuse

Fixed-window limiter with a store abstraction: memory (per instance) or Redis (shared). If Redis fails at runtime the
limiter **falls back to memory** — limits degrade to per-instance, they never fail open to "unlimited" and never turn
into an outage. Global `/api` limit (300/min/IP) and a stricter login/change-password limit (10/min/IP);
`429` + `Retry-After`. Health probes are exempt. Per-account lockout complements per-IP limits.

## 7. Files (S3)

Business code uses `StorageService` only (`core/storage`):

- **Validation** before any byte is stored: allow-listed MIME type, extension must match the type, **magic-byte
  sniffing** (PDF, PNG, JPEG, WebP, DICOM, OOXML, text/CSV), size cap, blocked executable/script/markup extensions
  anywhere in the name (`invoice.php.pdf` is refused), filename sanitised.
- **Keys are server-generated**: `hospitals/{organizationId}/…/{uuid}-{safe-name}`; the client never chooses a path,
  never overwrites an object. `assertKeyBelongsToOrganization` rejects other tenants' keys, traversal (`..`),
  absolute paths, empty segments and odd characters on **every** download/delete/URL request.
- **Signed URLs** are short-lived (300 s default). Signed **uploads** sign `Content-Type`, `Content-Length` and the
  SSE header, so S3 itself rejects a different type or size — verified against a SigV4-validating S3 server
  (`s3-live.test.js`). Downloads are forced `attachment` (user content is never rendered inline).
- **Encryption**: SSE (`AES256` or KMS) requested on every write; the bucket must also enforce it (§9).
- **Authorization is the caller's job**: a domain service must verify the user may access the _owning record_ and must
  read the key from that record, never from the request. File access/upload are audited (`FILE_ACCESSED`, `FILE_UPLOADED`).
- **Patient documents (Phase 2, ADR-0022).** The file is the raw request body of `POST /patients/:id/documents`
  (no multipart parser, so no parser attack surface); it goes through the validation above, the object key is read from
  the metadata row (never from the request), downloads are **signed, 300 s, forced `attachment`**, and every access
  writes `PATIENT_DOCUMENT_ACCESSED`. Unsigned access to the bucket is refused (E2E: 403). Removing a document is a
  soft delete — the object is retained. _Phase 2 found and fixed a Phase 0 defect here:_ the storage audit used the whole
  object key (up to 144 chars) as `target.id` (limit 64), so `FILE_UPLOADED/ACCESSED` rows were silently lost and the
  filename could reach error logs; they now carry a UUID segment (`fileAuditId`), with regression tests.
- ◐ **Malware scanning**: a `scanner` hook runs before upload (`NoopScanner` today). Choosing ClamAV vs S3 malware
  protection is BL-D-06. ☐ **Post-upload verification** of direct-to-S3 uploads (magic bytes) is BL-D-05.

## 8. Logging, redaction, audit

- **Logs** are structured JSON (pino) with `requestId`, one line per request (method, path **without** query string,
  status, duration, user id). Request bodies, `Authorization`, cookies, tokens and passwords are never logged;
  the redact list is a safety net on top. Proven by `logging.test.js` (a password, a wrong password, access and
  refresh tokens and a query-string secret never appear).
- **Audit trail** (`audit_logs`): append-only, indexed for the documented query patterns, with
  who/what/when/where (request id, IP, user agent, client type)/before-after/reason. `metadata` and `changes` pass
  through deep **redaction** (password, token, secret, authorization, cookie, api key, credential, OTP, SSN/Aadhaar,
  private key, signature, …) and size limits.
- Append-only is enforced in the application (update/delete operations throw — tested). ◐ **Production must also
  restrict the API's MongoDB user to `insert`/`find` on `audit_logs`**; application checks alone are not tamper-proofing.
- Failure policy: an audit write failure is logged and counted but does **not** fail the user's request by default;
  flows that must not proceed without an audit trail pass `{ strict: true }` (and `{ session }` to write inside the
  business transaction — tested to roll back together).

### Audit events

| Category       | Events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| security       | `AUTH_LOGIN`, `AUTH_LOGIN_FAILED`, `AUTH_LOGOUT`, `AUTH_TOKEN_REUSE_DETECTED`, `AUTH_PASSWORD_CHANGED`, `AUTH_ACCOUNT_LOCKED`, `SESSION_REVOKED`, `ACCESS_DENIED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| administration | `USER_CREATED`, `USER_UPDATED`, `USER_ACTIVATED`, `USER_DEACTIVATED`, `USER_LOCKED`, `USER_UNLOCKED`, `USER_PASSWORD_RESET`, `USER_ROLE_ASSIGNED`, `USER_ROLE_REMOVED`, `USER_SCOPE_CHANGED`, `ROLE_CREATED`, `ROLE_CHANGED`, `ROLE_STATUS_CHANGED`, `ROLE_DELETED`, `PERMISSION_CHANGED`, `ORGANIZATION_CREATED`, `ORGANIZATION_UPDATED`, `ORGANIZATION_STATUS_CHANGED`, `FACILITY_CREATED`, `FACILITY_UPDATED`, `FACILITY_STATUS_CHANGED`, `DEPARTMENT_CREATED`, `DEPARTMENT_UPDATED`, `DEPARTMENT_STATUS_CHANGED`, `SETTINGS_CHANGED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| data           | `RECORD_CREATED`, `RECORD_UPDATED`, `RECORD_DELETED`, `FILE_ACCESSED`, `FILE_UPLOADED`, `EXPORT_CREATED`, `PATIENT_CREATED`, `PATIENT_UPDATED`, `PATIENT_VIEWED`, `PATIENT_STATUS_CHANGED`, `PATIENT_ARCHIVED`, `PATIENT_CONTACT_CREATED`, `PATIENT_CONTACT_UPDATED`, `PATIENT_FACILITY_ASSOCIATED`, `PATIENT_PORTAL_LINKED`, `PATIENT_DOCUMENT_UPLOADED`, `PATIENT_DOCUMENT_ACCESSED`, `PATIENT_DOCUMENT_DELETED`, `PATIENT_MERGE_STARTED`, `PATIENT_MERGED`, `SCHEDULE_CREATED`, `SCHEDULE_UPDATED`, `SCHEDULE_STATUS_CHANGED`, `SCHEDULE_BLOCK_CREATED`, `SCHEDULE_BLOCK_REMOVED`, `APPOINTMENT_CREATED`, `APPOINTMENT_UPDATED`, `APPOINTMENT_CONFIRMED`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_NO_SHOW`, `APPOINTMENT_VIEWED`, `OPD_WALK_IN_REGISTERED`, `OPD_CHECKED_IN`, `QUEUE_ENTRY_CREATED`, `QUEUE_CALLED`, `QUEUE_SKIPPED`, `QUEUE_REQUEUED`, `QUEUE_PRIORITY_CHANGED`, `QUEUE_REASSIGNED`, `QUEUE_CANCELLED`, `ENCOUNTER_CREATED`, `ENCOUNTER_VIEWED`, `ENCOUNTER_STARTED`, `ENCOUNTER_UPDATED`, `ENCOUNTER_COMPLETED`, `ENCOUNTER_CANCELLED`, `CONSULTATION_SAVED`, `CLINICAL_NOTE_CREATED`, `CLINICAL_NOTE_FINALIZED`, `CLINICAL_NOTE_AMENDED`, `VITALS_RECORDED`, `VITALS_VOIDED`, `DIAGNOSIS_RECORDED`, `DIAGNOSIS_UPDATED`, `DIAGNOSIS_VOIDED`, `PRESCRIPTION_CREATED`, `PRESCRIPTION_UPDATED`, `PRESCRIPTION_ISSUED`, `PRESCRIPTION_CANCELLED`, `CLINICAL_ORDER_REQUESTED`, `CLINICAL_ORDER_CANCELLED`, `DIAGNOSTIC_CATALOG_CREATED`, `DIAGNOSTIC_CATALOG_UPDATED`, `DIAGNOSTIC_CATALOG_STATUS_CHANGED`, `DIAGNOSTIC_LOOKUP_CHANGED`, `DIAGNOSTIC_ORDER_PLACED`, `DIAGNOSTIC_ORDER_UPDATED`, `DIAGNOSTIC_ORDER_VIEWED`, `DIAGNOSTIC_ORDER_ACCEPTED`, `DIAGNOSTIC_ORDER_REJECTED`, `DIAGNOSTIC_ORDER_CANCELLED`, `SPECIMEN_COLLECTED`, `SPECIMEN_RECEIVED`, `SPECIMEN_PROCESSING_STARTED`, `SPECIMEN_REJECTED`, `LAB_RESULT_SAVED`, `LAB_RESULT_SUBMITTED`, `LAB_RESULT_RETURNED`, `LAB_RESULT_VERIFIED`, `LAB_RESULT_AMENDED`, `DIAGNOSTIC_REPORT_VIEWED`, `RADIOLOGY_STUDY_SCHEDULED`, `RADIOLOGY_STUDY_RESCHEDULED`, `RADIOLOGY_STUDY_STARTED`, `RADIOLOGY_STUDY_COMPLETED`, `RADIOLOGY_STUDY_CANCELLED`, `RADIOLOGY_REPORT_SAVED`, `RADIOLOGY_REPORT_SUBMITTED`, `RADIOLOGY_REPORT_RETURNED`, `RADIOLOGY_REPORT_VERIFIED`, `RADIOLOGY_REPORT_AMENDED`, `DIAGNOSTIC_RESULT_REVIEWED`, `DIAGNOSTIC_ATTACHMENT_UPLOADED`, `DIAGNOSTIC_ATTACHMENT_ACCESSED`, `DIAGNOSTIC_ATTACHMENT_DELETED` |

Phase 0 emitted the security and file events. **Phase 1 emits every administration event above** (identity,
organization, master data, roles, role assignments, settings) with before/after diffs (`changes`) and, where the actor
supplied one, a `reason`. Temporary passwords are returned to the administrator once and never appear in audit rows,
logs or any later response. **Phase 2 emits the `PATIENT_*` data events** (§3 _Patient records_). **Phase 3 emits the scheduling, appointment, OPD, queue, encounter and clinical-record events** (§3 _Clinical records_) — their metadata names ids and **field names, never clinical text**; other data events (`RECORD_*`, `EXPORT_CREATED`) remain reserved for later modules. Failed logins record the attempted email only if it looks like an email (so a password typed into
the wrong box is not stored).

## 9. Infrastructure hardening (checklist for provisioning — ◐ until done per environment)

**MongoDB**: TLS; authentication on; dedicated DB user for the API with `readWrite` on the app DB **minus** update/
remove on `audit_logs`; network-restricted (private subnet / security group); encryption at rest; automated backups
with point-in-time recovery and a **tested restore**; no public IP. **Redis**: private network, TLS, `requirepass`/ACL.
**S3 bucket**: _Block Public Access_ on; bucket policy denying non-TLS (`aws:SecureTransport`) and unencrypted puts
(`s3:x-amz-server-side-encryption`); default encryption; versioning + lifecycle; CORS restricted to the web origin(s)
(required for browser signed uploads); IAM policy for the API role limited to `s3:GetObject/PutObject/DeleteObject`
on `arn:aws:s3:::BUCKET/hospitals/*` and `s3:ListBucket` on the bucket. **Host**: IAM instance role (no static AWS
keys), Secrets Manager for the API env, security groups open only to the ALB, SSH key rotation, OS patching.

## 10. Containers & supply chain

- Images: multi-stage, non-root (`node` uid 1000 / `nginx` uid 101), minimal Alpine, **no secrets baked in**, npm
  removed from the API runtime, `HEALTHCHECK`, `read_only` root filesystem + `cap_drop: [ALL]` +
  `no-new-privileges` in the production compose file.
- Trivy scan: both images currently have **0 fixable HIGH/CRITICAL** findings (the web base image had 42 on the first
  pinned tag and was updated). CI fails the build on fixable HIGH/CRITICAL.
- `npm audit`: 0 vulnerabilities (production and dev). CI fails on high/critical.
- GitHub Actions are pinned to major tags; pinning to commit SHAs (Dependabot keeps them current) is recommended
  before the first production release (BL-D-13).

## 11. Security checklist (Phase 0 sign-off)

| #   | Control                                                        | Status | Evidence                                                                                                       |
| --- | -------------------------------------------------------------- | :----: | -------------------------------------------------------------------------------------------------------------- |
| 1   | No secrets in the repository                                   |   ✅   | `.gitignore`; `npm run check:secrets` (clean); `.env.example` has no values (`docs.test.js`); gitleaks in CI   |
| 2   | Authentication: hashing, tokens, rotation, revocation, lockout |   ✅   | `auth.test.js` (33 tests) incl. reuse detection, grace window, lockout, expiry, tampered/foreign-signed tokens |
| 3   | Authorization is server-side and scoped                        |   ✅   | `authz.test.js` (18), `access.test.js` (15)                                                                    |
| 4   | CORS allow-list, no wildcard with credentials                  |   ✅   | `boot-and-http.test.js`; config gate (`core.test.js`)                                                          |
| 5   | Security headers                                               |   ✅   | `boot-and-http.test.js`; nginx config checked on the running container                                         |
| 6   | File-upload controls                                           |   ✅   | `storage.test.js` (24), `s3-live.test.js` (4, against a SigV4-validating server)                               |
| 7   | Logs free of secrets                                           |   ✅   | `logging.test.js`, redaction unit tests                                                                        |
| 8   | Token storage                                                  |   ✅   | Web: memory + HttpOnly cookie (tested not in `localStorage`/`sessionStorage`); mobile: secure storage          |
| 9   | Environment variable handling                                  |   ✅   | Zod-validated config, production gate (`core.test.js`), `docs/ENVIRONMENT.md`                                  |
| 10  | Dependency vulnerabilities                                     |   ✅   | `npm audit` 0; Trivy 0 fixable HIGH/CRITICAL; CI gates                                                         |
| 11  | Docker runs as non-root, no baked secrets                      |   ✅   | `id` verified on running containers; CI asserts non-root                                                       |
| 12  | Database exposure                                              |   ◐    | Compose binds Mongo to loopback; production network/auth/TLS is infrastructure (§9)                            |
| 13  | S3 access                                                      |   ◐    | Application-side controls ✅; bucket policy/IAM/CORS are infrastructure (§9)                                   |
| 14  | Audit logging                                                  |  ✅/◐  | Events emitted and tested; append-only in app ✅; DB-level `audit_logs` privilege restriction ◐                |
| 15  | Rate limiting                                                  |   ✅   | `rate-limit.test.js`, `redis-degraded.test.js`, `redis-live.test.js`                                           |
| 16  | MFA, password reset, breached-password check                   |   ☐    | BL-D-01, BL-D-02                                                                                               |
| 17  | Penetration test / formal threat model                         |   ☐    | Phase 16                                                                                                       |

### Phase 1 security review (identity, organization & master data)

| #   | Property                                                             | Status | Evidence                                                                                                                                                                                                                                    |
| --- | -------------------------------------------------------------------- | :----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Organization isolation (read, write, list, filter, search, settings) |   ✅   | `phase1-organization`, `phase1-users`, `phase1-roles-settings` suites; cross-tenant ids return 404, never 200; filters cannot widen scope                                                                                                   |
| P2  | Facility isolation                                                   |   ✅   | facility administrator sees/edits only their facility; sibling facility, its departments, users, sessions and settings are invisible                                                                                                        |
| P3  | Department isolation                                                 |   ✅   | department-scoped custom role lists/reads only its department; sibling department (same facility) is 404                                                                                                                                    |
| P4  | Privilege escalation (roles, permissions, scope, self-assignment)    |   ✅   | delegation tests: facility admin cannot grant Hospital/Super Admin or org-wide scope; org admin cannot create roles beyond their powers; editing/cloning/deleting a more powerful role refused; nobody changes their own roles/scope/status |
| P5  | Reserved (system) roles                                              |   ✅   | edit/rename/deactivate/delete → 403 `reserved` for every actor incl. platform; shadow-name → 409                                                                                                                                            |
| P6  | Mass assignment                                                      |   ✅   | every body is a strict zod object; `status`, `code`, `organizationId`, `passwordHash`, `roleAssignments` on PATCH → 422                                                                                                                     |
| P7  | Query-injection                                                      |   ✅   | `sanitizeFilter` + trusted helpers; **unit test forbids hand-written operators**; operator-style query keys are inert; `q` escaped                                                                                                          |
| P8  | Sensitive-field exposure                                             |   ✅   | no hash/token/`scopeIndex`/`searchTokens` in any response; temporary password only in the single create/reset response, absent from audit/logs (asserted over the whole `audit_logs` collection)                                            |
| P9  | Session security                                                     |   ✅   | admin revoke/lock/deactivate/reset end sessions immediately; cross-tenant sessions invisible; refresh hashes never serialised                                                                                                               |
| P10 | Audit integrity and coverage                                         |   ✅   | every sensitive administrative action audited with actor, target, before/after diff, reason; refusals audited; unchanged re-submission writes nothing                                                                                       |
| P11 | API enumeration                                                      |   ✅   | "not visible" and "does not exist" are indistinguishable (404) for records; actions on visible-but-forbidden records are 403                                                                                                                |
| P12 | Unauthorized exports                                                 |   ✅   | no export endpoint exists in Phase 1; `*.export` permissions are delegation-restricted for when one does                                                                                                                                    |
| P13 | Survival rule                                                        |   ✅   | last active platform administrator cannot be deactivated/locked/demoted (tested with a non-super-admin platform actor)                                                                                                                      |
| P14 | Pagination bounds                                                    |   ✅   | every list: `limit ≤ 100`, allow-listed sort/filters, stable order; non-numeric/over-limit → 422                                                                                                                                            |

Known limitations (tracked): a **department**-scoped grant never covers the parent facility record (BL-D-28); administrator
session lists resolve visible users first and are bounded at 5 000 users (BL-D-29); temporary passwords are handed over
manually until invitation e-mail exists (BL-D-27). Cross-tenant record reads return **404** rather than 403 by design
(prevents confirming another tenant's data exists); actions on a record the caller can see but may not change return 403.

### Phase 2 security review (patient core & registration)

| #   | Property                                                    | Status | Evidence                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------- | :----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Cross-organization isolation (read, list, search, merge)    |   ✅   | `phase2-patients`, `phase2-merge`: another organization's patient is 404 on every route; identifiers/MRN/phone in filters cannot widen scope; merge across organizations refused                                              |
| S2  | Facility / department isolation                             |   ✅   | scoped registrar sees only own-facility patients; North patient is 404 for a Main-only user (also verified in the real browser); duplicate hits elsewhere are count + level only                                              |
| S3  | Authorization boundaries (create/update/archive/merge/docs) |   ✅   | reception: no documents (403), no merge (403), archive 403 + audit, deactivate allowed; records officer allowed; `authz` matrix covers every new permission                                                                   |
| S4  | Patient self-access                                         |   ✅   | `/me/patient*` returns only the linked patient; mismatched link → no data; patient token → 403 on `/patients`, 404 on admin routes; guardians cannot sign in to a patient's record                                            |
| S5  | Mass assignment                                             |   ✅   | strict zod bodies; `status`, `mrn`, `organizationId`, `userId`, `uniqueKeys`, merge fields in any body → 422                                                                                                                  |
| S6  | Query injection                                             |   ✅   | `sanitizeFilter` + `core/db/query.js` helpers; operator-style query strings are inert; unit test forbids hand-written operators                                                                                               |
| S7  | MRN integrity under concurrency                             |   ✅   | atomic counter; 20 parallel registrations produce 20 distinct MRNs; unique index is the backstop                                                                                                                              |
| S8  | Unique-identifier integrity                                 |   ✅   | partial unique index; two concurrent registrations with the same national id → exactly one wins, the other 409 `identifier_in_use`                                                                                            |
| S9  | Merge safety                                                |   ✅   | non-destructive (duplicate kept as `merged`); one transaction (rollback test); concurrent merge → one wins; typed MRN + reason required; only active/inactive records merge; audit `PATIENT_MERGE_STARTED` / `PATIENT_MERGED` |
| S10 | Document security                                           |   ✅   | type/magic-byte/size validation, tenant-prefixed server keys, signed 300 s attachment URLs, no public URL (unsigned → 403), audited access, soft delete retains object                                                        |
| S11 | Sensitive-data exposure                                     |   ✅   | sensitive identifiers and list mobiles masked; no `uniqueKeys`/`searchTokens`/`keys` in responses; PII-free logs and audit rows asserted over the whole `audit_logs` collection and captured log output (`phase2-hardening`)  |
| S12 | Audit coverage                                              |   ✅   | 14 `PATIENT_*` events: create, view, update, status/archive, contacts, facility, portal link, documents, merge start/finish; refusals via `ACCESS_DENIED`; no-op updates write nothing                                        |
| S13 | Abuse resistance                                            |   ✅   | separate read / write / upload rate limiters on `/patients`; search is index-backed (`explain` shows no COLLSCAN on 1 500 patients); page size ≤ 100                                                                          |
| S14 | Timeline integrity                                          |   ✅   | append-only (mutation hooks throw); per-event-type permission filters what each viewer sees                                                                                                                                   |

Known limitations (tracked): sensitive identifiers are masked but **not field-level encrypted** at rest (BL-D-33);
duplicate scoring is untuned against real data (BL-D-34); there is no un-merge (BL-D-35); malware scanning of
documents is still the no-op hook (BL-D-06); "By" in the patient audit tab shows a short user reference rather than a
name; guardians have no access (D36).

### Phase 3 security review (appointments, OPD, queue, encounters, clinical foundation)

Evidence is the automated suites `phase3-appointments` (26), `phase3-opd` (20), `phase3-clinical` (19), `phase3-security` (14), unit
`phase3-rules` (23), the web suites and the real-browser run recorded in `docs/PHASE3_REPORT.md`.

| #   | Property                                             | Status | Evidence                                                                                                                                                                                                               |
| --- | ---------------------------------------------------- | :----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Cross-organization / facility / department isolation |   ✅   | another tenant's, facility's or department's appointment, visit, queue entry, schedule and prescription ids return 404 identical to a missing id (`phase3-security` enumeration test); list filters cannot widen scope |
| C2  | Authorization boundaries                             |   ✅   | reception cannot read or write clinical content (403 + `ACCESS_DENIED`); nurse writes vitals but not diagnoses; only the assigned provider edits a consultation; `authz` matrix covers every Phase 3 permission        |
| C3  | Patient self-access                                  |   ✅   | `/me/appointments*` returns only the linked patient's records in a narrow shape (no clinical fields); unlinked and staff logins get nothing; patient tokens are refused on staff routes                                |
| C4  | Double-booking and slot races                        |   ✅   | 20 concurrent bookings of one slot → exactly one wins, the rest 409 `slot_taken`; reschedule races; partial unique index as backstop                                                                                   |
| C5  | Queue integrity under concurrency                    |   ✅   | double check-in → one token; two doctors calling next receive different patients; start-vs-cancel race ends consistent; per-day token uniqueness                                                                       |
| C6  | Clinical write integrity                             |   ✅   | stale consultation save → 409 `stale_revision` (nothing overwritten); duplicate draft prescription → 409 `draft_exists`; second primary diagnosis → 409 `primary_exists`; completed encounters refuse clinical edits   |
| C7  | Mass assignment                                      |   ✅   | strict zod bodies; `status`, `organizationId`, `patientId` on clinical routes, `number`, `tokenNumber`, `holdsSlot` and similar server-owned fields → 422                                                              |
| C8  | Query injection                                      |   ✅   | `sanitizeFilter` + trusted helpers (`inList`, `gt`, `lte`…); operator-style query keys inert (found and fixed one hand-written `$lte/$gt`, see history)                                                                |
| C9  | Audit completeness and hygiene                       |   ✅   | every required Phase 3 event recorded with actor, organization and facility; metadata and changes name fields/ids only — asserted over the whole `audit_logs` collection that no clinical text appears                 |
| C10 | Real-time exposure                                   |   ✅   | queue/appointment/encounter signals reach only authorized clients of that scope; payloads contain no patient data; sockets refused without a token; API runs with real-time disabled                                   |
| C11 | Sensitive-data exposure                              |   ✅   | patient identity in queue/appointment lists is the narrow identity shape (masked mobile); prescriptions and vitals visible only with their read permission; timeline hides clinical event types from reception         |
| C12 | Notifications                                        |   ✅   | own inbox only; bodies carry no clinical content; a failing channel never fails the booking                                                                                                                            |
| C13 | Merge consistency                                    |   ✅   | appointments, visits, vitals and queue entries follow the surviving patient (`phase3-security`); merged patients cannot be booked                                                                                      |
| C14 | Abuse resistance                                     |   ✅   | separate read/write rate limiters on the new route groups; every list `limit ≤ 100`; availability bounded by the booking window                                                                                        |
| C15 | Clinical safety boundary                             |   ✅   | no interpretation, scoring, alerts, interaction or dose checking exists; vitals are validated for plausibility only                                                                                                    |

Known limitations (tracked): a department-scoped clinician reaches a patient's demographics through the facility/department association
that booking/registration creates (D48); the patient cannot self-book or cancel (D42, BL-D-40); no e-mail/SMS/push delivery (BL-D-41);
medication and diagnosis names are free text with no formulary, coding service or interaction checking (D45, BL-D-43); clinical text is
not field-level encrypted at rest (BL-D-33); the queue is a single-instance Socket.IO deployment until the Redis adapter exists
(BL-D-10); no penetration test has been done (Phase 16).

### Phase 4 security review (diagnostics: laboratory and radiology)

Reviewed against ADR-0032 … ADR-0036. Every line below is asserted by an automated test unless marked otherwise.

| #   | Control                                                                                                                                                                                                                                                                                                        | Evidence                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| D1  | **Two authorization sides.** Ordering (`diagnostic.*`, at the ordering department) and performing (`lab.*`, `radiology.*`, at the performing department); a record is visible through either side, otherwise 404; visible-but-forbidden is 403 + `ACCESS_DENIED`. Performing roles hold no ordering-side read. | `phase4-orders`, `phase4-security` (8 outsider types × 41 endpoints) |
| D2  | **IDOR / enumeration.** Ids are validated; another tenant's record answers byte-for-byte like a missing one; the patient endpoints take no patient id and look an order up only among the patient's own.                                                                                                       | `phase4-security`, `phase4-review-patient`                           |
| D3  | **Scope isolation** across organization, facility, ordering department, performing department and patient (department-scoped technicians of another department get 404; reception sees no diagnostics events).                                                                                                 | `phase4-orders`, `phase4-lab-specimens`, `phase4-radiology`, E2E     |
| D4  | **Result integrity.** Entry / verify / amend are separate permissions; four-eyes by default (`diagnostics.separate_verifier`); verified content only changes by an amendment that appends an immutable version; guarded atomic transitions; stale revisions refused.                                           | `phase4-lab-results`, `phase4-radiology`, `phase4-concurrency`       |
| D5  | **No clinical text in audit, timeline, logs or signals.** Values, interpretations, notes, findings, indications and names never appear; the amendment reason does, by design.                                                                                                                                  | asserted over the whole audit and timeline collections               |
| D6  | **Attachments.** Private objects, server-generated tenant-prefixed keys with a generic file name, signed URLs, type/magic-byte checks, audited access, `patientVisible` only by a verifier, ordering clinicians only after completion.                                                                         | `phase4-review-patient`                                              |
| D7  | **Real-time.** Permission-gated rooms at the performing/ordering department; payloads are ids and a status; no Redis dependency.                                                                                                                                                                               | `phase4-review-patient` (nine sockets), E2E                          |
| D8  | **Injection.** Operators in bodies/queries are refused or inert; services use the trusted query helpers (the repository-wide guard test passes); a duplicate-key error is never swallowed inside a transaction.                                                                                                | `phase4-security`, `query-safety`                                    |
| D9  | **Patient view allow-list.** Built from named fields; scanned for workflow, accession, technician, rejection, audit and scope data.                                                                                                                                                                            | `phase4-review-patient`                                              |
| D10 | **Rate limiting.** Read/write limiters on every diagnostics router and a tighter one on uploads.                                                                                                                                                                                                               | route helpers                                                        |

Found and fixed during Phase 4 (none reached a release): the ordering-side `diagnostic.order.read` granted to laboratory/radiology templates let a
radiology technician read laboratory orders (permissions removed from the performing-side templates); a duplicate-key error caught inside a transaction
left it aborted and hung a repeated review for two minutes (handled outside); an `immutable` cross-link field was silently ignored on update (ids are
generated up front); the raw-driver merge re-point did not cast string ids.

## 12. Reporting & response

Report suspected vulnerabilities privately to the project security owner (not in public issues). On suspected token
theft: revoke the user's sessions (`logout-all` / admin revoke in Phase 1), rotate `JWT_ACCESS_SECRET` if the signing
key may be exposed, and review `AUTH_TOKEN_REUSE_DETECTED` / `ACCESS_DENIED` events. An incident runbook is part of
Phase 17.
