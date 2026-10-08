import { randomUUID } from 'node:crypto';
import { forbidden } from '../errors/app-error.js';
import { sanitizeFilename } from './file-validation.js';

/**
 * Object-key layout (Tech Stack §9, minus the leading slash — S3 keys must not start with "/"):
 *
 *   hospitals/{organizationId}/patients/{patientId}/documents/{uuid}-{safe-filename}
 *   hospitals/{organizationId}/patients/{patientId}/reports/…
 *   hospitals/{organizationId}/patients/{patientId}/prescriptions/…
 *   hospitals/{organizationId}/patients/{patientId}/billing/…
 *   hospitals/{organizationId}/staff/{staffId}/documents/…
 *   hospitals/{organizationId}/exports/…
 *
 * Keys are ALWAYS built here from validated ids and a fresh UUID — never from client-supplied
 * paths — so users cannot choose, guess or overwrite another object. The organization prefix is
 * what `assertKeyBelongsToOrganization` enforces for tenant isolation.
 */
const OBJECT_ID = /^[a-f\d]{24}$/i;

export const KEY_KINDS = Object.freeze({
  'patient-document': { path: (r) => ['patients', r.patientId, 'documents'], refs: ['patientId'] },
  'patient-report': { path: (r) => ['patients', r.patientId, 'reports'], refs: ['patientId'] },
  // Phase 4: laboratory / radiology attachments. The order id is an opaque ObjectId; the stored file name is generic (the
  // original name lives only in MongoDB), so no patient information appears in an object key.
  'diagnostic-attachment': {
    path: (r) => ['patients', r.patientId, 'diagnostics', r.orderId],
    refs: ['patientId', 'orderId'],
  },
  'patient-prescription': {
    path: (r) => ['patients', r.patientId, 'prescriptions'],
    refs: ['patientId'],
  },
  'patient-billing': { path: (r) => ['patients', r.patientId, 'billing'], refs: ['patientId'] },
  'staff-document': { path: (r) => ['staff', r.staffId, 'documents'], refs: ['staffId'] },
  export: { path: () => ['exports'], refs: [] },
});

export function buildObjectKey({ organizationId, kind, refs = {}, filename }) {
  const def = KEY_KINDS[kind];
  if (!def) throw new Error(`Unknown storage kind "${kind}"`);
  if (!OBJECT_ID.test(String(organizationId)))
    throw new Error('organizationId must be an ObjectId');
  for (const name of def.refs) {
    if (!OBJECT_ID.test(String(refs[name]))) throw new Error(`${name} must be an ObjectId`);
  }
  const segments = def.path(refs).map(String);
  return [
    'hospitals',
    String(organizationId),
    ...segments,
    `${randomUUID()}-${sanitizeFilename(filename)}`,
  ].join('/');
}

const SAFE_KEY = /^[A-Za-z0-9._\-/]+$/;

/**
 * Tenant-isolation guard. Throws FORBIDDEN unless `key` is a well-formed key inside the
 * organization's prefix. Rejects traversal, absolute paths, empty segments and odd characters.
 */
export function assertKeyBelongsToOrganization(key, organizationId) {
  const prefix = `hospitals/${organizationId}/`;
  const ok =
    typeof key === 'string' &&
    key.length <= 1024 &&
    SAFE_KEY.test(key) &&
    key.startsWith(prefix) &&
    key.length > prefix.length &&
    !key.includes('//') &&
    !key.split('/').some((seg) => seg === '.' || seg === '..');
  if (!ok) throw forbidden('Object does not belong to this organization');
}
