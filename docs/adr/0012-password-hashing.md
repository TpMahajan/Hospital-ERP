# ADR-0012 — Password hashing with scrypt

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Passwords need a memory-hard KDF. Common choices: argon2id (needs a native addon), bcrypt (72-byte limit, not memory-hard), scrypt (built into Node).

## Decision

`crypto.scrypt` with `N=2^17, r=8, p=1` (OWASP minimum), 16-byte salt, 64-byte output, parameters encoded in the hash (`scrypt$N$r$p$salt$hash`), constant-time comparison, NFKC normalisation, upgrade-on-login when parameters change. Cost is configurable and **enforced ≥ 2^17 in staging/production**; tests use 2^10.

## Consequences

- No native build step, nothing extra to patch, identical on Alpine and macOS.
  − **Cost, measured at the production parameters:** ≈ 180 ms per hash/verify, and ≈ **128 MiB of memory per concurrent hash** (`128 · N · r` bytes). libuv runs up to 4 hashes at once (`UV_THREADPOOL_SIZE`), so a login burst adds ≈ 400–500 MiB of RSS (8 concurrent verifies measured +382 MiB). The API container therefore needs ≥ 1 GiB (the production compose default); raising `UV_THREADPOOL_SIZE` raises peak memory proportionally. Login is rate limited per IP; a distributed login flood is bounded by the pool size, which queues instead of allocating more. − argon2id is the stronger modern default; migration is easy because the algorithm prefix is stored (BL-D-02 notes it for the security hardening phase).

## Alternatives considered

argon2id (reasonable; rejected only for the native dependency — revisit with the hardening phase); bcrypt (rejected: not memory-hard).
