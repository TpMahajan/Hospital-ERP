# ADR-0008 — Storage abstraction and server-generated, tenant-prefixed keys

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 0

## Context

Files (reports, scans, IDs) must live in S3 with metadata in MongoDB (Project Context §11); business code must not scatter AWS SDK calls; uploads are a classic attack surface.

## Decision

`StorageService` (validation + key builder + tenant ownership + audit) over a `StorageProvider` interface (`upload/download/delete/exists/getSignedUrl`) with `S3StorageProvider` and `MemoryStorageProvider`. Keys are **only** built server-side as `hospitals/{organizationId}/<kind path>/{uuid}-{sanitised-name}` from validated ids; every operation re-checks the key against the caller's organization prefix. Uploads are validated by allow-list, extension, magic bytes and size; direct-to-S3 uploads use signed URLs that sign `Content-Type`, `Content-Length` and the SSE header; downloads are `attachment`. Authorization of _which record_ a file belongs to is the calling domain service's job.

## Consequences

- Providers are swappable and share contract tests; the tenant check cannot be forgotten by a caller. + Signed-URL enforcement verified against a SigV4-validating server.
  − Direct uploads bypass server-side sniffing (BL-D-05); malware scanning is a hook with a no-op default (BL-D-06); real AWS bucket policy/IAM/CORS must be provisioned (`docs/SECURITY.md` §9).

## Alternatives considered

Proxying all uploads through the API (rejected for large files/mobile; supported for small files via `upload()`); client-chosen keys (rejected: overwrite/traversal risk).
