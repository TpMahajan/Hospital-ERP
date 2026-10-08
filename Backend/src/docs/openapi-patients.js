import {
  BLOOD_GROUPS,
  CONTACT_KINDS,
  DOCUMENT_CLASSIFICATIONS,
  DOB_PRECISIONS,
  PATIENT_STATUSES,
  RELATIONSHIPS,
  TIMELINE_EVENT_TYPE_CODES,
} from '@hospital-erp/shared';

/**
 * OpenAPI fragments for the patient domain (Phase 2): paths, tag names and schemas, merged into the main document.
 * Helpers are passed in from openapi.js so the two files share one style.
 */
export function buildPatientDocs({ op, ref, envelope, list, json, pathId, query, listParams }) {
  const P = 'Patients';
  const S = 'Patient self-service';
  const idParam = pathId();
  const docParam = pathId('documentId');
  const errs = (...c) => c;

  const registrationBody = json(ref('PatientRegistration'));
  const duplicateReview = 'duplicate review';

  const paths = {
    '/patients': {
      get: op({
        tag: P,
        summary: 'Search and list patients (scope-filtered, paginated)',
        description:
          'Only patients inside the caller’s authorization scope are ever considered: organization, facility and department scope are applied to the query itself. ' +
          '`q` is interpreted as a phone number, an e-mail address or name/MRN word prefixes. Lists show a masked mobile only. Merged records are excluded unless `status=merged`.',
        permission: 'patient.read',
        params: [
          ...listParams.filter((p) => p.name !== 'q'),
          query(
            'q',
            { type: 'string', maxLength: 100 },
            'Name/MRN prefix words, a phone number, or an e-mail address',
          ),
          query('status', { enum: PATIENT_STATUSES }),
          query('gender', { type: 'string' }),
          query(
            'facilityId',
            { type: 'string' },
            'Narrows within the caller’s scope; never widens it',
          ),
          query('mrn', { type: 'string' }),
          query('mobile', { type: 'string' }, 'Any format; matched on the last ten digits'),
          query('email', { type: 'string' }),
          query(
            'identifier',
            { type: 'string' },
            'Exact identifier value; requires identifierType',
          ),
          query('identifierType', { type: 'string' }),
          query('dob', { type: 'string', format: 'date' }),
          query('registeredFrom', { type: 'string', format: 'date' }),
          query('registeredTo', { type: 'string', format: 'date' }),
        ],
        ok: list('PatientListItem'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: P,
        summary: 'Register a patient',
        description:
          'Validates, runs duplicate detection, then creates the patient with a generated MRN. Possible/strong duplicates return 409 `possible_duplicate` with the candidates the caller may see, ' +
          'until the request is repeated with `duplicateReview.acknowledged` (a reason is required for strong matches). A unique identifier already held by another patient is 409 `identifier_in_use` and can never be overridden. ' +
          'The organization is derived from the (authorized) facility — it is never accepted from the client.',
        permission: 'patient.create',
        body: registrationBody,
        ok: envelope(ref('Patient')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/duplicate-check': {
      post: op({
        tag: P,
        summary: 'Dry-run duplicate detection for a registration',
        description:
          'Deterministic scoring (see docs/adr/0021). Returns matching patients the caller may see (masked), only a count + level for matches outside the caller’s scope, and hard identifier conflicts. Creates nothing.',
        permission: 'patient.create',
        body: json(ref('PatientRegistrationCheck')),
        ok: envelope(ref('DuplicateCheckResult')),
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/patients/form-options': {
      get: op({
        tag: P,
        summary: 'Controlled lists for the registration form (genders, identifier types)',
        description: 'Effective organization settings — the UI must not hard-code these lists.',
        permission: 'patient.create',
        params: [query('facilityId', { type: 'string' })],
        errors: errs(401, 403, 404, 422),
      }),
    },
    '/patients/{id}': {
      get: op({
        tag: P,
        summary: 'Patient detail',
        description:
          'Audited (`PATIENT_VIEWED`). Includes `capabilities` describing what the caller may do (UX only). Identifier values are masked unless their type is non-sensitive.',
        permission: 'patient.read',
        params: [idParam],
        ok: envelope(ref('Patient')),
        errors: errs(401, 403, 404, 422, 429),
      }),
      patch: op({
        tag: P,
        summary: 'Update demographics (name, gender, blood group, date of birth, contact)',
        description:
          'Allow-listed fields only. Age is never accepted independently of the date of birth. Audit lists the changed field names, never their values. Merged and archived patients are read-only (409).',
        permission: 'patient.update',
        params: [idParam],
        body: json(ref('PatientUpdate')),
        ok: envelope(ref('Patient')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/status': {
      post: op({
        tag: P,
        summary: 'Change lifecycle status',
        description:
          'Controlled transitions: active⇄inactive and →deceased need patient.update; archiving, restoring and correcting a deceased flag need patient.archive (covering every facility the patient is associated with) and a reason. `merged` is never client-settable.',
        permission: 'patient.update | patient.archive',
        params: [idParam],
        body: json(ref('PatientStatusChange')),
        ok: envelope(ref('Patient')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/contacts': {
      get: op({
        tag: P,
        summary: 'List emergency contacts, guardians and attendants',
        permission: 'patient.read',
        params: [idParam],
        ok: envelope({ type: 'array', items: ref('PatientContact') }),
        errors: errs(401, 403, 404),
      }),
      post: op({
        tag: P,
        summary: 'Add a contact',
        description:
          'A contact may reference another patient (`relatedPatientId`, same organization, visible to the caller). Phones are validated; at most 12 contacts.',
        permission: 'patient.update',
        params: [idParam],
        body: json(ref('PatientContactCreate')),
        ok: envelope(ref('PatientContact')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/contacts/{contactId}': {
      patch: op({
        tag: P,
        summary: 'Update or deactivate a contact',
        permission: 'patient.update',
        params: [idParam, pathId('contactId')],
        body: json({ type: 'object', additionalProperties: false, minProperties: 1 }),
        ok: envelope(ref('PatientContact')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/identifiers': {
      post: op({
        tag: P,
        summary: 'Add an identification record',
        description:
          'The type must be approved for the organization (setting `patient.identifier_types`). A value of a unique type held by another active patient is 409 `identifier_in_use`.',
        permission: 'patient.update',
        params: [idParam],
        body: json({
          type: 'object',
          required: ['type', 'value'],
          additionalProperties: false,
          properties: {
            type: { type: 'string' },
            value: { type: 'string' },
            issuer: { type: 'string' },
          },
        }),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/identifiers/{identifierId}': {
      delete: op({
        tag: P,
        summary: 'Deactivate an identification record (never erased)',
        permission: 'patient.update',
        params: [idParam, pathId('identifierId')],
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/medical-profile': {
      get: op({
        tag: P,
        summary:
          'Patient-level medical information (allergies, alerts, chronic-condition summary, emergency notes)',
        description:
          'Patient-profile data only; encounter-level clinical documentation belongs to the clinical (EMR) domain.',
        permission: 'patient.read',
        params: [idParam],
        ok: envelope(ref('MedicalProfile')),
        errors: errs(401, 403, 404),
      }),
      put: op({
        tag: P,
        summary: 'Replace the supplied sections of the medical profile',
        permission: 'patient.update',
        params: [idParam],
        body: json(ref('MedicalProfile')),
        ok: envelope(ref('MedicalProfile')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/insurance': {
      put: op({
        tag: P,
        summary: 'Replace the patient’s insurance references (≤ 5)',
        description:
          'References only; claims and pre-authorization belong to the billing/insurance phase.',
        permission: 'patient.update',
        params: [idParam],
        body: json({
          type: 'object',
          required: ['insurance'],
          additionalProperties: false,
          properties: { insurance: { type: 'array', maxItems: 5, items: { type: 'object' } } },
        }),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/facilities': {
      post: op({
        tag: P,
        summary: 'Associate the patient with another facility (and optionally department)',
        description:
          'Adds an access path. The caller must hold patient.update for the facility/department being added; the facility must belong to the patient’s organization.',
        permission: 'patient.update',
        params: [idParam],
        body: json({
          type: 'object',
          required: ['facilityId'],
          additionalProperties: false,
          properties: { facilityId: { type: 'string' }, departmentId: { type: 'string' } },
        }),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/portal-account': {
      post: op({
        tag: P,
        summary: 'Create the patient’s own login and link it to the record',
        description:
          'Needs patient.update on the patient AND user.create for the whole organization. Returns a one-time temporary password (never stored in readable form, logged or audited); the patient must change it at first sign-in.',
        permission: 'patient.update + user.create',
        params: [idParam],
        body: json({
          type: 'object',
          additionalProperties: false,
          properties: { email: { type: 'string' } },
        }),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/timeline': {
      get: op({
        tag: P,
        summary: 'Patient timeline (append-only event stream)',
        description:
          'Newest first. Only registered event types exist; a type may require an extra permission to be visible. Future modules contribute events by registering their types.',
        permission: 'patient.read',
        params: [
          idParam,
          { $ref: '#/components/parameters/Page' },
          { $ref: '#/components/parameters/Limit' },
          query('type', { enum: TIMELINE_EVENT_TYPE_CODES }),
        ],
        ok: list('TimelineEvent'),
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/patients/{id}/documents': {
      get: op({
        tag: P,
        summary: 'List a patient’s documents (metadata only)',
        permission: 'file.read',
        params: [idParam],
        ok: envelope({ type: 'array', items: ref('PatientDocument') }),
        errors: errs(401, 403, 404),
      }),
      post: op({
        tag: P,
        summary: 'Upload a patient document (the request body IS the file)',
        description:
          'Send the raw bytes with the file’s Content-Type; name and classification travel in the query string. Type, size, extension and magic bytes are verified server-side (never trusted from the client); the object key is server-generated and never returned. Profile photos: JPEG/PNG/WebP ≤ 2 MB, replacing the previous photo. Rate limited.',
        permission: 'file.upload',
        params: [
          idParam,
          query('filename', { type: 'string', maxLength: 150 }),
          query('classification', { enum: DOCUMENT_CLASSIFICATIONS, default: 'other' }),
          query('title', { type: 'string', maxLength: 150 }),
        ],
        body: {
          required: true,
          content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
        },
        ok: envelope(ref('PatientDocument')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 413, 415, 422, 429),
      }),
    },
    '/patients/{id}/documents/{documentId}/url': {
      get: op({
        tag: P,
        summary: 'Short-lived signed URL to download a document',
        description:
          'Authenticated → RBAC → patient scope → document-belongs-to-this-patient → signed URL. Audited (`PATIENT_DOCUMENT_ACCESSED`). The URL expires (see `expiresAt`); raw storage URLs and keys are never exposed.',
        permission: 'file.read',
        params: [idParam, docParam],
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/patients/{id}/documents/{documentId}': {
      delete: op({
        tag: P,
        summary: 'Remove a document from use (soft delete; the stored object is retained)',
        permission: 'file.delete',
        params: [idParam, docParam],
        body: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                properties: { reason: { type: 'string', maxLength: 300 } },
              },
            },
          },
        },
        okStatus: 204,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/photo': {
      get: op({
        tag: P,
        summary: 'Signed URL of the current profile photo',
        permission: 'file.read',
        params: [idParam],
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/patients/{id}/merge/preview': {
      post: op({
        tag: P,
        summary: 'Review a merge: both records, conflicts, fillable fields, what will move',
        description:
          'Read-only. Audited (`PATIENT_MERGE_STARTED`). Same authority as the merge itself.',
        permission: 'patient.merge',
        params: [idParam],
        body: json({
          type: 'object',
          required: ['duplicatePatientId'],
          additionalProperties: false,
          properties: { duplicatePatientId: { type: 'string' } },
        }),
        ok: envelope(ref('MergePreview')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/patients/{id}/merge': {
      post: op({
        tag: P,
        summary: 'Merge a duplicate patient INTO this (surviving) patient',
        description:
          'Needs patient.merge covering every facility of both records; same organization; both active/inactive. Confirmation requires typing the duplicate’s MRN. One transaction re-points identifiers, contacts, associations, the portal login, documents, timeline and every registered module’s references; the duplicate is kept as `merged` (never deleted) and a permanent merge record is written.',
        permission: 'patient.merge',
        params: [idParam],
        body: json(ref('MergeRequest')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/me/patient': {
      get: op({
        tag: S,
        summary: 'The authenticated patient’s own record',
        description:
          'Resolved on the server from the login (`users.patientId` ⇄ `patients.userId`); takes NO patient id. 404 when the login is not linked to a patient.',
        permission: 'self.profile.read',
        ok: envelope(ref('PatientSelf')),
        errors: errs(401, 403, 404),
      }),
    },
    '/me/patient/documents': {
      get: op({
        tag: S,
        summary: 'The authenticated patient’s own documents (metadata)',
        permission: 'self.record.read',
        ok: envelope({ type: 'array', items: ref('PatientDocument') }),
        errors: errs(401, 403, 404),
      }),
    },
    '/me/patient/documents/{documentId}/url': {
      get: op({
        tag: S,
        summary: 'Signed URL for one of the patient’s own documents',
        permission: 'self.record.read',
        params: [docParam],
        errors: errs(401, 403, 404, 422),
      }),
    },
  };

  const addr = { type: ['object', 'null'] };
  const schemas = {
    PatientName: {
      type: 'object',
      required: ['first'],
      properties: {
        first: { type: 'string' },
        middle: { type: ['string', 'null'] },
        last: { type: ['string', 'null'] },
        preferred: { type: ['string', 'null'] },
      },
    },
    PatientRegistration: {
      type: 'object',
      required: ['name', 'gender', 'contact'],
      additionalProperties: false,
      description:
        'organizationId, status, mrn, audit and merge fields are NOT accepted. Provide dateOfBirth (exact), or dobPrecision "approximate" with approximateAgeYears (or an estimated dateOfBirth), or dobPrecision "unknown". A mobile number or an emergency contact is required.',
      properties: {
        facilityId: { type: 'string' },
        departmentId: { type: 'string' },
        name: ref('PatientName'),
        gender: { type: 'string', description: 'A code from the organization’s gender options' },
        bloodGroup: { enum: BLOOD_GROUPS },
        dobPrecision: { enum: DOB_PRECISIONS },
        dateOfBirth: { type: 'string', format: 'date' },
        approximateAgeYears: { type: 'integer', minimum: 0, maximum: 150 },
        contact: {
          type: 'object',
          properties: {
            mobile: { type: ['string', 'null'] },
            alternatePhone: { type: ['string', 'null'] },
            email: { type: ['string', 'null'] },
            address: addr,
          },
        },
        identifiers: {
          type: 'array',
          maxItems: 10,
          items: { type: 'object', required: ['type', 'value'] },
        },
        contacts: { type: 'array', maxItems: 12, items: ref('PatientContactCreate') },
        insurance: { type: 'array', maxItems: 5, items: { type: 'object' } },
        duplicateReview: {
          type: 'object',
          description: `The ${duplicateReview}: acknowledged=true (+ reason; required for strong matches)`,
          properties: { acknowledged: { const: true }, reason: { type: 'string', maxLength: 300 } },
        },
      },
    },
    PatientRegistrationCheck: {
      type: 'object',
      description: 'Same as PatientRegistration without duplicateReview.',
    },
    PatientUpdate: { type: 'object', additionalProperties: false, minProperties: 1 },
    PatientStatusChange: {
      type: 'object',
      required: ['status'],
      additionalProperties: false,
      properties: {
        status: { enum: ['active', 'inactive', 'deceased', 'archived'] },
        reason: { type: 'string', maxLength: 300 },
        deceasedAt: { type: 'string', format: 'date' },
      },
    },
    Patient: {
      type: 'object',
      description:
        'Full staff view. Never contains derived keys, user links, or unmasked sensitive identifiers. `age` is computed from the date of birth (flagged approximate when the DOB is an estimate).',
      properties: {
        id: { type: 'string' },
        mrn: { type: 'string' },
        status: { enum: PATIENT_STATUSES },
        name: ref('PatientName'),
        displayName: { type: 'string' },
        gender: { type: 'string' },
        dateOfBirth: { type: ['string', 'null'] },
        dobPrecision: { enum: DOB_PRECISIONS },
        age: { type: ['object', 'null'] },
        contact: { type: 'object' },
        identifiers: { type: 'array', items: { type: 'object' } },
        contacts: { type: 'array', items: ref('PatientContact') },
        insurance: { type: 'array', items: { type: 'object' } },
        medical: ref('MedicalProfile'),
        associations: { type: 'array', items: { type: 'object' } },
        mergedIntoPatientId: { type: ['string', 'null'] },
        capabilities: { type: 'object' },
      },
    },
    PatientListItem: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        mrn: { type: 'string' },
        status: { enum: PATIENT_STATUSES },
        displayName: { type: 'string' },
        gender: { type: 'string' },
        dateOfBirth: { type: ['string', 'null'] },
        age: { type: ['object', 'null'] },
        mobileMasked: { type: ['string', 'null'] },
        facilities: { type: 'array', items: { type: 'object' } },
        lastActivityAt: { type: 'string' },
      },
    },
    PatientSelf: {
      type: 'object',
      description:
        'Identity, contact, masked identifiers, emergency contacts, insurance and medical information of the authenticated patient.',
    },
    PatientContactCreate: {
      type: 'object',
      required: ['kind', 'name', 'relationship', 'phone'],
      additionalProperties: false,
      properties: {
        kind: { enum: CONTACT_KINDS },
        name: { type: 'string' },
        relationship: { enum: RELATIONSHIPS },
        phone: { type: 'string' },
        alternatePhone: { type: ['string', 'null'] },
        address: addr,
        priority: { type: 'integer', minimum: 1, maximum: 99 },
        isLegalGuardian: { type: 'boolean' },
        relatedPatientId: { type: 'string' },
      },
    },
    PatientContact: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        kind: { enum: CONTACT_KINDS },
        name: { type: 'string' },
        relationship: { enum: RELATIONSHIPS },
        phone: { type: 'string' },
        status: { enum: ['active', 'inactive'] },
        priority: { type: 'integer' },
      },
    },
    MedicalProfile: {
      type: 'object',
      description:
        'allergies ≤ 30, alerts ≤ 20, conditions ≤ 30, emergencyNotes ≤ 1000 characters.',
      properties: {
        allergies: { type: 'array' },
        alerts: { type: 'array' },
        conditions: { type: 'array' },
        emergencyNotes: { type: ['string', 'null'] },
      },
    },
    DuplicateCheckResult: {
      type: 'object',
      properties: {
        candidates: {
          type: 'array',
          items: { type: 'object' },
          description:
            'Visible matches: id, mrn, masked contact, level (strong ≥ 75, possible ≥ 50, weak ≥ 30), score, reason codes.',
        },
        hidden: {
          type: 'object',
          description:
            '{ count, highestLevel } for matches outside the caller’s scope — never an identity.',
        },
        highestLevel: { enum: ['none', 'weak', 'possible', 'strong'] },
        identifierConflicts: { type: 'array', items: { type: 'object' } },
        blocking: { type: 'boolean' },
      },
    },
    PatientDocument: {
      type: 'object',
      description: 'Metadata only. No object key, bucket or URL.',
      properties: {
        id: { type: 'string' },
        patientId: { type: 'string' },
        filename: { type: 'string' },
        title: { type: ['string', 'null'] },
        mimeType: { type: 'string' },
        size: { type: 'integer' },
        classification: { enum: DOCUMENT_CLASSIFICATIONS },
        status: { enum: ['active', 'deleted'] },
        createdAt: { type: 'string' },
      },
    },
    TimelineEvent: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        type: { enum: TIMELINE_EVENT_TYPE_CODES },
        label: { type: 'string' },
        source: { type: 'string' },
        occurredAt: { type: 'string' },
        summary: { type: 'string' },
        ref: { type: ['object', 'null'] },
      },
    },
    MergePreview: {
      type: 'object',
      properties: {
        survivor: { type: 'object' },
        duplicate: { type: 'object' },
        conflicts: { type: 'array' },
        fillable: { type: 'array' },
        willMove: { type: 'object' },
        rules: { type: 'array' },
      },
    },
    MergeRequest: {
      type: 'object',
      required: ['duplicatePatientId', 'reason', 'confirmMrn'],
      additionalProperties: false,
      properties: {
        duplicatePatientId: { type: 'string' },
        reason: { type: 'string', minLength: 10, maxLength: 300 },
        confirmMrn: { type: 'string', description: 'The duplicate’s MRN, typed to confirm' },
        fillFields: { type: 'array', items: { type: 'string' } },
      },
    },
  };

  return { paths, schemas, tags: [P, S] };
}
