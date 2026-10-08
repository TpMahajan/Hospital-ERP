import { AppError } from '../errors/app-error.js';

/**
 * Upload validation. The declared Content-Type is attacker-controlled, so it is only accepted if
 * (1) it is on the allow-list, (2) the file's leading bytes match that type, and (3) the file
 * extension is consistent with it. Size is bounded. Executable/script/markup extensions are
 * always refused, whatever the declared type.
 *
 * Limits: OOXML (docx/xlsx) is recognised by the ZIP signature only — it is not proof the
 * archive is a well-formed Office document. Deep content inspection / malware scanning is a
 * separate step (see `scanner` in StorageService and docs/SECURITY.md §File uploads).
 */

const startsWith = (buf, bytes, offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

function looksLikeText(buf) {
  const sample = buf.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    // stream:true tolerates a multibyte character cut off at the end of the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true });
    return true;
  } catch {
    return false;
  }
}

const OOXML = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

/** mime → { ext: allowed extensions, sniff: (Buffer) => boolean } */
const TYPES = {
  'application/pdf': { ext: ['pdf'], sniff: (b) => startsWith(b, ascii('%PDF-')) },
  'image/png': {
    ext: ['png'],
    sniff: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  'image/jpeg': { ext: ['jpg', 'jpeg'], sniff: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  'image/webp': {
    ext: ['webp'],
    sniff: (b) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8),
  },
  'application/dicom': { ext: ['dcm', 'dicom'], sniff: (b) => startsWith(b, ascii('DICM'), 128) },
  'text/plain': { ext: ['txt', 'text'], sniff: looksLikeText },
  'text/csv': { ext: ['csv'], sniff: looksLikeText },
  [OOXML[0]]: { ext: ['docx'], sniff: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
  [OOXML[1]]: { ext: ['xlsx'], sniff: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) },
};

const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'dll',
  'bat',
  'cmd',
  'com',
  'msi',
  'scr',
  'sh',
  'bash',
  'ps1',
  'vbs',
  'js',
  'mjs',
  'jar',
  'html',
  'htm',
  'xhtml',
  'svg',
  'xml',
  'php',
  'phtml',
  'asp',
  'aspx',
  'jsp',
  'py',
  'rb',
  'pl',
  'swf',
  'hta',
]);

export function normalizeMime(value) {
  return String(value ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

/** Filename safe to use inside an object key and a Content-Disposition header. */
export function sanitizeFilename(name) {
  const base = String(name ?? '')
    .normalize('NFKC')
    .replace(/[\\/]+/g, '/')
    .split('/')
    .pop();
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+/, '')
    .slice(-100);
  return cleaned || 'file';
}

export function extensionOf(filename) {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

function reject(message, code = 'VALIDATION_ERROR', path = 'file') {
  return new AppError(code, { message, details: [{ path, message, code: 'invalid_file' }] });
}

/** Checks that do not need the file bytes (also used before issuing a signed upload URL). */
export function validateDeclaration({ filename, contentType, size }, policy) {
  const mime = normalizeMime(contentType);
  const safeName = sanitizeFilename(filename);
  const ext = extensionOf(safeName);
  // Check every dot-separated segment: "invoice.php.pdf" and "a.svg" are both refused.
  if (
    safeName
      .split('.')
      .slice(1)
      .some((seg) => BLOCKED_EXTENSIONS.has(seg.toLowerCase()))
  ) {
    throw reject('This file type is not permitted', 'UNSUPPORTED_MEDIA_TYPE');
  }
  if (!policy.allowedMime.includes(mime) || !TYPES[mime]) {
    throw reject('This file type is not permitted', 'UNSUPPORTED_MEDIA_TYPE');
  }
  if (!TYPES[mime].ext.includes(ext)) {
    throw reject('File extension does not match its type', 'UNSUPPORTED_MEDIA_TYPE');
  }
  if (!Number.isInteger(size) || size <= 0) throw reject('File is empty');
  if (size > policy.maxFileBytes) {
    throw reject(
      `File exceeds the ${Math.floor(policy.maxFileBytes / 1024 / 1024)} MB limit`,
      'PAYLOAD_TOO_LARGE',
    );
  }
  return { mime, safeName, ext };
}

/** Full validation of an in-memory upload. Returns normalized values to store. */
export function validateUpload({ buffer, filename, contentType }, policy) {
  if (!Buffer.isBuffer(buffer)) throw reject('File content missing');
  const { mime, safeName } = validateDeclaration(
    { filename, contentType, size: buffer.length },
    policy,
  );
  if (!TYPES[mime].sniff(buffer)) {
    throw reject('File content does not match its declared type', 'UNSUPPORTED_MEDIA_TYPE');
  }
  return { mime, safeName, size: buffer.length };
}
