# ADR-0021 — Deterministic duplicate detection

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2

## Context

Registering the same person twice splits their history; refusing legitimate registrations (twins, shared family phones) is also harmful. Names are not identifiers. The brief asks for classified matches (strong / possible / weak / none), a documented algorithm, no ML, bounded cost, and human review before anything is created or merged.

## Decision

**Candidates** (bounded, ≤ 50 documents, every branch index-backed, organization-wide, excluding `merged`): shared phone key, shared e-mail, shared _non-unique_ identifier, first+last name token prefixes, and date of birth paired with the start of a given or family name (survives spelling errors). **Scoring** is a deterministic sum of explicit signals, each returned as a reason code:

| Signal                                                                   | Points                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| shared non-unique identifier (e.g. insurance)                            | +40                                                                                      |
| same mobile / alternate phone (last ten digits)                          | +30                                                                                      |
| same e-mail                                                              | +25                                                                                      |
| same exact date of birth                                                 | +25 (+10 when only the year matches, a date is approximate, or day/month are transposed) |
| clearly different exact dates of birth                                   | −25                                                                                      |
| name similarity (Jaro–Winkler, order-insensitive; ≥ .95 / ≥ .85 / ≥ .75) | +30 / +20 / +10                                                                          |
| same postal code and address line                                        | +10                                                                                      |
| both genders known and different                                         | −20                                                                                      |
| given names clearly different (twins, siblings)                          | −20                                                                                      |

**Levels:** strong ≥ 75 · possible ≥ 50 · weak ≥ 30 · none. Consequences: names alone reach "weak" at most; a phone alone is "weak"; a family phone with a different name is nothing; twins sharing phone, address and birth date are "possible", never "strong". A **unique identifier already held** is not a score but a hard conflict that cannot be overridden.

**Workflow.** `POST /patients/duplicate-check` is a dry run; `POST /patients` always repeats the check server-side. Possible/strong matches → `409 possible_duplicate` with the candidates the caller may see (masked) and only a count/level for others, until the request is repeated with `duplicateReview.acknowledged` (a reason is required for strong matches). The decision is stored on the patient and audited. Nothing is ever merged automatically.

## Consequences

- Explainable ("why were these paired?"), testable (golden cases in `patient-rules.test.js`), cheap and index-backed.
- − No phonetic/transliteration matching (e.g. across scripts); the algorithm is a foundation, tuned with real data later (BL-D-34).
- − A candidate pool of 50 means pathological data (hundreds of identical phone numbers) could hide the best match; the pool is ordered by score after retrieval, and review always shows at most ten.

## Alternatives considered

Exact-match only (misses typos); ML/fuzzy engines (opaque, heavy, not required); `$text` / Elasticsearch (unnecessary at this scale; the brief forbids it without a measured need).
