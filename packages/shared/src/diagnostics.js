/**
 * Diagnostics vocabulary (Phase 4 — ADR-0032 … ADR-0036): laboratory and radiology. One definition shared by the API, the web
 * application and (by hand-mirrored names) the Flutter app, so a status, transition or flag cannot mean different things in
 * different places. Values are lower-case codes; screens show labels.
 *
 * The unit of work is an ORDER ITEM (one investigation). An order's status is DERIVED from its items by
 * `deriveOrderStatus`, never set directly by a client.
 */
import { ORDER_PRIORITIES } from './clinical.js';

export const DIAGNOSTIC_TYPES = Object.freeze(['laboratory', 'radiology']);
export const DIAGNOSTIC_PRIORITIES = ORDER_PRIORITIES; // routine · urgent · stat

// ---------------------------------------------------------------------------------------------- orders and items

export const DX_ORDER_STATUSES = Object.freeze([
  'placed',
  'accepted',
  'scheduled',
  'in_progress',
  'result_pending',
  'completed',
  'cancelled',
  'rejected',
]);

export const DX_ITEM_STATUSES = Object.freeze([
  'placed',
  'scheduled',
  'collected',
  'received',
  'processing',
  'in_progress',
  'result_pending',
  'completed',
  'cancelled',
  'rejected',
]);

/**
 * Item transitions. Each is an explicit action (collect, receive, start, submit, verify …); a client can never write `status`.
 * `placed` is also the landing state when a specimen is rejected (the item then carries `recollectionRequired`).
 */
export const DX_ITEM_TRANSITIONS = Object.freeze({
  placed: ['scheduled', 'collected', 'cancelled', 'rejected'],
  scheduled: ['in_progress', 'placed', 'cancelled'],
  collected: ['received', 'placed'],
  received: ['processing', 'placed'],
  processing: ['result_pending', 'placed'],
  in_progress: ['result_pending', 'placed'],
  result_pending: ['completed', 'processing'],
  completed: [],
  cancelled: [],
  rejected: [],
});

/** Items a doctor may still cancel (nothing has been collected or performed yet). */
export const DX_CANCELLABLE_ITEM_STATUSES = Object.freeze(['placed', 'scheduled']);
/** Items the performing department may reject outright (unsuitable request). */
export const DX_REJECTABLE_ITEM_STATUSES = Object.freeze(['placed']);
/** Item states that are "finished" for order roll-up purposes. */
export const DX_TERMINAL_ITEM_STATUSES = Object.freeze(['completed', 'cancelled', 'rejected']);

/**
 * Order status from its items. Pure and total:
 *
 *   all items cancelled                       → cancelled
 *   every live item rejected (none live)      → rejected
 *   every live item completed                 → completed
 *   a live item is being worked on, or the work is mixed (some done, some not yet) → in_progress
 *   live items are only result_pending/completed (≥ 1 pending)                       → result_pending
 *   every live item scheduled                 → scheduled
 *   accepted by the performing department     → accepted
 *   otherwise                                 → placed
 *
 * "Live" = not cancelled and not rejected.
 */
export function deriveOrderStatus(itemStatuses, { accepted = false } = {}) {
  if (!itemStatuses.length) return 'placed';
  if (itemStatuses.every((s) => s === 'cancelled')) return 'cancelled';
  const live = itemStatuses.filter((s) => s !== 'cancelled' && s !== 'rejected');
  if (live.length === 0) return 'rejected';
  if (live.every((s) => s === 'completed')) return 'completed';
  const working = ['collected', 'received', 'processing', 'in_progress'];
  const started = ['result_pending', 'completed'];
  if (live.some((s) => working.includes(s))) return 'in_progress';
  if (live.some((s) => started.includes(s))) {
    return live.every((s) => started.includes(s)) ? 'result_pending' : 'in_progress';
  }
  if (live.every((s) => s === 'scheduled')) return 'scheduled';
  return accepted ? 'accepted' : 'placed';
}

// ---------------------------------------------------------------------------------------------- specimens

export const SPECIMEN_STATUSES = Object.freeze([
  'collected',
  'received',
  'processing',
  'completed',
  'rejected',
]);
export const SPECIMEN_TRANSITIONS = Object.freeze({
  collected: ['received', 'rejected'],
  received: ['processing', 'rejected'],
  processing: ['completed', 'rejected'],
  completed: [],
  rejected: [],
});

