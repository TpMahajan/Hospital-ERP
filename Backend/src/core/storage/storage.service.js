import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { AppError, notFound } from '../errors/app-error.js';
import { validateUpload, validateDeclaration, sanitizeFilename } from './file-validation.js';
import { buildObjectKey, assertKeyBelongsToOrganization } from './keys.js';

/**
 * Audit identity of a stored object: the UUID segment of its key. The full key embeds ids and the (sanitized)
 * original file name — too long for an audit target and personal data that must not be copied around — so
 * audit rows carry only this opaque id. (Phase 2 fix: audit writes with the full key were rejected as too long.)
 */
export const fileAuditId = (key) => {
  const name = String(key).split('/').at(-1) ?? '';
  return /^[0-9a-f-]{36}/i.test(name) ? name.slice(0, 36) : 'unknown';
};

/** Malware-scan hook. Production wiring (ClamAV / S3 malware protection) is a backlog item. */
export class NoopScanner {
  async scan() {
    return { clean: true };
  }
}

/**
 * The storage API business code uses. It adds, on top of a raw provider:
 *   - file validation (type, size, magic bytes, extension, safe names)
 *   - server-generated object keys (never client-chosen)
 *   - tenant isolation: every key must live under hospitals/{organizationId}/
 *   - audit events (FILE_UPLOADED, FILE_ACCESSED)
 *
 * Authorization is the CALLER's responsibility: before calling, the domain service must have
 * verified the user may access the owning record (e.g. patient.read on that patient). The key
 * must come from that record's stored metadata — never from the request.
 */
export function createStorageService({ provider, config, audit, scanner = new NoopScanner() }) {
  const policy = {
    allowedMime: config.storage.allowedMime,
    maxFileBytes: config.storage.maxFileBytes,
  };
  const ttl = config.storage.signedUrlTtlSeconds;

  async function upload({ organizationId, kind, refs, file }) {
    const { mime, safeName, size } = validateUpload(
      { buffer: file.buffer, filename: file.filename, contentType: file.contentType },
      policy,
    );
    const scan = await scanner.scan(file.buffer, { mime });
    if (!scan.clean) {
      throw new AppError('VALIDATION_ERROR', {
        message: 'File rejected by security scan',
        details: [
          { path: 'file', message: 'File rejected by security scan', code: 'invalid_file' },
        ],
      });
    }
    const key = buildObjectKey({ organizationId, kind, refs, filename: safeName });
    await provider.upload({
      key,
      body: file.buffer,
      contentType: mime,
      metadata: { 'original-filename': safeName, 'organization-id': String(organizationId) },
    });
    await audit.record({
      event: AUDIT_EVENTS.FILE_UPLOADED,
      organizationId,
      target: { type: 'File', id: fileAuditId(key) },
      metadata: { kind, size, contentType: mime },
    });
    return { key, size, contentType: mime, originalFilename: safeName };
  }

  /** Issue a short-lived URL so the client uploads straight to S3 (large files, mobile). */
  async function createUploadUrl({ organizationId, kind, refs, filename, contentType, size }) {
    const { mime, safeName } = validateDeclaration({ filename, contentType, size }, policy);
    const key = buildObjectKey({ organizationId, kind, refs, filename: safeName });
    const signed = await provider.getSignedUrl({
      key,
      operation: 'put',
      expiresInSeconds: ttl,
      contentType: mime,
      contentLength: size,
    });
    return {
      key,
      ...signed,
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      // The bytes bypass this server, so magic-byte validation happens in a post-upload
      // verification step (backlog) before the file is attached to a record.
      verified: false,
    };
  }

  async function download({ organizationId, key }) {
    assertKeyBelongsToOrganization(key, organizationId);
    if (!(await provider.exists(key))) throw notFound('File not found');
    const file = await provider.download(key);
    await audit.record({
      event: AUDIT_EVENTS.FILE_ACCESSED,
      organizationId,
      target: { type: 'File', id: fileAuditId(key) },
      metadata: { via: 'download' },
    });
    return file;
  }

  async function createDownloadUrl({ organizationId, key, filename }) {
    assertKeyBelongsToOrganization(key, organizationId);
    if (!(await provider.exists(key))) throw notFound('File not found');
    const signed = await provider.getSignedUrl({
      key,
      operation: 'get',
      expiresInSeconds: ttl,
      filename: sanitizeFilename(filename),
    });
    await audit.record({
      event: AUDIT_EVENTS.FILE_ACCESSED,
      organizationId,
      target: { type: 'File', id: fileAuditId(key) },
      metadata: { via: 'signed_url', ttlSeconds: ttl },
    });
    return { ...signed, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
  }

  async function remove({ organizationId, key }) {
    assertKeyBelongsToOrganization(key, organizationId);
    await provider.delete(key);
    await audit.record({
      event: AUDIT_EVENTS.RECORD_DELETED,
      organizationId,
      target: { type: 'File', id: fileAuditId(key) },
    });
  }

  return { upload, createUploadUrl, download, createDownloadUrl, remove };
}
