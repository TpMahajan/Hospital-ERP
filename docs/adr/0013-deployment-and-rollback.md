# ADR-0013 — Deployment: Docker host behind an ALB, health-gated release with automatic rollback

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Tech Stack §15–17 want Docker, CI/CD with health check/smoke test/rollback, cost-aware AWS, and "a failed deployment must not silently replace a healthy production version". No infrastructure exists yet.

## Decision

Two non-root images (API, nginx-served SPA) built once per commit, tagged with the full SHA, scanned and published to a registry; a single Docker host runs `docker-compose.prod.yml` behind an ALB; `deploy.sh` pulls, starts, waits for container health, runs the smoke test, and on any failure **restores the previous release and exits non-zero**. Secrets are fetched from Secrets Manager at deploy time. The rollback path is rehearsed in CI. Staging/production deploys are manual (production with required reviewers).

## Consequences

- Cheap, understandable, same artifact in every environment, rollback proven. − Brief interruption per release and no horizontal scaling (BL-D-16); the pipeline is unexecuted on real infrastructure (BL-D-20).

## Alternatives considered

ECS/Fargate or Kubernetes (deferred: cost/complexity not justified yet; images are portable); Elastic Beanstalk (rejected: less control over the rollout).
