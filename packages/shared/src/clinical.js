/**
 * Scheduling, OPD, queue and clinical-record vocabulary (Phase 3 — ADR-0025 … ADR-0029). One definition shared by the API,
 * the web application and (by hand-mirrored names) the Flutter app, so a status or transition cannot mean different things
 * in different places. Values are lower-case codes; screens show labels.
 */

// ---------------------------------------------------------------------------------------------- appointments

export const APPOINTMENT_STATUSES = Object.freeze([
  'scheduled',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
  'cancelled',
  'no_show',
  'rescheduled',
]);

/**
 * Allowed appointment transitions. Status is NEVER set directly by a client: each transition is an explicit action
 * (confirm, check-in, cancel, no-show, reschedule), and `in_progress` / `completed` are driven by the encounter.
 */
export const APPOINTMENT_TRANSITIONS = Object.freeze({
  scheduled: ['confirmed', 'checked_in', 'cancelled', 'no_show', 'rescheduled'],
  confirmed: ['checked_in', 'cancelled', 'no_show', 'rescheduled'],
  checked_in: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
  rescheduled: [],
});

/** Statuses in which an appointment still occupies its slot. */
export const SLOT_HOLDING_STATUSES = Object.freeze([
  'scheduled',
  'confirmed',
  'checked_in',
  'in_progress',
  'completed',
]);

export const APPOINTMENT_TYPES = Object.freeze(['consultation', 'follow_up', 'review', 'other']);
export const APPOINTMENT_SOURCES = Object.freeze(['reception', 'phone', 'referral', 'online']);

// ---------------------------------------------------------------------------------------------- queue & visits

export const VISIT_PRIORITIES = Object.freeze(['routine', 'priority', 'urgent', 'emergency']);
/** Higher is served first; ties break on arrival (queue order is computed by the server, never edited by hand). */
export const PRIORITY_RANK = Object.freeze({ routine: 0, priority: 1, urgent: 2, emergency: 3 });

export const QUEUE_STATUSES = Object.freeze([
  'waiting',
  'called',
  'in_consultation',
  'completed',
  'skipped',
  'cancelled',
]);
export const QUEUE_TRANSITIONS = Object.freeze({
  waiting: ['called', 'in_consultation', 'cancelled'],
  called: ['in_consultation', 'skipped', 'waiting', 'cancelled'],
  in_consultation: ['completed', 'cancelled'],
  skipped: ['waiting', 'cancelled'],
  completed: [],
  cancelled: [],
});
export const ACTIVE_QUEUE_STATUSES = Object.freeze(['waiting', 'called', 'in_consultation']);

export const ENCOUNTER_STATUSES = Object.freeze([
  'registered',
  'waiting',
  'in_consultation',
  'completed',
  'cancelled',
]);
export const ENCOUNTER_TRANSITIONS = Object.freeze({
  registered: ['waiting', 'cancelled'],
  waiting: ['in_consultation', 'cancelled'],
  in_consultation: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
});
export const ENCOUNTER_SOURCES = Object.freeze(['appointment', 'walk_in', 'direct']);
export const ENCOUNTER_TYPES = Object.freeze(['opd']);

// ---------------------------------------------------------------------------------------------- clinical record

export const NOTE_TYPES = Object.freeze(['progress', 'nursing', 'procedure', 'addendum']);
export const NOTE_STATUSES = Object.freeze(['draft', 'final']);

export const DIAGNOSIS_TYPES = Object.freeze(['provisional', 'confirmed']);
export const DIAGNOSIS_RANKS = Object.freeze(['primary', 'secondary']);
/** Coded terminology is introduced later; `coding` is an optional pair so existing rows stay valid. */
export const CODING_SYSTEMS = Object.freeze(['icd10', 'icd11', 'snomed', 'other']);

export const MEDICATION_ROUTES = Object.freeze([
  'oral',
  'sublingual',
  'topical',
  'inhalation',
  'nasal',
  'ophthalmic',
  'otic',
  'rectal',
  'subcutaneous',
  'intramuscular',
  'intravenous',
  'other',
]);
export const DURATION_UNITS = Object.freeze(['days', 'weeks', 'months']);
export const PRESCRIPTION_STATUSES = Object.freeze(['draft', 'issued', 'cancelled']);

export const ORDER_TYPES = Object.freeze(['lab', 'radiology', 'pharmacy', 'procedure']);
export const ORDER_PRIORITIES = Object.freeze(['routine', 'urgent', 'stat']);
/**
 * `requested` and `cancelled` are the generic states; diagnostics (Phase 4) mirrors its progress onto the linked clinical
 * order (`accepted`, `in_progress`, `completed`, `rejected`). Pharmacy and procedures extend the table when they ship.
 */
export const ORDER_STATUSES = Object.freeze([
  'requested',
  'accepted',
  'in_progress',
  'completed',
  'cancelled',
  'rejected',
]);

/**
 * Vital-sign validation ranges: PLAUSIBILITY limits that reject typing mistakes (a heart rate of 720). They are not
 * clinical reference ranges and the system never labels a value normal/abnormal (Phase 3 brief §18).
 */
export const VITAL_RANGES = Object.freeze({
  temperatureC: { min: 25, max: 45, unit: '°C', label: 'Temperature', decimals: 1 },
  heartRate: { min: 20, max: 300, unit: 'bpm', label: 'Heart rate', decimals: 0 },
  respiratoryRate: { min: 4, max: 80, unit: '/min', label: 'Respiratory rate', decimals: 0 },
  systolic: { min: 40, max: 300, unit: 'mmHg', label: 'Systolic', decimals: 0 },
  diastolic: { min: 20, max: 200, unit: 'mmHg', label: 'Diastolic', decimals: 0 },
  spo2: { min: 30, max: 100, unit: '%', label: 'SpO₂', decimals: 0 },
  heightCm: { min: 30, max: 250, unit: 'cm', label: 'Height', decimals: 1 },
  weightKg: { min: 0.3, max: 500, unit: 'kg', label: 'Weight', decimals: 1 },
  painScore: { min: 0, max: 10, unit: '/10', label: 'Pain score', decimals: 0 },
});
export const VITAL_FIELDS = Object.freeze(Object.keys(VITAL_RANGES));

/** Body mass index from the recorded height and weight; null when either is missing. */
export function computeBmi(heightCm, weightKg) {
  if (!heightCm || !weightKg) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

/** The structured sections of a consultation (ADR-0027); each is free text, bounded, and individually optional. */
export const CONSULTATION_SECTIONS = Object.freeze({
  chiefComplaint: { label: 'Chief complaint', max: 500 },
  historyOfPresentIllness: { label: 'History of present illness', max: 4000 },
  pastHistory: { label: 'Past, family & social history', max: 4000 },
  examination: { label: 'Examination', max: 4000 },
  assessment: { label: 'Assessment', max: 4000 },
  plan: { label: 'Plan', max: 4000 },
});
export const CONSULTATION_SECTION_KEYS = Object.freeze(Object.keys(CONSULTATION_SECTIONS));

// ---------------------------------------------------------------------------------------------- helpers

/** Is `from → to` a legal move in `table`? */
export const canTransition = (table, from, to) => (table[from] ?? []).includes(to);

export const WEEKDAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export const SLOT_MINUTES = Object.freeze({ min: 5, max: 120 });
export const BLOCK_KINDS = Object.freeze(['leave', 'blocked']);
