# API Conventions

The contract between the API and its clients (web, Flutter, future integrations). Implemented in
`Backend/src/core/http/*`; the machine-readable description of the current surface is
`GET /api/v1/openapi.json` (enabled with `API_DOCS_ENABLED=true`, never in production).
Error codes live in `packages/shared/src/error-codes.js` (the Flutter mirror is
`App/lib/core/network/api_error_codes.dart`).

## 1. URLs & versioning

- Base path **`/api/v1`**. A breaking change ships as `/api/v2` alongside `v1`; additive changes
  (new fields, new endpoints) stay in `v1`. Clients must ignore unknown response fields.
- Resources are **plural kebab-case nouns**: `/roles`, `/audit/logs`. IDs are path segments:
  `/roles/{id}`. Sub-resources nest at most one level: `/auth/sessions/{sessionId}`.
- Verbs are HTTP methods: `GET` read · `POST` create/command · `PATCH` partial update · `PUT` full replace ·
  `DELETE` remove/revoke. Commands that are not CRUD use a noun-phrase sub-path
  (`POST /auth/logout-all`, later `POST /invoices/{id}/cancel`), never a verb in the collection path.
- Infrastructure probes live **outside** the versioned API: `GET /health` (liveness), `GET /ready` (readiness).
- Real-time uses Socket.IO at `/socket.io` (see `docs/ARCHITECTURE.md` §Real-time).

## 2. Request headers

