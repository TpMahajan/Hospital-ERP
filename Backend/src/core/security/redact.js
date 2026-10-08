/**
 * Deep redaction for anything headed to audit logs or error reports.
 * Keys that look sensitive are replaced; long strings, deep objects and huge arrays are
 * truncated so a careless caller cannot bloat or smuggle data into the audit trail.
 */
const SENSITIVE_KEY =
  /pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|credential|otp|^pin$|ssn|aadhaar|private[-_]?key|signature/i;

const MAX_DEPTH = 6;
const MAX_STRING = 2000;
const MAX_ARRAY = 100;
const MAX_KEYS = 100;

export function redactSensitive(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[truncated]` : value;
  }
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (typeof value.toHexString === 'function') return value.toHexString(); // ObjectId
  if (depth >= MAX_DEPTH) return '[max depth]';
  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY).map((v) => redactSensitive(v, depth + 1));
    if (value.length > MAX_ARRAY) out.push(`…[${value.length - MAX_ARRAY} more]`);
    return out;
  }
  const out = {};
  const entries = Object.entries(value);
  for (const [key, v] of entries.slice(0, MAX_KEYS)) {
    out[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redactSensitive(v, depth + 1);
  }
  if (entries.length > MAX_KEYS) out['…'] = `[${entries.length - MAX_KEYS} more keys]`;
  return out;
}
