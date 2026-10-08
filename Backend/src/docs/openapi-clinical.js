import {
  APPOINTMENT_SOURCES,
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  CODING_SYSTEMS,
  DIAGNOSIS_RANKS,
  DIAGNOSIS_TYPES,
  DURATION_UNITS,
  ENCOUNTER_SOURCES,
  ENCOUNTER_STATUSES,
  MEDICATION_ROUTES,
  NOTE_STATUSES,
  NOTE_TYPES,
  ORDER_PRIORITIES,
  ORDER_STATUSES,
  ORDER_TYPES,
  PRESCRIPTION_STATUSES,
  QUEUE_STATUSES,
  VISIT_PRIORITIES,
  VITAL_FIELDS,
  WEEKDAYS,
} from '@hospital-erp/shared';

/**
 * OpenAPI fragments for Phase 3 — scheduling, appointments, OPD/queue, encounters and the clinical-record foundation, plus the
 * notification inbox and the patient's own appointments/visits. Merged into the main document (see openapi.js). Rules and
 * rationale: docs/adr/0025 … 0030.
 */
export function buildClinicalDocs({ op, ref, envelope, list, json, pathId, query }) {
  const SCH = 'Scheduling';
  const APP = 'Appointments';
  const OPD = 'OPD & queue';
  const ENC = 'Encounters';
  const CLI = 'Clinical record';
  const NOT = 'Notifications';
  const SELF = 'Patient self-service';
  const id = pathId();
  const errs = (...c) => c;
  const idParam = [id];
  const obj = envelope({ type: 'object' });
  const action = (tag, summary, permission, extra = {}) =>
    op({
      tag,
      summary,
      permission,
      params: idParam,
      ok: obj,
      errors: errs(401, 403, 404, 409, 422, 429),
      ...extra,
    });

  const placeParams = [
    query(
      'facilityId',
      { type: 'string' },
      'Required. Must be a facility the caller holds the permission in (else 404).',
    ),
    query('departmentId', { type: 'string' }),
    query('providerId', { type: 'string' }),
  ];

  const paths = {
    // ------------------------------------------------------------------ scheduling
    '/schedules': {
      get: op({
        tag: SCH,
        summary: 'List provider schedules (scope-filtered, paginated)',
        permission: 'schedule.read',
        params: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('providerId', { type: 'string' }),
          query('status', { enum: ['active', 'inactive'] }),
        ],
        ok: list('Schedule'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: SCH,
        summary: 'Create a provider’s weekly schedule at a facility department',
        description:
          'The provider is an existing staff user holding `clinical.write` at that place (never a separate doctor entity). One active schedule per provider per place; a provider cannot be scheduled in two places at the same hour (409 `schedule_overlap`). Slots are computed from the pattern — there is no slot table.',
        permission: 'schedule.manage',
        body: json(ref('ScheduleCreate')),
        ok: envelope(ref('Schedule')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/schedules/{id}': {
      get: op({
        tag: SCH,
        summary: 'Schedule detail (with a count of bookings outside the pattern)',
        permission: 'schedule.read',
        params: idParam,
        ok: envelope(ref('Schedule')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      patch: op({
        tag: SCH,
        summary: 'Change slot length, weekly pattern, validity window or notes',
        description:
          'Existing bookings are never touched; the response warns how many fall outside the new pattern.',
        permission: 'schedule.manage',
        params: idParam,
        body: json(ref('ScheduleUpdate')),
        ok: envelope(ref('Schedule')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/schedules/{id}/status': {
      post: action(SCH, 'Activate or deactivate a schedule', 'schedule.manage', {
        body: json({
          type: 'object',
          required: ['status'],
          properties: { status: { enum: ['active', 'inactive'] }, reason: { type: 'string' } },
        }),
        ok: envelope(ref('Schedule')),
      }),
    },
    '/schedules/blocks': {
      get: op({
        tag: SCH,
        summary: 'List leave / blocked periods',
        permission: 'schedule.read',
        params: [
          query('providerId', { type: 'string' }),
          query('facilityId', { type: 'string' }),
          query('from', { type: 'string', format: 'date-time' }),
          query('to', { type: 'string', format: 'date-time' }),
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
        ],
        ok: list('ScheduleBlock'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: SCH,
        summary: 'Block a provider’s time (leave or a blocked session) at one or more facilities',
        description:
          'Refused (409 `appointments_conflict`) while booked appointments fall inside the period — staff move those first.',
        permission: 'schedule.manage',
        body: json(ref('ScheduleBlockCreate')),
        ok: envelope({
          type: 'object',
          properties: { items: { type: 'array', items: ref('ScheduleBlock') } },
        }),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/schedules/blocks/{id}': {
      delete: op({
        tag: SCH,
        summary: 'Remove a block (status change; the record stays)',
        permission: 'schedule.manage',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/schedules/places': {
      get: op({
        tag: SCH,
        summary:
          'Facilities and departments the caller can work in for a given permission (for pickers)',
        description:
          'Answers from the caller’s OWN grants of the named permission — staff without `facility.read` (reception, nurses) still get their pickers. Only active places inside those grants are listed. The permission must be one of the scheduling/OPD permissions.',
        permission: 'any authenticated user',
        params: [
          query(
            'permission',
            { type: 'string' },
            'e.g. `appointment.create`, `queue.read`, `schedule.manage`',
          ),
        ],
        ok: obj,
        errors: errs(401, 422, 429),
      }),
    },
    '/schedules/providers': {
      get: op({
        tag: SCH,
        summary: 'Providers the caller may use at a facility department',
        description:
          'Active staff holding `clinical.write` at that exact place; `hasSchedule` tells booking screens who has a pattern.',
        permission: 'schedule.read',
        params: [
          query('facilityId', { type: 'string' }, 'Required'),
          query('departmentId', { type: 'string' }, 'Required'),
          query('q', { type: 'string' }),
          query('scheduledOnly', { enum: ['true', 'false'] }),
        ],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/schedules/availability': {
      get: op({
        tag: SCH,
        summary: 'Computed slots for one provider or a whole department (≤ 14 days)',
        description:
          'Each slot is `available | booked | blocked | past | closed`. This is advice for the booking screen; the server re-validates inside the booking transaction.',
        permission: 'schedule.read',
        params: [
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('providerId', { type: 'string' }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
        ],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },

    // ------------------------------------------------------------------ appointments
    '/appointments': {
      get: op({
        tag: APP,
        summary: 'List appointments (server-side filters, scope-filtered, paginated)',
        description:
          '`q` is a patient name/MRN prefix resolved through the patients’ own visibility rule. `status` is comma-separated. `from`/`to` are local calendar dates.',
        permission: 'appointment.read',
        params: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          query('sort', { enum: ['startAt', '-startAt', 'createdAt', '-createdAt'] }),
          query('q', { type: 'string' }),
          ...placeParams,
          query('patientId', { type: 'string' }),
          query('status', { type: 'string' }),
          query('type', { enum: APPOINTMENT_TYPES }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
        ],
        ok: list('Appointment'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: APP,
        summary: 'Book an appointment',
        description:
          'Takes a per-provider-day lock inside a transaction and re-validates the grid, booking window, blocks, the provider’s and the patient’s other bookings. 409 `slot_taken | slot_blocked | patient_busy`, 422 `invalid_slot | past | outside_window | no_schedule | not_a_provider`. Associates the patient with the department. Notifies the patient (in-app).',
        permission: 'appointment.create',
        body: json(ref('AppointmentBook')),
        ok: envelope(ref('Appointment')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/appointments/calendar': {
      get: op({
        tag: APP,
        summary: 'Compact appointments for a calendar grid (≤ 1000 rows; `meta.truncated`)',
        permission: 'appointment.read',
        params: [
          ...placeParams,
          query('q', { type: 'string' }),
          query('status', { type: 'string' }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
        ],
        ok: list('AppointmentCalendarItem'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/appointments/{id}': {
      get: op({
        tag: APP,
        summary: 'Appointment detail',
        description:
          'Audited (`APPOINTMENT_VIEWED`). `actions` lists what the caller may do now (UX only).',
        permission: 'appointment.read',
        params: idParam,
        ok: envelope(ref('Appointment')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      patch: op({
        tag: APP,
        summary: 'Edit type, reason or internal notes',
        description: 'Status, provider and time are never editable here — each has its own action.',
        permission: 'appointment.update',
        params: idParam,
        body: json({
          type: 'object',
          additionalProperties: false,
          properties: {
            type: { enum: APPOINTMENT_TYPES },
            reason: { type: ['string', 'null'] },
            notes: { type: ['string', 'null'] },
          },
        }),
        ok: envelope(ref('Appointment')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/appointments/{id}/confirm': {
      post: action(APP, 'Confirm (scheduled → confirmed)', 'appointment.update', {
        ok: envelope(ref('Appointment')),
      }),
    },
    '/appointments/{id}/cancel': {
      post: action(
        APP,
        'Cancel a scheduled/confirmed appointment (reason required)',
        'appointment.cancel',
        {
          body: json({
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string', minLength: 3 } },
          }),
          ok: envelope(ref('Appointment')),
        },
      ),
    },
    '/appointments/{id}/no-show': {
      post: action(
        APP,
        'Mark a missed appointment (only once its time has come)',
        'appointment.manage',
        { ok: envelope(ref('Appointment')) },
      ),
    },
    '/appointments/{id}/reschedule': {
      post: action(
        APP,
        'Move to another slot (retires this booking, creates a linked one)',
        'appointment.update',
        {
          description:
            'Atomic: the old slot is released and the new one claimed in one transaction, or neither.',
          body: json({
            type: 'object',
            required: ['startAt', 'reason'],
            properties: {
              startAt: { type: 'string', format: 'date-time' },
              providerId: { type: 'string' },
              reason: { type: 'string' },
            },
          }),
          ok: envelope(ref('Appointment')),
        },
      ),
    },
    '/appointments/{id}/check-in': {
      post: action(
        APP,
        'Check the patient in: creates the encounter and a queue token',
        'opd.checkin',
        {
          description:
            'Only on the day of the appointment. Compare-and-set on the appointment status: two simultaneous check-ins produce one visit and one 409.',
          body: json(ref('CheckIn')),
          ok: envelope(ref('VisitResult')),
          okStatus: 201,
        },
      ),
    },

    // ------------------------------------------------------------------ opd & queue
    '/opd/walk-in': {
      post: op({
        tag: OPD,
        summary: 'Register an existing patient as a walk-in',
        description:
          'The patient is referenced, never recreated. Creates an encounter and a queue token. 409 `visit_open` if the patient already has an open visit in the department, 409 `has_appointment` if a booked appointment exists today (check that in instead).',
        permission: 'opd.register',
        body: json(ref('WalkIn')),
        ok: envelope(ref('VisitResult')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/opd/queue': {
      get: op({
        tag: OPD,
        summary: 'The queue board for a facility (optionally a department / provider) on a day',
        description:
          'Server-computed service order: priority, then arrival. Includes position, wait minutes and a `delayed` flag (setting `opd.queue_delay_minutes`). Scope-filtered: a department-scoped user sees only their departments.',
        permission: 'queue.read',
        params: [
          ...placeParams,
          query(
            'includePool',
            { enum: ['true', 'false'] },
            'With providerId: also include unassigned (pool) patients',
          ),
          query('status', { type: 'string' }),
          query('date', { type: 'string', format: 'date' }),
        ],
        ok: envelope(ref('QueueBoard')),
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/opd/summary': {
      get: op({
        tag: OPD,
        summary: 'Counts of today’s appointments and queue entries by status',
        permission: 'queue.read',
        params: [...placeParams, query('date', { type: 'string', format: 'date' })],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/opd/queue/call-next': {
      post: op({
        tag: OPD,
        summary: 'Atomically call the next waiting patient for a provider',
        description:
          'Highest priority, then earliest arrival, among patients assigned to the provider or the department pool. Two callers never receive the same patient; a provider still occupied by a called/in-consultation patient gets 409 `provider_occupied`. `entry` is null when nobody is waiting.',
        permission: 'queue.manage',
        body: json({
          type: 'object',
          required: ['facilityId', 'departmentId'],
          properties: {
            facilityId: { type: 'string' },
            departmentId: { type: 'string' },
            providerId: { type: 'string' },
          },
        }),
        ok: obj,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/opd/queue/{id}/call': {
      post: action(OPD, 'Call (or call again) a specific patient', 'queue.manage'),
    },
    '/opd/queue/{id}/skip': {
      post: action(OPD, 'Skip a called patient who did not come', 'queue.manage', {
        body: json({ type: 'object', properties: { reason: { type: 'string' } } }),
      }),
    },
    '/opd/queue/{id}/requeue': {
      post: action(
        OPD,
        'Put a skipped/called patient back in line (rejoins at the back of their priority)',
        'queue.manage',
      ),
    },
    '/opd/queue/{id}/priority': {
      post: action(OPD, 'Change priority (reason required; audited)', 'queue.manage', {
        description: 'There is no way to set a position: order is always computed by the server.',
        body: json({
          type: 'object',
          required: ['priority', 'reason'],
          properties: {
            priority: { enum: VISIT_PRIORITIES },
            reason: { type: 'string', minLength: 3 },
          },
        }),
      }),
    },
    '/opd/queue/{id}/reassign': {
      post: action(
        OPD,
        'Move a waiting patient to another provider, or back to the pool (`providerId: null`)',
        'queue.manage',
        {
          body: json({
            type: 'object',
            required: ['providerId'],
            properties: { providerId: { type: ['string', 'null'] } },
          }),
        },
      ),
    },
    '/opd/queue/{id}/cancel': {
      post: action(
        OPD,
        'Cancel a visit that has not started (cancels the encounter and appointment too)',
        'queue.manage',
        {
          body: json({
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string', minLength: 3 } },
          }),
          ok: envelope(ref('VisitResult')),
        },
      ),
    },

    // ------------------------------------------------------------------ encounters
    '/encounters': {
      get: op({
        tag: ENC,
        summary: 'List encounters (operational data only; scope-filtered, paginated)',
        permission: 'encounter.read',
        params: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          query('sort', { enum: ['registeredAt', '-registeredAt'] }),
          query('q', { type: 'string' }),
          ...placeParams,
          query('patientId', { type: 'string' }),
          query('status', { type: 'string' }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
        ],
        ok: list('Encounter'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: ENC,
        summary:
          'A clinician opens a visit for the patient in front of them (already in consultation)',
        description:
          'Source `direct`. The caller must be a provider at the place and have no other consultation in progress (409 `provider_busy`).',
        permission: 'encounter.create',
        body: json(ref('WalkIn')),
        ok: envelope(ref('VisitResult')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}': {
      get: op({
        tag: ENC,
        summary: 'Encounter detail (never includes clinical content)',
        description:
          'Audited (`ENCOUNTER_VIEWED`). `permissions` states which clinical sub-resources the caller may open (UX only).',
        permission: 'encounter.read',
        params: idParam,
        ok: envelope(ref('Encounter')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      patch: op({
        tag: ENC,
        summary: 'Edit reason for visit and payer metadata',
        permission: 'encounter.update',
        params: idParam,
        body: json({
          type: 'object',
          additionalProperties: false,
          properties: { reason: { type: ['string', 'null'] }, payer: { type: 'object' } },
        }),
        ok: envelope(ref('Encounter')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/start': {
      post: action(
        ENC,
        'Start the consultation (queue + encounter + appointment move together)',
        'encounter.update',
        {
          description:
            'The caller becomes the treating provider (claiming a pool patient). 409 `assigned_elsewhere`, `provider_busy`, or an invalid transition.',
          ok: envelope(ref('VisitResult')),
        },
      ),
    },
    '/encounters/{id}/complete': {
      post: action(ENC, 'Complete the visit', 'encounter.complete', {
        description:
          'Assigned provider only. Requires something documented (409 `incomplete_documentation`); a draft prescription with medications blocks completion unless `discardDrafts` is true (409 `draft_prescription`). Clinical content is frozen afterwards.',
        body: json({
          type: 'object',
          additionalProperties: false,
          properties: { discardDrafts: { type: 'boolean' } },
        }),
        ok: envelope(ref('VisitResult')),
      }),
    },
    '/encounters/{id}/cancel': {
      post: action(
        ENC,
        'Cancel a waiting or in-consultation visit (reason required)',
        'encounter.update',
        {
          body: json({
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string', minLength: 3 } },
          }),
          ok: envelope(ref('VisitResult')),
        },
      ),
    },
    '/encounters/{id}/consultation': {
      get: op({
        tag: CLI,
        summary: 'The structured consultation (clinical content)',
        permission: 'clinical.read',
        params: idParam,
        ok: envelope(ref('Consultation')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      put: op({
        tag: CLI,
        summary: 'Save or autosave consultation sections (revision-checked)',
        description:
          'Compare-and-set on `revision`: a save based on an older revision is refused with 409 `stale_revision` and nothing changes. Only the assigned provider, only while in consultation. Sections not mentioned are untouched; an empty string clears one. Audit names the sections, never the text.',
        permission: 'clinical.write',
        params: idParam,
        body: json(ref('ConsultationSave')),
        ok: envelope(ref('Consultation')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/vitals': {
      get: op({
        tag: CLI,
        summary: 'Vitals sets recorded for this visit',
        permission: 'vitals.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
      post: op({
        tag: CLI,
        summary: 'Record a vitals set (waiting or in consultation)',
        description: `Validated against plausibility ranges (${VITAL_FIELDS.join(', ')}); BMI computed from height and weight. Never interpreted as normal/abnormal.`,
        permission: 'vitals.write',
        params: idParam,
        body: json(ref('VitalsRecord')),
        ok: envelope(ref('Vitals')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/diagnoses': {
      get: op({
        tag: CLI,
        summary: 'Diagnoses for this visit',
        permission: 'diagnosis.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
      post: op({
        tag: CLI,
        summary: 'Record a diagnosis (assigned provider, during the consultation)',
        description: 'At most one active primary per visit (409 `primary_exists`).',
        permission: 'diagnosis.write',
        params: idParam,
        body: json(ref('DiagnosisCreate')),
        ok: envelope(ref('Diagnosis')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/notes': {
      get: op({
        tag: CLI,
        summary: 'Clinical notes for this visit (drafts only for their author)',
        permission: 'clinical.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
      post: op({
        tag: CLI,
        summary:
          'Create a note (draft, or final with `finalize`); addenda are final and allowed after completion',
        permission: 'clinical.write',
        params: idParam,
        body: json(ref('NoteCreate')),
        ok: envelope(ref('ClinicalNote')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/prescriptions': {
      get: op({
        tag: CLI,
        summary: 'Prescriptions for this visit',
        permission: 'prescription.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
      post: op({
        tag: CLI,
        summary: 'Create the draft prescription (one draft per visit)',
        description: '409 `draft_exists` (with the existing id) on a repeat or race.',
        permission: 'prescription.write',
        params: idParam,
        body: json(ref('PrescriptionDraft')),
        ok: envelope(ref('Prescription')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/encounters/{id}/orders': {
      get: op({
        tag: CLI,
        summary: 'Clinical orders for this visit',
        permission: 'clinical.order.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
      post: op({
        tag: CLI,
        summary: 'Request a clinical order (lab, radiology, pharmacy, procedure) — foundation only',
        permission: 'clinical.order.create',
        params: idParam,
        body: json(ref('OrderCreate')),
        ok: envelope(ref('ClinicalOrder')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },

    // ------------------------------------------------------------------ clinical records by id
    '/clinical/patients/{patientId}/summary': {
      get: op({
        tag: CLI,
        summary:
          'A patient’s clinical overview (visits, vitals trend, diagnoses, prescriptions, orders)',
        description:
          'Each section appears only if the caller holds its own permission (otherwise `null`). 404 unless the caller can see the patient record or one of their encounters.',
        permission: 'encounter.read',
        params: [pathId('patientId')],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/clinical/patients/{patientId}/vitals': {
      get: op({
        tag: CLI,
        summary: 'A patient’s recent vitals across visits (oldest first), scope-filtered',
        permission: 'vitals.read',
        params: [pathId('patientId'), query('limit', { type: 'integer', maximum: 60 })],
        ok: obj,
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/clinical/vitals/{id}/void': {
      post: action(
        CLI,
        'Mark a vitals set as entered in error (reason required; the values stay on record)',
        'vitals.write',
        {
          body: json({
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string' } },
          }),
          ok: envelope(ref('Vitals')),
        },
      ),
    },
    '/clinical/diagnoses/{id}': {
      patch: action(CLI, 'Change a diagnosis during the consultation', 'diagnosis.write', {
        body: json({
          type: 'object',
          additionalProperties: false,
          properties: {
            text: { type: 'string' },
            type: { enum: DIAGNOSIS_TYPES },
            rank: { enum: DIAGNOSIS_RANKS },
            coding: { type: ['object', 'null'] },
            notes: { type: ['string', 'null'] },
          },
        }),
        ok: envelope(ref('Diagnosis')),
      }),
    },
    '/clinical/diagnoses/{id}/void': {
      post: action(
        CLI,
        'Mark a diagnosis as entered in error (reason required; also after completion)',
        'diagnosis.write',
        {
          body: json({
            type: 'object',
            required: ['reason'],
            properties: { reason: { type: 'string' } },
          }),
          ok: envelope(ref('Diagnosis')),
        },
      ),
    },
    '/clinical/notes/{id}': {
      patch: action(CLI, 'Edit a DRAFT note (author only, revision-checked)', 'clinical.write', {
        body: json({
          type: 'object',
          required: ['revision'],
          properties: {
            revision: { type: 'integer' },
            title: { type: 'string' },
            content: { type: 'string' },
          },
        }),
        ok: envelope(ref('ClinicalNote')),
      }),
    },
    '/clinical/notes/{id}/finalize': {
      post: action(CLI, 'Sign a draft note — it becomes read-only', 'clinical.write', {
        body: json({
          type: 'object',
          required: ['revision'],
          properties: { revision: { type: 'integer' } },
        }),
        ok: envelope(ref('ClinicalNote')),
      }),
    },
    '/clinical/notes/{id}/amend': {
      post: action(
        CLI,
        'Amend a final note: reason required, the replaced text is kept in the trail',
        'clinical.write',
        {
          body: json({
            type: 'object',
            required: ['revision', 'content', 'reason'],
            properties: {
              revision: { type: 'integer' },
              content: { type: 'string' },
              reason: { type: 'string' },
            },
          }),
          ok: envelope(ref('ClinicalNote')),
        },
      ),
    },
    '/clinical/prescriptions/{id}': {
      get: op({
        tag: CLI,
        summary: 'Prescription detail with patient identity and facility (for printing)',
        permission: 'prescription.read',
        params: idParam,
        ok: envelope(ref('Prescription')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      patch: action(
        CLI,
        'Replace the items/notes of a DRAFT prescription (revision-checked)',
        'prescription.write',
        {
          body: json({
            type: 'object',
            required: ['revision'],
            properties: {
              revision: { type: 'integer' },
              notes: { type: 'string' },
              items: { type: 'array', items: ref('PrescriptionItem') },
            },
          }),
          ok: envelope(ref('Prescription')),
        },
      ),
    },
    '/clinical/prescriptions/{id}/issue': {
      post: action(CLI, 'Issue a draft prescription — it becomes immutable', 'prescription.write', {
        body: json({
          type: 'object',
          required: ['revision'],
          properties: { revision: { type: 'integer' } },
        }),
        ok: envelope(ref('Prescription')),
      }),
    },
    '/clinical/prescriptions/{id}/cancel': {
      post: action(
        CLI,
        'Discard a draft or cancel an issued prescription (reason required when issued)',
        'prescription.write',
        {
          body: json({ type: 'object', properties: { reason: { type: 'string' } } }),
          ok: envelope(ref('Prescription')),
        },
      ),
    },
    '/clinical/orders/{id}/cancel': {
      post: action(CLI, 'Cancel a requested order (orderer only)', 'clinical.order.cancel', {
        body: json({
          type: 'object',
          required: ['reason'],
          properties: { reason: { type: 'string' } },
        }),
        ok: envelope(ref('ClinicalOrder')),
      }),
    },

    // ------------------------------------------------------------------ notifications
    '/notifications': {
      get: op({
        tag: NOT,
        summary: 'The caller’s own notification inbox',
        description:
          'No route takes a user id: you only ever read your own. `meta.unread` is the unread count.',
        permission: 'notification.read',
        params: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          query('unreadOnly', { enum: ['true', 'false'] }),
        ],
        ok: list('Notification'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/notifications/read-all': {
      post: op({
        tag: NOT,
        summary: 'Mark every notification as read',
        permission: 'notification.read',
        ok: obj,
        errors: errs(401, 403),
      }),
    },
    '/notifications/{id}/read': {
      post: op({
        tag: NOT,
        summary: 'Mark one notification as read',
        permission: 'notification.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 422),
      }),
    },

    // ------------------------------------------------------------------ patient self-service
    '/me/appointments': {
      get: op({
        tag: SELF,
        summary: 'The signed-in patient’s own appointments (`scope=upcoming|history`)',
        description:
          'The patient is resolved from the login; no id is accepted. Narrow shape: no internal notes, staff ids, history or cancellation comment.',
        permission: 'self.appointment.read',
        params: [
          query('scope', { enum: ['upcoming', 'history'] }),
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
        ],
        ok: list('SelfAppointment'),
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/me/appointments/{id}': {
      get: op({
        tag: SELF,
        summary: 'One of the signed-in patient’s own appointments (404 for anyone else’s)',
        permission: 'self.appointment.read',
        params: idParam,
        ok: envelope(ref('SelfAppointment')),
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/me/visits': {
      get: op({
        tag: SELF,
        summary:
          'The signed-in patient’s completed / in-progress visits (when, where, with whom — no clinical content)',
        permission: 'self.record.read',
        params: [
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
        ],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
  };

  const strictObj = (properties, required) => ({
    type: 'object',
    additionalProperties: false,
    ...(required ? { required } : {}),
    properties,
  });
  const str = { type: 'string' };
  const instant = { type: 'string', format: 'date-time' };
  const payer = {
    type: 'object',
    properties: { kind: { enum: ['self', 'insurance', 'corporate', 'other'] }, reference: str },
  };

  const schemas = {
    Schedule: {
      type: 'object',
      properties: {
        id: str,
        facilityId: str,
        departmentId: str,
        providerId: str,
        provider: { type: ['object', 'null'] },
        slotMinutes: { type: 'integer' },
        weekly: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              day: { enum: WEEKDAYS },
              ranges: {
                type: 'array',
                items: { type: 'object', properties: { start: str, end: str } },
              },
            },
          },
        },
        validFrom: { type: ['string', 'null'] },
        validTo: { type: ['string', 'null'] },
        status: { enum: ['active', 'inactive'] },
      },
    },
    ScheduleCreate: strictObj(
      {
        facilityId: str,
        departmentId: str,
        providerId: str,
        slotMinutes: { type: 'integer', minimum: 5, maximum: 120 },
        weekly: { type: 'array', items: { type: 'object' } },
        validFrom: { type: 'string', format: 'date' },
        validTo: { type: 'string', format: 'date' },
        notes: str,
      },
      ['facilityId', 'departmentId', 'providerId', 'slotMinutes', 'weekly'],
    ),
    ScheduleUpdate: strictObj({
      slotMinutes: { type: 'integer' },
      weekly: { type: 'array', items: { type: 'object' } },
      validFrom: { type: ['string', 'null'] },
      validTo: { type: ['string', 'null'] },
      notes: { type: ['string', 'null'] },
    }),
    ScheduleBlock: {
      type: 'object',
      properties: {
        id: str,
        providerId: str,
        facilityId: str,
        kind: { enum: ['leave', 'blocked'] },
        startAt: instant,
        endAt: instant,
        reason: { type: ['string', 'null'] },
        status: { enum: ['active', 'removed'] },
      },
    },
    ScheduleBlockCreate: strictObj(
      {
        providerId: str,
        facilityIds: { type: 'array', items: str },
        kind: { enum: ['leave', 'blocked'] },
        startAt: instant,
        endAt: instant,
        reason: str,
      },
      ['providerId', 'facilityIds', 'kind', 'startAt', 'endAt'],
    ),
    Appointment: {
      type: 'object',
      properties: {
        id: str,
        number: str,
        status: { enum: APPOINTMENT_STATUSES },
        type: { enum: APPOINTMENT_TYPES },
        source: { enum: APPOINTMENT_SOURCES },
        startAt: instant,
        endAt: instant,
        localDate: str,
        startTime: str,
        patient: { type: 'object' },
        provider: { type: 'object' },
        facility: { type: 'object' },
        department: { type: 'object' },
        encounter: { type: ['object', 'null'] },
        actions: { type: 'array', items: str },
        history: { type: 'array', items: { type: 'object' } },
      },
    },
    AppointmentCalendarItem: {
      type: 'object',
      properties: {
        id: str,
        number: str,
        status: { enum: APPOINTMENT_STATUSES },
        startAt: instant,
        endAt: instant,
        patient: { type: 'object', properties: { id: str, displayName: str, mrn: str } },
        provider: { type: 'object' },
        departmentId: str,
      },
    },
    AppointmentBook: strictObj(
      {
        patientId: str,
        facilityId: str,
        departmentId: str,
        providerId: str,
        startAt: instant,
        type: { enum: APPOINTMENT_TYPES },
        source: { enum: APPOINTMENT_SOURCES },
        reason: { type: 'string', maxLength: 300 },
        notes: {
          type: 'string',
          maxLength: 1000,
          description: 'Internal; never shown to the patient',
        },
      },
      ['patientId', 'facilityId', 'departmentId', 'providerId', 'startAt'],
    ),
    SelfAppointment: {
      type: 'object',
      description: 'What the patient sees. No internal notes, no staff ids, no history.',
      properties: {
        id: str,
        number: str,
        status: { enum: APPOINTMENT_STATUSES },
        type: { enum: APPOINTMENT_TYPES },
        startAt: instant,
        endAt: instant,
        reason: { type: ['string', 'null'] },
        provider: { type: ['object', 'null'] },
        department: { type: 'object' },
        facility: { type: 'object' },
        cancelledBy: { enum: ['patient', 'hospital', null] },
      },
    },
    CheckIn: strictObj({ reason: str, priority: { enum: VISIT_PRIORITIES }, payer }),
    WalkIn: strictObj(
      {
        patientId: str,
        facilityId: str,
        departmentId: str,
        providerId: str,
        reason: str,
        priority: { enum: VISIT_PRIORITIES },
        payer,
      },
      ['patientId', 'facilityId', 'departmentId'],
    ),
    VisitResult: {
      type: 'object',
      properties: {
        encounter: ref('Encounter'),
        queue: ref('QueueEntry'),
        appointmentId: { type: ['string', 'null'] },
      },
    },
    QueueEntry: {
      type: 'object',
      properties: {
        id: str,
        tokenNumber: { type: 'integer' },
        tokenLabel: str,
        status: { enum: QUEUE_STATUSES },
        priority: { enum: VISIT_PRIORITIES },
        patient: { type: 'object' },
        provider: { type: ['object', 'null'] },
        encounter: { type: 'object' },
        appointment: { type: ['object', 'null'] },
        reason: { type: ['string', 'null'] },
        position: { type: ['integer', 'null'] },
        waitMinutes: { type: ['integer', 'null'] },
        delayed: { type: 'boolean' },
        actions: { type: 'array', items: str },
      },
    },
    QueueBoard: {
      type: 'object',
      properties: {
        date: str,
        timezone: str,
        delayMinutes: { type: 'integer' },
        counts: { type: 'object' },
        items: { type: 'array', items: ref('QueueEntry') },
      },
    },
    Encounter: {
      type: 'object',
      description: 'Operational data only; clinical content lives behind its own permissions.',
      properties: {
        id: str,
        number: str,
        status: { enum: ENCOUNTER_STATUSES },
        source: { enum: ENCOUNTER_SOURCES },
        priority: { enum: VISIT_PRIORITIES },
        reason: { type: ['string', 'null'] },
        patient: { type: 'object' },
        provider: { type: ['object', 'null'] },
        facility: { type: 'object' },
        department: { type: 'object' },
        appointment: { type: ['object', 'null'] },
        queue: { type: ['object', 'null'] },
        payer,
        actions: { type: 'array', items: str },
        permissions: { type: 'object' },
      },
    },
    Consultation: {
      type: 'object',
      properties: {
        encounterId: str,
        status: { enum: ENCOUNTER_STATUSES },
        revision: { type: 'integer' },
        sections: { type: 'object' },
        followUp: { type: 'object' },
        editable: { type: 'boolean' },
      },
    },
    ConsultationSave: strictObj(
      {
        revision: { type: 'integer', minimum: 0 },
        autosave: { type: 'boolean' },
        sections: { type: 'object' },
        followUp: { type: 'object' },
      },
      ['revision'],
    ),
    Vitals: {
      type: 'object',
      properties: {
        id: str,
        recordedAt: instant,
        recordedBy: { type: 'object' },
        ...Object.fromEntries(VITAL_FIELDS.map((f) => [f, { type: ['number', 'null'] }])),
        bmi: { type: ['number', 'null'] },
        status: { enum: ['active', 'entered_in_error'] },
      },
    },
    VitalsRecord: strictObj({
      ...Object.fromEntries(VITAL_FIELDS.map((f) => [f, { type: 'number' }])),
      note: str,
    }),
    Diagnosis: {
      type: 'object',
      properties: {
        id: str,
        text: str,
        type: { enum: DIAGNOSIS_TYPES },
        rank: { enum: DIAGNOSIS_RANKS },
        coding: {
          type: ['object', 'null'],
          properties: { system: { enum: CODING_SYSTEMS }, code: str },
        },
        status: { enum: ['active', 'entered_in_error'] },
      },
    },
    DiagnosisCreate: strictObj(
      {
        text: { type: 'string', minLength: 2, maxLength: 300 },
        type: { enum: DIAGNOSIS_TYPES },
        rank: { enum: DIAGNOSIS_RANKS },
        coding: { type: 'object' },
        notes: str,
      },
      ['text'],
    ),
    ClinicalNote: {
      type: 'object',
      properties: {
        id: str,
        type: { enum: NOTE_TYPES },
        status: { enum: NOTE_STATUSES },
        revision: { type: 'integer' },
        content: str,
        amendments: { type: 'array', items: { type: 'object' } },
      },
    },
    NoteCreate: strictObj(
      {
        type: { enum: ['progress', 'procedure', 'addendum'] },
        title: str,
        content: str,
        finalize: { type: 'boolean' },
      },
      ['type', 'content'],
    ),
    PrescriptionItem: strictObj(
      {
        medicationName: str,
        dosage: str,
        route: { enum: MEDICATION_ROUTES },
        frequency: str,
        duration: {
          type: 'object',
          properties: { value: { type: 'integer' }, unit: { enum: DURATION_UNITS } },
        },
        quantity: { type: 'integer' },
        instructions: str,
      },
      ['medicationName', 'dosage', 'frequency'],
    ),
    Prescription: {
      type: 'object',
      properties: {
        id: str,
        number: str,
        status: { enum: PRESCRIPTION_STATUSES },
        revision: { type: 'integer' },
        items: { type: 'array', items: ref('PrescriptionItem') },
      },
    },
    PrescriptionDraft: strictObj({
      notes: str,
      items: { type: 'array', items: ref('PrescriptionItem'), maxItems: 30 },
    }),
    ClinicalOrder: {
      type: 'object',
      properties: {
        id: str,
        number: str,
        type: { enum: ORDER_TYPES },
        priority: { enum: ORDER_PRIORITIES },
        status: { enum: ORDER_STATUSES },
        description: str,
      },
    },
    OrderCreate: strictObj(
      {
        type: { enum: ORDER_TYPES },
        description: str,
        priority: { enum: ORDER_PRIORITIES },
        clinicalNotes: str,
        catalogCode: str,
      },
      ['type', 'description'],
    ),
    Notification: {
      type: 'object',
      properties: {
        id: str,
        type: str,
        title: str,
        body: str,
        read: { type: 'boolean' },
        createdAt: instant,
      },
    },
  };

  return { paths, schemas, tags: [SCH, APP, OPD, ENC, CLI, NOT] };
}