| Header                                                 | Direction                     | Rules                                                                                                                                                                                                       |
| ------------------------------------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization: Bearer <access token>`                 | request                       | Every endpoint except login/refresh/logout and the public info/health routes.                                                                                                                               |
| `X-Client-Type: web \| mobile`                         | request                       | **Required on `/auth/*`.** `web`: refresh token travels in an HttpOnly cookie. `mobile`: in the JSON body.                                                                                                  |
| `Content-Type: application/json`                       | request                       | Required when a body is sent (else `415`).                                                                                                                                                                  |
| `X-Request-Id`                                         | request (optional) / response | Correlation ID. A well-formed inbound value (`[A-Za-z0-9._-]{8,64}`) is kept so a trace can span clients and services; otherwise a UUID is generated. Always echoed, always logged, always in error bodies. |
| `RateLimit-Limit / -Remaining / -Reset`, `Retry-After` | response                      | On rate-limited routes; `Retry-After` on `429`.                                                                                                                                                             |
| `Cache-Control: no-store`                              | response                      | Always on `/api`: responses may contain personal data.                                                                                                                                                      |

## 3. Success envelope

```json
{
  "success": true,
  "data": { "...": "..." },
  "meta": { "pagination": { "page": 1, "limit": 25, "total": 142, "totalPages": 6 } },
  "requestId": "6f1d…"
}
```

- `data` is the resource, an array of resources, or `null`. `meta` appears only when relevant.
- `204 No Content` (logout, delete, password change) has **no body**.
- Resources expose **`id`** (string), never `_id` / `__v`.

## 4. Error envelope

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "details": [
      { "path": "email", "message": "Invalid email", "code": "invalid_format", "in": "body" }
    ]
  },
  "requestId": "6f1d…"
}
```

- Clients branch on **`error.code`**, never on `message` (messages are for humans and may change).
- `details` is always an array (empty when not applicable). For validation errors each item names the
  offending field (`path`, dot-notation) and where it came from (`in`: `body` | `query` | `params` | `headers`).
- Unexpected failures return `INTERNAL_ERROR` with a generic message — **no stack traces, SQL/Mongo errors or
  internals** ever reach the client; the full error is logged server-side under the same `requestId`.
- Authorization failures that would otherwise reveal existence of a record in another organization return
  `404 NOT_FOUND`, not `403`.

### Status codes & error codes

| HTTP | `error.code`               | When                                                                               |
| ---- | -------------------------- | ---------------------------------------------------------------------------------- |
| 400  | `BAD_REQUEST`              | Malformed JSON, forbidden `$`-prefixed keys.                                       |
| 422  | `VALIDATION_ERROR`         | Well-formed request, invalid content (schema, policy, unknown sort field, bad ID). |
| 401  | `UNAUTHENTICATED`          | Missing/invalid access token.                                                      |
| 401  | `TOKEN_EXPIRED`            | Access token expired → **refresh, then retry once**.                               |
| 401  | `INVALID_CREDENTIALS`      | Wrong email or password (identical for unknown users).                             |
| 401  | `INVALID_REFRESH_TOKEN`    | Refresh token unknown, expired, revoked or replayed → sign in again.               |
| 401  | `SESSION_REVOKED`          | Session ended (logout, password change, theft detection) → sign in again.          |
| 403  | `FORBIDDEN`                | Authenticated but lacks the permission/scope.                                      |
| 403  | `ACCOUNT_LOCKED`           | Too many failed logins; retry after the lock expires.                              |
| 403  | `ACCOUNT_INACTIVE`         | Account deactivated / not yet active.                                              |
| 403  | `PASSWORD_CHANGE_REQUIRED` | Must change password first (only `/auth/me`, `/auth/change-password` are usable).  |
| 403  | `ORIGIN_NOT_ALLOWED`       | Cookie-authenticated endpoint called from a non-allow-listed Origin.               |
| 404  | `NOT_FOUND`                | Unknown route or record (also used to avoid confirming cross-tenant records).      |
| 409  | `CONFLICT`                 | Unique constraint / state conflict.                                                |
| 413  | `PAYLOAD_TOO_LARGE`        | Body over the limit.                                                               |
| 415  | `UNSUPPORTED_MEDIA_TYPE`   | Non-JSON body, or a disallowed file type.                                          |
| 429  | `RATE_LIMITED`             | See `Retry-After`.                                                                 |
| 500  | `INTERNAL_ERROR`           | Unexpected server error (generic).                                                 |
| 503  | `SERVICE_UNAVAILABLE`      | Not ready / shutting down.                                                         |

`ERROR_CODES` in `packages/shared` is the authority; the OpenAPI document and a test keep them in sync.

## 5. Pagination, sorting, filtering, search

List endpoints use **offset pagination** (admin-scale data). Very large/append-only collections (audit,
clinical timelines) will add **cursor pagination** (`?cursor=`) when their module ships — a documented
exception, not an inconsistency.

| Parameter         | Rules                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`            | integer ≥ 1 (default 1)                                                                                                                                    |
| `limit`           | integer 1–100 (default 25); `>100` is `422`, never silently clamped                                                                                        |
| `sort`            | comma list, `-` prefix = descending: `sort=-createdAt,name`. **Allow-listed per endpoint**; an unknown field is `422`.                                     |
| `q`               | free-text search on the endpoint's documented searchable field(s); trimmed, ≤ 100 chars, **escaped** (never a raw regex).                                  |
| `<field>=<value>` | Exact-match filters, declared per endpoint (`status=active`, `domain=lab`). Unknown parameters are ignored — they can never widen the authorization scope. |
| `from`, `to`      | ISO-8601 instants (inclusive) for time-range filters.                                                                                                      |

Response `meta.pagination` = `{ page, limit, total, totalPages }`. List endpoints are always filtered by the
caller's **authorization scope** server-side _before_ user filters (the scope clause is AND-ed in).

## 6. Types, IDs and time

- **IDs**: MongoDB ObjectId as a 24-char hex string (`"66fe…"`). Validated at the edge (`422` if malformed).
  Never expose sequential business numbers as identifiers; invoice/patient numbers are separate fields (Phase 2/10).
- **Timestamps**: ISO-8601 in **UTC** (`"2026-10-03T08:15:00.000Z"`), always `createdAt` / `updatedAt`.
  Timezone presentation is a client concern (organization timezone is stored on `organizations.timezone`).
- **Money** (Phase 10): integer minor units + ISO-4217 currency code — never floats.
- **Booleans in query strings**: `true` / `false`.
- **Enums**: lowercase snake or lowercase words as documented per field; audit events are `SCREAMING_SNAKE_CASE`.

## 7. Authentication endpoints (Phase 0)

| Endpoint                                           | Auth                                                | Notes                                                                                                                                                                                                                                         |
| -------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                 | none · `X-Client-Type`                              | `{ email, password, device? }` → `{ accessToken, expiresIn, user, permissions, grants, mustChangePassword, sessionId, refreshToken? }`. Web also receives the `hms_rt` cookie; `refreshToken` is in the body for `mobile` only. Rate limited. |
| `POST /auth/refresh`                               | refresh token (cookie for web / body for mobile)    | Rotates the refresh token; web requires an allow-listed `Origin`.                                                                                                                                                                             |
| `POST /auth/logout`                                | refresh token                                       | Idempotent; always `204`.                                                                                                                                                                                                                     |
| `POST /auth/logout-all`                            | Bearer                                              | Revokes all other sessions.                                                                                                                                                                                                                   |
| `GET /auth/me`                                     | Bearer (allowed while a password change is pending) | Identity + effective permissions + grants (for UX only).                                                                                                                                                                                      |
| `POST /auth/change-password`                       | Bearer (allowed while pending)                      | Revokes the caller's other sessions.                                                                                                                                                                                                          |
| `GET /auth/sessions`, `DELETE /auth/sessions/{id}` | Bearer                                              | Own sessions only.                                                                                                                                                                                                                            |

Token semantics: `docs/SECURITY.md` §Token lifecycle.

## 8. Patient endpoints (Phase 2)

Documented in OpenAPI (`Backend/src/docs/openapi-patients.js`), summarized here for the conventions they exercise.

| Endpoint                                                                                              | Notes                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /patients`                                                                                       | The search: `q` plus allow-listed filters (`status`, `gender`, `facilityId`, `mrn`, `mobile`, `email`, `identifier`+`identifierType`, `dob`, `registeredFrom/To`); mobile masked in items                                                                                                                                                                    |
| `GET /patients/form-options`                                                                          | Facilities the caller may register at, allowed genders, identifier types (controlled lists come from settings)                                                                                                                                                                                                                                               |
| `POST /patients/duplicate-check` · `POST /patients`                                                   | Check without saving · register. A possible-or-stronger match → `409 CONFLICT` with `details[].code = possible_duplicate` unless `duplicateReview: { acknowledged: true, reason }` (a reason of 5+ characters is required for a _strong_ match); a unique identifier already in use → `409 CONFLICT` with `details[].code = identifier_in_use` (no override) |
| `GET/PATCH /patients/{id}` · `POST /patients/{id}/status`                                             | Read (audited `PATIENT_VIEWED`) · allow-listed update · lifecycle change (`archived` needs `patient.archive`)                                                                                                                                                                                                                                                |
| `…/contacts`, `…/identifiers`, `…/medical-profile`, `…/insurance`, `…/facilities`, `…/portal-account` | Bounded child collections; `PUT` replaces a whole section                                                                                                                                                                                                                                                                                                    |
| `GET …/timeline`                                                                                      | Page/limit (≤ 100) + `type`; events the caller lacks the permission for are omitted                                                                                                                                                                                                                                                                          |
| `POST /patients/{id}/merge/preview` · `POST /patients/{id}/merge`                                     | Preview (audited) · confirm with `duplicatePatientId`, `confirmMrn`, `reason` ≥ 10                                                                                                                                                                                                                                                                           |
| `GET /me/patient`, `GET /me/patient/documents`, `GET /me/patient/documents/{id}/url`                  | The signed-in patient's own record; **no patient id** in the path; requires the `self.*` permissions                                                                                                                                                                                                                                                         |

**The one non-JSON request body.** `POST /patients/{id}/documents?filename=…&classification=…[&title=…]` sends the
**file itself as the raw body** with its own `Content-Type` (no multipart, no base64). `requireJson` exempts exactly that
route; the size cap (`STORAGE_MAX_FILE_BYTES`) and the type/magic-byte checks are enforced by the storage framework.
`GET …/documents/{id}/url` returns a 300 s signed URL (never a stream through the API). The upload has its own rate
limiter, separate from reads and writes.

## 9. Phase 3 endpoints (scheduling, appointments, OPD, encounters, clinical)

Documented in OpenAPI (`Backend/src/docs/openapi-clinical.js`; a test fails if a mounted route is undocumented). Conventions they exercise:

| Group                                              | Notes                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/schedules`, `/schedules/blocks`                  | Provider weekly patterns and leave. `GET /schedules/places` and `/schedules/providers` feed pickers (only places/providers the caller may use). `GET /schedules/availability` computes slots on demand (≤ 14 days), advisory only     |
| `/appointments`                                    | List (server-side filters in the query), `GET /calendar` (≤ 1000 rows, `meta.truncated`), book, edit, `confirm`, `cancel`, `no-show`, `reschedule`, `check-in`. Every state change is a `POST` command with a reason where it matters |
| `/opd/walk-in`, `/opd/queue…`, `/opd/summary`      | Walk-in registration; the queue board (the **server decides the order**); `call-next`, `call`, `skip`, `requeue`, `priority`, `reassign`, `cancel`                                                                                    |
| `/encounters…`                                     | Operational visit data (never clinical content), `start`, `complete`, `cancel`; clinical sub-resources `consultation`, `vitals`, `diagnoses`, `notes`, `prescriptions`, `orders` under `/encounters/{id}/…`                           |
| `/clinical/…`                                      | Records addressed by their own id (`vitals/{id}/void`, `diagnoses/{id}`, `notes/{id}/finalize                                                                                                                                         | amend`, `prescriptions/{id}/issue | cancel`, `orders/{id}/cancel`) and `GET /clinical/patients/{patientId}/summary | vitals` |
| `/notifications`, `/me/appointments`, `/me/visits` | The caller's own inbox; the patient's own appointments and visits — **no patient id** in the path or body                                                                                                                             |

Conflict reasons are machine-readable in `error.details[].code` on a `409`/`422`: `slot_taken`, `patient_busy`, `has_appointment`,
`visit_open`, `provider_occupied`, `provider_busy`, `wrong_visit_state`, `stale_revision`, `draft_exists`, `draft_prescription`,
`incomplete_documentation`, `primary_exists`, `not_editable`, `invalid_transition`, `schedule_overlap`, `appointments_conflict`,
`already_voided`, `amendment_limit`. Clients must show the message and may branch on the code. **Optimistic concurrency**: a
revision-checked save (`PUT /encounters/{id}/consultation`, `PATCH /clinical/prescriptions/{id}`, note edits) sends the `revision` it
loaded; a stale one is `409` with `stale_revision` and nothing is written. Timestamps are ISO-8601 UTC instants; a calendar date
(`localDate`) and `HH:MM` time are always accompanied by the `timezone` they are expressed in.

## 10. Rules for new endpoints (review checklist)

1. Declared in `openapi.js`; a test fails if a documented path is not routed.
2. Input validated with a zod schema (`validate({ body, query, params })`); handlers read `req.valid.*` only.
3. `authenticate()` + `requirePermission(...)` on the route; record-level access via `req.access.can(code, target)`
   or `scopeFilter()` for lists. A permission that is new is added to the catalog first.
4. Sensitive reads/changes emit an audit event (`docs/SECURITY.md` §Audit).
5. Errors are thrown as `AppError`s with catalog codes — no ad-hoc `res.status(...).json(...)`.
6. List endpoints declare their `sortable` and `filters` allow-lists.
7. Integration tests cover: 401 (no token), 403 (wrong permission), scope isolation (other org/facility), validation
   failures, and the happy path.
