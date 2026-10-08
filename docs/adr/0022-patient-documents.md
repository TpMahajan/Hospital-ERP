# ADR-0022 — Patient documents: metadata in MongoDB, bytes in object storage, access by signed URL

**Status:** Accepted · **Date:** 2026-10-03 · **Phase:** 2 · **Builds on:** ADR-0008

## Decision

- **Storage.** Bytes go through the Phase 0 `StorageService` (type allow-list, magic-byte sniffing, extension consistency, size bound, safe names, scan hook, server-generated tenant-prefixed key `hospitals/{org}/patients/{patient}/documents/{uuid}-{name}`). MongoDB (`patient_documents`) holds only metadata: patient, organization, facility, original name, title, MIME, size, SHA-256, classification, status, uploader, timestamps. **No bytes in MongoDB; no base64.**
- **Upload path.** The request body _is_ the file (`POST /patients/:id/documents?filename=&classification=` with the file's Content-Type); the API is the one place that accepts a non-JSON body (exempted from the JSON-only guard for exactly this route). The server validates before storing, so nothing unverified ever lands in the bucket. Trade-off against presigned direct-to-S3 upload: the file passes through the API (≤ 10 MB, buffered, rate-limited) but is verified first, which the presigned flow cannot do until post-upload verification exists (BL-D-05).
- **No orphans.** If the metadata write fails after the object was stored, the object is removed again.
- **Access chain.** authenticated → permission (`file.read|upload|delete`) → scope of _the patient_ → document-belongs-to-that-patient → short-lived signed GET URL. A document id is only ever resolved together with the patient id it must belong to, so manipulating `documentId` cannot reach another patient's file. The object key, bucket and checksum never leave the API. Audit: `PATIENT_DOCUMENT_UPLOADED|ACCESSED|DELETED` (ids and classification only — never file names) plus the storage layer's `FILE_UPLOADED|ACCESSED` with an opaque file id.
- **Deletion.** `status: deleted` revokes all access; the object and metadata are retained (retention/legal decision D8). Profile photos are documents of classification `profile_photo` (JPEG/PNG/WebP ≤ 2 MB) replacing the previous photo; `patients.photoDocumentId` points at the current one.
- **Merge.** Documents are re-pointed to the surviving patient (`originalPatientId` keeps provenance); the key is an opaque path, never used for authorization.
- **Defect fixed on the way.** The storage layer audited with the full object key as `target.id` (144 characters; the audit schema allows 64), so `FILE_UPLOADED|ACCESSED` rows were silently never written (Phase 0). The audit now carries the key's UUID segment; keys and names stay out of audit and logs.

## Consequences

− Server memory per concurrent upload ≤ 10 MB (bounded by the rate limit). − Signed URLs are bearer links valid for minutes (`STORAGE_SIGNED_URL_TTL_SECONDS`, default 300). − No malware scanning yet (BL-D-06).