// ---------------------------------------------------------------------------------------------- results and reports

export const LAB_RESULT_STATUSES = Object.freeze(['draft', 'submitted', 'verified']);
export const RESULT_VALUE_TYPES = Object.freeze(['numeric', 'text', 'qualitative']);

/**
 * Flags are computed by the server from the catalog's reference ranges — a comparison, not an interpretation. Every flag has
 * a label AND a symbol, so it is never communicated by colour alone.
 */
export const RESULT_FLAGS = Object.freeze({
  none: { label: 'No range', symbol: '' },
  normal: { label: 'Within range', symbol: '✓' },
  low: { label: 'Low', symbol: '↓' },
  high: { label: 'High', symbol: '↑' },
  critical_low: { label: 'Critically low', symbol: '↓↓' },
  critical_high: { label: 'Critically high', symbol: '↑↑' },
  abnormal: { label: 'Abnormal', symbol: '!' },
});
export const RESULT_FLAG_CODES = Object.freeze(Object.keys(RESULT_FLAGS));
export const ABNORMAL_FLAGS = Object.freeze([
  'low',
  'high',
  'critical_low',
  'critical_high',
  'abnormal',
]);
export const CRITICAL_FLAGS = Object.freeze(['critical_low', 'critical_high']);

export const STUDY_STATUSES = Object.freeze(['scheduled', 'in_progress', 'completed', 'cancelled']);
export const STUDY_TRANSITIONS = Object.freeze({
  scheduled: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
});
export const LATERALITIES = Object.freeze(['left', 'right', 'bilateral', 'not_applicable']);

export const REPORT_STATUSES = Object.freeze(['draft', 'submitted', 'verified']);

export const REVIEW_SUBJECT_TYPES = Object.freeze(['lab_result', 'radiology_report']);

// ---------------------------------------------------------------------------------------------- lookups

/**
 * Configurable vocabularies that are data, not code (brief §9, §18): specimen types, specimen rejection reasons and imaging
 * modalities. These are the DEFAULTS an organization starts with; each organization can add, rename or retire entries.
 */
export const DIAGNOSTIC_LOOKUP_KINDS = Object.freeze([
  'specimen_type',
  'rejection_reason',
  'modality',
]);

export const DEFAULT_LOOKUPS = Object.freeze({
  specimen_type: [
    { code: 'blood_edta', label: 'Blood — EDTA' },
    { code: 'blood_serum', label: 'Blood — serum (plain)' },
    { code: 'blood_citrate', label: 'Blood — citrate' },
    { code: 'blood_fluoride', label: 'Blood — fluoride' },
    { code: 'urine', label: 'Urine' },
    { code: 'stool', label: 'Stool' },
    { code: 'swab', label: 'Swab' },
    { code: 'sputum', label: 'Sputum' },
    { code: 'csf', label: 'Cerebrospinal fluid' },
    { code: 'other', label: 'Other' },
  ],
  rejection_reason: [
    { code: 'insufficient_sample', label: 'Insufficient sample' },
    { code: 'wrong_container', label: 'Wrong container' },
    { code: 'contaminated', label: 'Contaminated sample' },
    { code: 'hemolysed', label: 'Hemolysed sample' },
    { code: 'mislabeled', label: 'Mislabeled sample' },
    { code: 'other', label: 'Other (explain)' },
  ],
  modality: [
    { code: 'xray', label: 'X-Ray' },
    { code: 'ct', label: 'CT' },
    { code: 'mri', label: 'MRI' },
    { code: 'ultrasound', label: 'Ultrasound' },
    { code: 'mammography', label: 'Mammography' },
    { code: 'other', label: 'Other' },
  ],
});

// ---------------------------------------------------------------------------------------------- reference ranges & flags

/**
 * The reference range that applies to a patient: the most specific range whose sex and age band match
 * (sex-specific beats `any`; a narrower age band beats a wider one). Returns null when none applies.
 *
 * range: { sex: 'any'|'male'|'female', ageMinYears?, ageMaxYears?, low?, high?, criticalLow?, criticalHigh?, text? }
 */
