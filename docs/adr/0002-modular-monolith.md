# ADR-0002 — Modular monolith with layered modules and a composition root

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Project Context §9 asks for domain-organised backend layers and forbids microservices "solely for architectural appearance". Phases 1–15 will add ~15 domains that must share identity, RBAC, audit and transactions.

## Decision

A single Node.js process organised **by business domain** (`modules/<domain>`), each with routes → service → repository/model, plus `core/` for cross-cutting infrastructure. All collaborators are built once in `container.js` (composition root) and injected; modules never import global singletons. Modules interact through each other's **services**, never models. Express 5 (native async error propagation), ESM, plain JavaScript (per Tech Stack).

## Consequences

- Cross-domain workflows (dispense → stock → invoice) can use one MongoDB transaction. + Tests boot the real container against an isolated DB. + Extraction of a module later is possible because dependencies are explicit.
  − Discipline is enforced by convention/review (and `docs/ARCHITECTURE.md`), not by the compiler. − One deployable scales as a unit.

## Alternatives considered

Microservices (rejected: operational cost, distributed transactions); TypeScript (rejected by Tech Stack: JavaScript); Fastify/NestJS (rejected: Express is sufficient and the team-standard — revisit only with a measured need).
