import { PATIENT_STATUS_TRANSITIONS } from '@hospital-erp/shared';

/**
 * Pure patient-domain rules: normalization, date of birth / age, MRN formatting, masking, status
 * transitions. No I/O — every function is unit-tested directly.
 */

// ------------------------------------------------------------------ text normalization

export const squish = (v) =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();

/** Comparison form of a name: lower-case, accents removed, punctuation → space, single spaces. */
export const nameKey = (v) =>
  squish(v)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Phone: keep digits and a leading "+". Accepts 7–15 digits. `key` is the last ten digits, which
 * makes "+91 98765-43210", "098765 43210" and "9876543210" the same subscriber for matching/search.
 */
export function normalizePhone(raw) {
  const compact = String(raw ?? '').replace(/[\s().-]+/g, '');
  if (!/^\+?\d{7,15}$/.test(compact)) return null;
  const digits = compact.replace(/\D/g, '');
  return { normalized: compact, key: digits.slice(-10) };
}

export const normalizeEmail = (raw) => {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  return v || null;
};

/** Identifier values compare case- and punctuation-insensitively ("ab-123 4" ≡ "AB1234"). */
export const normalizeIdentifierValue = (raw) =>
  String(raw ?? '')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s-]+/g, '');

export const identifierKey = (type, value) => `${type}:${normalizeIdentifierValue(value)}`;

/** "ABCD1234" → "****1234". Never reveals more than the last four characters. */
export function maskTail(value, visible = 4) {
  const v = String(value ?? '');
  if (v.length <= visible) return '*'.repeat(Math.max(v.length, 4));
  return `${'*'.repeat(Math.min(v.length - visible, 8))}${v.slice(-visible)}`;
}

// ------------------------------------------------------------------ date of birth / age

const DAY_MS = 24 * 3600 * 1000;
export const MAX_AGE_YEARS = 150;

/** Calendar date (UTC midnight) from a Date or an ISO date string. */
export function toUtcDate(value) {
  if (value instanceof Date) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    ? d
    : null;
}

export const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/**
 * Resolve date-of-birth input into the stored representation. The stored truth is
 * `{ dateOfBirth, dobPrecision }`; age is NEVER stored or independently editable.
 *
 *   exact        needs dateOfBirth (not in the future, ≤ 150 years back)
 *   approximate  needs approximateAgeYears (0–150) OR dateOfBirth as the best estimate; stored as a date so
 *                age keeps advancing naturally, but flagged approximate so it is never presented as exact
 *   unknown      stores nothing
 *
 * Returns { value: { dateOfBirth, dobPrecision } } or { errors: [{ path, message, code }] }.
 */
