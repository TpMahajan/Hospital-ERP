# ADR-0007 — Redis is optional, behind provider abstractions with defined degradation

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Project Context §10/§13: the system must work correctly without Redis; caching must be explicit, observable and safe; rate limiting, locks, queues and socket scaling may use Redis when enabled.

## Decision

`CacheProvider` (Disabled | Redis) behind `CacheService`: caching is opt-in **per namespace**, each namespace declared in code with a data classification (`restricted` is rejected), enabled via `CACHE_NAMESPACES`. Rate limiting uses a `RateLimitStore` (Memory | Redis) wrapped so a Redis failure falls back to in-process counters. Sessions/tokens are **not** in Redis. Redis errors never fail a request. `/ready` reports Redis as `disabled | up | down(degraded)` and stays ready. Queue usage is configuration only (`QUEUE_ENABLED`, requires Redis) until a job exists.

## Consequences

- Same behaviour with Redis off (the default), tested on every run against a dead Redis and in CI against a real one.
  − With Redis off, rate limits are per instance (an attacker spreading over N instances gets N× budget) — documented; enable Redis in multi-instance deployments.

## Alternatives considered

Mandatory Redis (rejected by requirements); caching every query when CPU is high (explicitly rejected by Project Context §13).
