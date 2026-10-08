# ADR-0003 — JWT access tokens + rotating opaque refresh tokens; sessions in MongoDB; per-request session check

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Tech Stack §12 requires short-lived access tokens, a refresh strategy, logout/revocation, device/session visibility, rate limiting and login auditing — for a browser _and_ a mobile client, with Redis optional (so correctness cannot depend on it).

## Decision

- **Access token**: JWT HS256, 15 min, claims `sub`, `sid`, `iss`, `aud`, `iat`, `exp` only (no roles/permissions).
- **Refresh token**: opaque `<sessionId>.<256-bit secret>`, only its SHA-256 stored, **rotated on every use**; replay of a rotated-out token after a 10 s grace window revokes the whole session; idle TTL 7 d, absolute TTL 30 d.
- **Sessions** live in MongoDB (`sessions`), one per device, listable/revocable; TTL-purged 30 d after expiry.
- **Every request** verifies the token _and_ loads session → user → roles from the database (three indexed reads) so revocation, deactivation and role changes are immediate.
- Web: refresh token in an `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` cookie, access token in memory, Origin check on cookie endpoints. Mobile: refresh token in the body → Keychain/Keystore; chosen by the `X-Client-Type` header.
- A `mustChangePassword` account receives a _restricted_ session (only `/auth/me`, `/auth/change-password`).

## Consequences

- Immediate revocation without a token blacklist; DB leak yields no usable tokens; works with Redis off; theft detection.
  − +3 DB reads per request (acceptable now; if it becomes a hotspot, cache **only** the session-liveness bit with a very short TTL and an explicit invalidation — _never_ permissions; BL-D-09 provides the measurements).
  − Symmetric signing key: rotation signs everyone out until dual-key support lands (BL-D-08).

## Alternatives considered

Stateless JWT with permissions inside (rejected: stale authorization until expiry); session cookies for web and tokens for mobile (rejected: two mechanisms); Redis-backed sessions (rejected: Redis must be optional); asymmetric JWT (rejected for now: single issuer/verifier).