export function resolveDob(input = {}, today = new Date()) {
  const precision = input.dobPrecision ?? (input.dateOfBirth ? 'exact' : undefined);
  const errors = [];
  const now = toUtcDate(today);
  const fail = (path, message, code = 'invalid') => errors.push({ path, message, code });

  if (!precision) {
    return {
      errors: [
        {
          path: 'dobPrecision',
          message: 'State whether the date of birth is known',
          code: 'required',
        },
      ],
    };
  }
  if (precision === 'unknown') {
    if (input.dateOfBirth || input.approximateAgeYears !== undefined) {
      fail('dateOfBirth', 'An unknown date of birth cannot carry a date or an age', 'conflict');
    }
    return errors.length ? { errors } : { value: { dateOfBirth: null, dobPrecision: 'unknown' } };
  }
  if (precision === 'exact') {
    if (input.approximateAgeYears !== undefined)
      fail(
        'approximateAgeYears',
        'Age can only be given for an approximate date of birth',
        'conflict',
      );
    const d = input.dateOfBirth ? toUtcDate(input.dateOfBirth) : null;
    if (!d) fail('dateOfBirth', 'Enter the date of birth', 'required');
    else if (d > now) fail('dateOfBirth', 'Date of birth cannot be in the future');
    else if (ageOn(d, now).years > MAX_AGE_YEARS)
      fail('dateOfBirth', 'Date of birth is implausible');
    return errors.length ? { errors } : { value: { dateOfBirth: d, dobPrecision: 'exact' } };
  }
  // approximate
  if (input.dateOfBirth && input.approximateAgeYears !== undefined) {
    fail(
      'approximateAgeYears',
      'Give either an estimated date of birth or an approximate age — not both (they could disagree)',
      'conflict',
    );
  }
  let d = null;
  if (input.approximateAgeYears !== undefined) {
    const years = input.approximateAgeYears;
    if (!Number.isInteger(years) || years < 0 || years > MAX_AGE_YEARS)
      fail('approximateAgeYears', `Age must be a whole number between 0 and ${MAX_AGE_YEARS}`);
    else d = new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()));
  } else if (input.dateOfBirth) {
    d = toUtcDate(input.dateOfBirth);
    if (!d) fail('dateOfBirth', 'Invalid date');
    else if (d > now) fail('dateOfBirth', 'Date of birth cannot be in the future');
    else if (ageOn(d, now).years > MAX_AGE_YEARS)
      fail('dateOfBirth', 'Date of birth is implausible');
  } else {
    fail('approximateAgeYears', 'Enter the approximate age', 'required');
  }
  return errors.length ? { errors } : { value: { dateOfBirth: d, dobPrecision: 'approximate' } };
}

/** Completed years/months/days between `dob` and `on` (both UTC dates). */
export function ageOn(dob, on = new Date()) {
  const b = toUtcDate(dob);
  const t = toUtcDate(on);
  let years = t.getUTCFullYear() - b.getUTCFullYear();
  let months = t.getUTCMonth() - b.getUTCMonth();
  let days = t.getUTCDate() - b.getUTCDate();
  if (days < 0) {
    months -= 1;
    days += new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days, totalDays: Math.floor((t - b) / DAY_MS) };
}

/** The age an API/UI should show: `null` when unknown; flagged approximate when the DOB is an estimate. */
export function describeAge({ dateOfBirth, dobPrecision }, on = new Date()) {
  if (!dateOfBirth || dobPrecision === 'unknown') return null;
  const { years, months, days } = ageOn(dateOfBirth, on);
  const display =
    years >= 2
      ? `${years} y`
      : years === 1
        ? `1 y ${months} m`
        : months >= 1
          ? `${months} m`
          : `${days} d`;
  return {
    years,
    months,
    days,
    approximate: dobPrecision === 'approximate',
    display: dobPrecision === 'approximate' ? `~${display}` : display,
  };
}

// ------------------------------------------------------------------ MRN

/**
 * MRN = prefix + separator + zero-padded sequence. The prefix defaults to the organization code.
 * Allocation is a separate, atomic step (the counter); this only formats.
 */
export function formatMrn({ seq, prefix, orgCode, digits = 6, separator = '-' }) {
  const p = (prefix ?? orgCode ?? 'MRN').toUpperCase();
  return `${p}${separator}${String(seq).padStart(digits, '0')}`;
}

// ------------------------------------------------------------------ status

/** Permission needed for `from → to`, or `null` when that transition is not allowed at all. */
export function transitionPermission(from, to) {
  return PATIENT_STATUS_TRANSITIONS[from]?.[to] ?? null;
}

// ------------------------------------------------------------------ scope elements

/**
 * The places a patient is "at": one element per association (facility / facility+department), or the
 * organization as a whole when the patient has none. A caller may act on the patient when their scope
 * covers ANY element for the permission (ADR-0020).
 */
export function patientElements(patient) {
  const org = String(patient.organizationId);
  const out = (patient.associations ?? []).map((a) => ({
    organizationId: org,
    facilityId: String(a.facilityId),
    ...(a.departmentId ? { departmentId: String(a.departmentId) } : {}),
  }));
  return out.length ? out : [{ organizationId: org }];
}