export function pickReferenceRange(ranges, { sex, ageYears } = {}) {
  if (!Array.isArray(ranges) || ranges.length === 0) return null;
  const matches = ranges.filter((r) => {
    if (r.sex && r.sex !== 'any' && r.sex !== sex) return false;
    if (typeof ageYears === 'number') {
      if (typeof r.ageMinYears === 'number' && ageYears < r.ageMinYears) return false;
      if (typeof r.ageMaxYears === 'number' && ageYears > r.ageMaxYears) return false;
    }
    return true;
  });
  if (!matches.length) return null;
  const specificity = (r) =>
    (r.sex && r.sex !== 'any' ? 100 : 0) +
    (typeof r.ageMinYears === 'number' || typeof r.ageMaxYears === 'number'
      ? 10 - Math.min(9, Math.floor(((r.ageMaxYears ?? 120) - (r.ageMinYears ?? 0)) / 15))
      : 0);
  return [...matches].sort((a, b) => specificity(b) - specificity(a))[0];
}

/** "4.0 – 11.0", "≥ 4.0", "≤ 11.0" or the range's free text. Empty string when nothing is defined. */
export function formatReferenceRange(range, unit) {
  if (!range) return '';
  if (range.text) return range.text;
  const u = unit ? ` ${unit}` : '';
  const hasLow = typeof range.low === 'number';
  const hasHigh = typeof range.high === 'number';
  if (hasLow && hasHigh) return `${range.low} – ${range.high}${u}`;
  if (hasLow) return `≥ ${range.low}${u}`;
  if (hasHigh) return `≤ ${range.high}${u}`;
  return '';
}

/**
 * Flag a recorded value against the parameter's definition. A COMPARISON with configured limits (never a clinical
 * judgment): numeric values against the picked range (critical limits first); qualitative values against the parameter's
 * configured `abnormalValues`; free text is never flagged.
 */
export function evaluateFlag(parameter, value, range) {
  if (value === undefined || value === null || value === '') return 'none';
  if (parameter.valueType === 'numeric') {
    const n = Number(value);
    if (!Number.isFinite(n) || !range) return 'none';
    if (typeof range.criticalLow === 'number' && n < range.criticalLow) return 'critical_low';
    if (typeof range.criticalHigh === 'number' && n > range.criticalHigh) return 'critical_high';
    if (typeof range.low === 'number' && n < range.low) return 'low';
    if (typeof range.high === 'number' && n > range.high) return 'high';
    return typeof range.low === 'number' || typeof range.high === 'number' ? 'normal' : 'none';
  }
  if (parameter.valueType === 'qualitative') {
    if (!parameter.options?.length) return 'none';
    return (parameter.abnormalValues ?? []).includes(String(value)) ? 'abnormal' : 'normal';
  }
  return 'none';
}

/** Round to the parameter's configured decimals without turning "7" into "7.0" when decimals are unspecified. */
export function formatNumeric(value, decimals) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return typeof decimals === 'number' ? n.toFixed(decimals) : String(n);
}

// ---------------------------------------------------------------------------------------------- timeline

/**
 * Timeline contributions (ADR-0035). Summaries are short, generic sentences — never a result value, a finding or an
 * investigation name that would reveal a diagnosis; `requires` gates who sees the event.
 */
export const DIAGNOSTIC_TIMELINE_TYPES = Object.freeze({
  'diagnostic.order.created': {
    label: 'Diagnostic order placed',
    source: 'diagnostics',
    requires: 'diagnostic.order.read',
  },
  'diagnostic.order.cancelled': {
    label: 'Diagnostic order cancelled',
    source: 'diagnostics',
    requires: 'diagnostic.order.read',
  },
  'specimen.collected': { label: 'Specimen collected', source: 'laboratory', requires: 'lab.read' },
  'specimen.received': {
    label: 'Specimen received in the laboratory',
    source: 'laboratory',
    requires: 'lab.read',
  },
  'specimen.rejected': { label: 'Specimen rejected', source: 'laboratory', requires: 'lab.read' },
  'diagnostic.result.entered': {
    label: 'Result entered',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
  'diagnostic.result.verified': {
    label: 'Result verified',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
  'diagnostic.result.amended': {
    label: 'Result amended',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
  'diagnostic.report.completed': {
    label: 'Diagnostic report completed',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
  'diagnostic.report.amended': {
    label: 'Diagnostic report amended',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
  'diagnostic.result.reviewed': {
    label: 'Result reviewed by a clinician',
    source: 'diagnostics',
    requires: 'diagnostic.result.read',
  },
});
