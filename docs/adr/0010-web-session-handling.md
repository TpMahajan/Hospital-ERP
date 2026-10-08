# ADR-0010 — Web: in-memory access token, HttpOnly refresh cookie, same-origin proxy

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

A browser SPA holds a bearer token; anything in `localStorage` is readable by XSS. CORS + cookies across origins is fragile.

## Decision

Access token only in JS memory; refresh in an `HttpOnly` `SameSite=Strict` cookie scoped to `/api/v1/auth`; on reload the app silently refreshes to restore the session. The SPA and API are served from **one origin** (Vite proxy in dev, nginx in production proxies `/api` and `/socket.io`), so cookies are first-party and CORS is unnecessary for the web app. nginx sets a strict CSP (`script-src 'self'`).

## Consequences

- XSS cannot exfiltrate a persistent credential; no CORS for the main client. − Each cold load makes one refresh call (a 401 in the network log when logged out — expected). − A different-origin web deployment would need deliberate CORS/cookie configuration (supported by `CORS_ALLOWED_ORIGINS` + `VITE_API_BASE_URL`).

## Alternatives considered

Tokens in localStorage (rejected: XSS-readable); cookie sessions for web only (rejected: second mechanism).
