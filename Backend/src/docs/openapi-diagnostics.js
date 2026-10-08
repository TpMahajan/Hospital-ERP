import {
  DIAGNOSTIC_LOOKUP_KINDS,
  DIAGNOSTIC_PRIORITIES,
  DIAGNOSTIC_TYPES,
  DX_ITEM_STATUSES,
  DX_ORDER_STATUSES,
  LAB_RESULT_STATUSES,
  LATERALITIES,
  REPORT_STATUSES,
  RESULT_FLAG_CODES,
  RESULT_VALUE_TYPES,
  REVIEW_SUBJECT_TYPES,
  SPECIMEN_STATUSES,
  STUDY_STATUSES,
} from '@hospital-erp/shared';

/**
 * OpenAPI fragments for Phase 4 — diagnostics: the investigation catalog, diagnostic orders, laboratory (specimens, results,
 * verification, amendment, reports), radiology (scheduling, studies, reporting), doctor review, attachments and the patient's
 * own diagnostics. Merged into the main document (see openapi.js). Rules and rationale: docs/adr/0032 … 0036.
 */
export function buildDiagnosticsDocs({ op, ref, envelope, list, json, pathId, query }) {
  const CAT = 'Diagnostic catalog';
  const DXO = 'Diagnostic orders';
  const LAB = 'Laboratory';
  const RAD = 'Radiology';
  const SELF = 'Patient self-service';
  const errs = (...c) => c;
  const id = pathId();
  const itemId = pathId('itemId');
  const idParam = [id];
  const itemParams = [id, itemId];
  const page = [
    { $ref: '#/components/parameters/Page' },
    { $ref: '#/components/parameters/Limit' },
  ];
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
  const reasonBody = json(ref('ReasonBody'));
  const str = { type: 'string' };
  const instant = { type: 'string', format: 'date-time' };
  const strictObj = (properties, required) => ({
    type: 'object',
    additionalProperties: false,
    ...(required ? { required } : {}),
    properties,
  });

  const orderFilters = [
    query('facilityId', { type: 'string' }),
    query('departmentId', { type: 'string' }),
    query('patientId', { type: 'string' }),
    query('providerId', { type: 'string' }),
    query('investigationId', { type: 'string' }),
    query('priority', { enum: DIAGNOSTIC_PRIORITIES }),
    query('status', { type: 'string' }, 'Comma list of order statuses'),
    query('from', { type: 'string', format: 'date' }),
    query('to', { type: 'string', format: 'date' }),
    query('q', { type: 'string' }, 'Order number, accession number, MRN or patient name'),
  ];

  const paths = {
    // ------------------------------------------------------------------ lookups & catalog
    '/diagnostics/lookups': {
      get: op({
        tag: CAT,
        summary: 'Specimen types, rejection reasons and imaging modalities (configurable)',
        description:
          'Seeded with defaults per organization on first use. `organizationId` is required only for platform operators.',
        permission: 'diagnostic.catalog.read',
        params: [
          query('kind', { enum: DIAGNOSTIC_LOOKUP_KINDS }),
          query('includeInactive', { enum: ['true', 'false'] }),
          query('organizationId', { type: 'string' }),
        ],
        ok: envelope({ type: 'array', items: ref('DiagnosticLookup') }),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/diagnostics/lookups/{kind}/{code}': {
      put: op({
        tag: CAT,
        summary: 'Add, rename, reorder or retire a lookup entry',
        permission: 'diagnostic.catalog.manage',
        params: [
          { name: 'kind', in: 'path', required: true, schema: { enum: DIAGNOSTIC_LOOKUP_KINDS } },
          { name: 'code', in: 'path', required: true, schema: { type: 'string' } },
        ],
        body: json(ref('LookupUpsert')),
        ok: envelope(ref('DiagnosticLookup')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/catalog': {
      get: op({
        tag: CAT,
        summary: 'Search the investigation catalog',
        description:
          'Callers who cannot manage the catalog see only active entries. `facilityId` filters to entries offered there.',
        permission: 'diagnostic.catalog.read',
        params: [
          ...page,
          query('type', { enum: DIAGNOSTIC_TYPES }),
          query('status', { enum: ['active', 'inactive'] }),
          query('category', { type: 'string' }),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('q', { type: 'string' }),
          query('sort', { type: 'string' }),
        ],
        ok: list('CatalogItem'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: CAT,
        summary: 'Create an investigation',
        description:
          'Organization-level master data; needs an organization-level `diagnostic.catalog.manage` grant.',
        permission: 'diagnostic.catalog.manage',
        body: json(ref('CatalogCreate')),
        ok: envelope(ref('CatalogItem')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/catalog/{id}': {
      get: op({
        tag: CAT,
        summary: 'Investigation detail (with result parameters)',
        permission: 'diagnostic.catalog.read',
        params: idParam,
        ok: envelope(ref('CatalogItem')),
        errors: errs(401, 403, 404, 429),
      }),
      patch: op({
        tag: CAT,
        summary: 'Edit an investigation (code and type are immutable)',
        description:
          'Orders already placed keep the definition they were placed with (it is snapshotted).',
        permission: 'diagnostic.catalog.manage',
        params: idParam,
        body: json(ref('CatalogUpdate')),
        ok: envelope(ref('CatalogItem')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/catalog/{id}/activate': {
      post: action(CAT, 'Activate an investigation', 'diagnostic.catalog.manage', {
        body: json(ref('StatusReason')),
        ok: envelope(ref('CatalogItem')),
      }),
    },
    '/diagnostics/catalog/{id}/deactivate': {
      post: action(
        CAT,
        'Retire an investigation (old orders keep it)',
        'diagnostic.catalog.manage',
        { body: json(ref('StatusReason')), ok: envelope(ref('CatalogItem')) },
      ),
    },

    // ------------------------------------------------------------------ orders (ordering side)
    '/diagnostics/orders': {
      get: op({
        tag: DXO,
        summary: 'Diagnostic orders in the caller’s ordering scope',
        permission: 'diagnostic.order.read',
        params: [
          ...page,
          query('type', { enum: DIAGNOSTIC_TYPES }),
          query('mine', { enum: ['true', 'false'] }),
          query('sort', { type: 'string' }),
          ...orderFilters,
        ],
        ok: list('DiagnosticOrder'),
        errors: errs(401, 403, 422, 429),
      }),
      post: op({
        tag: DXO,
        summary: 'Place a laboratory or radiology order for an open consultation',
        description:
          'Only the visit’s assigned provider, during the consultation. Items come from the catalog and must be offered at the facility and performed in ONE department (else 422 `mixed_performing_departments` — order them separately). Creates the linked generic clinical order and a timeline event.',
        permission: 'diagnostic.order.create',
        body: json(ref('OrderPlace')),
        ok: envelope(ref('DiagnosticOrder')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/orders/{id}': {
      get: op({
        tag: DXO,
        summary:
          'Order detail with items, attachments and — if the caller may see them — verified results / reports',
        description:
          'Visible through either authorization side: `diagnostic.order.read` at the ordering department, or `lab.read` / `radiology.read` at the performing department. `contentVisibility` says whether results are `none`, `verified` only or `all`. Audited (DIAGNOSTIC_ORDER_VIEWED).',
        permission: 'diagnostic.order.read or lab.read or radiology.read',
        params: idParam,
        ok: envelope(ref('DiagnosticOrderDetail')),
        errors: errs(401, 403, 404, 429),
      }),
      patch: op({
        tag: DXO,
        summary: 'Change priority or clinical indication while the order is still waiting',
        permission: 'diagnostic.order.update',
        params: idParam,
        body: json(ref('OrderUpdate')),
        ok: envelope(ref('DiagnosticOrder')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/orders/{id}/cancel': {
      post: action(
        DXO,
        'Cancel an order whose work has not started (orderer only)',
        'diagnostic.order.cancel',
        { body: reasonBody, ok: envelope(ref('DiagnosticOrder')) },
      ),
    },
    '/diagnostics/orders/{id}/attachments': {
      get: op({
        tag: DXO,
        summary: 'Attachments of an order',
        permission: 'diagnostic.order.read or lab.read or radiology.read',
        params: idParam,
        ok: envelope({ type: 'array', items: ref('DiagnosticAttachment') }),
        errors: errs(401, 403, 404, 429),
      }),
      post: op({
        tag: DXO,
        summary:
          'Upload an attachment (raw request body; metadata in MongoDB, bytes in private object storage)',
        description:
          'Send the file as the request body with its own Content-Type; `filename` is a query parameter. Type, size and magic bytes are verified. `patientVisible=true` needs the verify permission and is shown to the patient only once results are released.',
        permission: 'lab.result.write or radiology.report.write',
        params: [
          id,
          query('filename', { type: 'string' }),
          query('itemId', { type: 'string' }),
          query('title', { type: 'string' }),
          query('patientVisible', { enum: ['true', 'false'] }),
        ],
        body: {
          required: true,
          content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
        },
        ok: envelope(ref('DiagnosticAttachment')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 413, 415, 422, 429),
      }),
    },
    '/diagnostics/orders/{id}/attachments/{attachmentId}/url': {
      get: op({
        tag: DXO,
        summary: 'Short-lived signed URL for an attachment (audited)',
        permission: 'diagnostic.order.read or lab.read or radiology.read',
        params: [id, pathId('attachmentId')],
        ok: envelope(ref('SignedUrl')),
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/diagnostics/orders/{id}/attachments/{attachmentId}': {
      delete: op({
        tag: DXO,
        summary: 'Remove an attachment (soft delete with a reason; the uploader or a verifier)',
        permission:
          'lab.result.write or radiology.report.write or lab.result.verify or radiology.report.verify',
        params: [id, pathId('attachmentId')],
        body: reasonBody,
        okStatus: 204,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },

    // ------------------------------------------------------------------ doctor: results & review
    '/diagnostics/results': {
      get: op({
        tag: DXO,
        summary:
          'The doctor’s diagnostics inbox: pending, ready for review, abnormal or reviewed investigations',
        permission: 'diagnostic.order.read or diagnostic.result.read',
        params: [
          ...page,
          query('view', { enum: ['pending', 'ready', 'abnormal', 'reviewed'] }),
          query('type', { enum: DIAGNOSTIC_TYPES }),
          query('mine', { enum: ['true', 'false'] }),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('patientId', { type: 'string' }),
          query('sort', { type: 'string' }),
        ],
        ok: list('InboxRow'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/diagnostics/results/summary': {
      get: op({
        tag: DXO,
        summary:
          'Counts for the doctor’s diagnostics tiles (pending, awaiting review, abnormal, critical, reviewed in 24 h)',
        permission: 'diagnostic.order.read or diagnostic.result.read',
        params: [
          query('mine', { enum: ['true', 'false'] }),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
        ],
        ok: obj,
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/diagnostics/reviews': {
      post: op({
        tag: DXO,
        summary:
          'Acknowledge (review) a verified laboratory result or radiology report at its current version',
        description:
          'Idempotent per clinician and version. An amendment raises the version, so the result needs a new review.',
        permission: 'diagnostic.result.review',
        body: json(ref('ReviewCreate')),
        ok: obj,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/diagnostics/patients/{patientId}': {
      get: op({
        tag: DXO,
        summary: 'A patient’s diagnostics: orders, history and counts (staff view, scope-filtered)',
        permission: 'diagnostic.order.read',
        params: [pathId('patientId'), ...page, query('type', { enum: DIAGNOSTIC_TYPES })],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },

    // ------------------------------------------------------------------ laboratory
    '/laboratory/dashboard': {
      get: op({
        tag: LAB,
        summary: 'Laboratory dashboard: counts and the "needs action" queues for a facility',
        permission: 'lab.read',
        params: [query('facilityId', { type: 'string' }, 'Required')],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/laboratory/orders': {
      get: op({
        tag: LAB,
        summary: 'Laboratory worklist: orders in the caller’s PERFORMING scope (urgent first)',
        permission: 'lab.read',
        params: [...page, query('sort', { type: 'string' }), ...orderFilters],
        ok: list('DiagnosticOrder'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/laboratory/orders/{id}': {
      get: op({
        tag: LAB,
        summary: 'Laboratory order detail',
        permission: 'lab.read',
        params: idParam,
        ok: envelope(ref('DiagnosticOrderDetail')),
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/laboratory/orders/{id}/accept': {
      post: action(LAB, 'Receive (accept) a laboratory order', 'lab.manage', {
        body: json(ref('Empty')),
        ok: envelope(ref('DiagnosticOrder')),
      }),
    },
    '/laboratory/orders/{id}/reject': {
      post: action(LAB, 'Reject an unsuitable order before any work has started', 'lab.manage', {
        body: reasonBody,
        ok: envelope(ref('DiagnosticOrder')),
      }),
    },
    '/laboratory/orders/{id}/specimens': {
      post: action(LAB, 'Collect a specimen for one or more investigations', 'lab.collect', {
        description:
          'Creates the specimen and its accession number (unique, atomic, per facility and day). Investigations must be waiting for collection and need this specimen type; a second collector gets 409.',
        body: json(ref('SpecimenCollect')),
        ok: envelope(ref('Specimen')),
        okStatus: 201,
      }),
    },
    '/laboratory/orders/{id}/report': {
      get: op({
        tag: LAB,
        summary:
          'Printable laboratory report composed from VERIFIED results (with an amendment indicator)',
        permission: 'lab.report.read or diagnostic.result.read',
        params: idParam,
        ok: envelope(ref('LabReport')),
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/laboratory/specimens': {
      get: op({
        tag: LAB,
        summary: 'Specimens (accession / specimen number / patient search)',
        permission: 'lab.read',
        params: [
          ...page,
          query('status', { type: 'string' }, `Comma list of ${SPECIMEN_STATUSES.join(', ')}`),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('patientId', { type: 'string' }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
          query('q', { type: 'string' }),
          query('sort', { type: 'string' }),
        ],
        ok: list('Specimen'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/laboratory/specimens/{id}': {
      get: op({
        tag: LAB,
        summary: 'Specimen detail',
        permission: 'lab.read',
        params: idParam,
        ok: envelope(ref('Specimen')),
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/laboratory/specimens/{id}/label': {
      get: op({
        tag: LAB,
        summary:
          'Printable label data (specimen id, accession, MRN, investigations, collection time, barcode value)',
        permission: 'lab.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/laboratory/specimens/{id}/receive': {
      post: action(LAB, 'Receive a collected specimen in the laboratory', 'lab.manage', {
        body: json(ref('Empty')),
        ok: envelope(ref('Specimen')),
      }),
    },
    '/laboratory/specimens/{id}/process': {
      post: action(LAB, 'Start processing a received specimen', 'lab.manage', {
        body: json(ref('Empty')),
        ok: envelope(ref('Specimen')),
      }),
    },
    '/laboratory/specimens/{id}/reject': {
      post: action(
        LAB,
        'Reject a specimen with a configured reason (recollection is then required)',
        'lab.manage',
        {
          body: json(ref('SpecimenReject')),
          ok: envelope(ref('Specimen')),
        },
      ),
    },
    '/laboratory/results': {
      get: op({
        tag: LAB,
        summary: 'Result queues: waiting for entry, waiting for verification, completed',
        permission: 'lab.result.write or lab.result.verify or lab.result.amend',
        params: [
          ...page,
          query('stage', { enum: ['entry', 'verification', 'completed'] }),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('sort', { type: 'string' }),
        ],
        ok: obj,
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result': {
      get: op({
        tag: LAB,
        summary:
          'The result form for one investigation: template rows (with this patient’s reference ranges) and the current result',
        permission: 'lab.result.write or lab.result.verify or lab.result.amend',
        params: itemParams,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
      put: op({
        tag: LAB,
        summary:
          'Save the draft result (revision-checked; flags and ranges are computed by the server)',
        description:
          'Allowed once the specimen is received. A stale `revision` is 409 `stale_revision`; values are validated against the catalog parameters (numeric / qualitative / text).',
        permission: 'lab.result.write',
        params: itemParams,
        body: json(ref('ResultSave')),
        ok: envelope(ref('LabResult')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result/submit': {
      post: op({
        tag: LAB,
        summary: 'Submit the result for verification (every required parameter must be filled)',
        permission: 'lab.result.write',
        params: itemParams,
        body: json(ref('RevisionBody')),
        ok: envelope(ref('LabResult')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result/return': {
      post: op({
        tag: LAB,
        summary: 'Send a submitted result back for correction',
        permission: 'lab.result.verify',
        params: itemParams,
        body: reasonBody,
        ok: envelope(ref('LabResult')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result/verify': {
      post: op({
        tag: LAB,
        summary: 'Verify a submitted result',
        description:
          'A separate permission from entering. With `diagnostics.separate_verifier` on (default) the person who entered or submitted it cannot verify it (403 `separate_verifier_required`). Writes immutable version 1, completes the investigation, notifies the orderer.',
        permission: 'lab.result.verify',
        params: itemParams,
        body: json(ref('RevisionBody')),
        ok: envelope(ref('LabResult')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result/amend': {
      post: op({
        tag: LAB,
        summary: 'Amend a verified result (reason required; the previous values are kept)',
        description:
          'Checks `contentVersion`; appends an immutable version, raises the version (clinician review is needed again) and records timeline and audit events.',
        permission: 'lab.result.amend',
        params: itemParams,
        body: json(ref('ResultAmend')),
        ok: envelope(ref('LabResult')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/laboratory/orders/{id}/items/{itemId}/result/history': {
      get: op({
        tag: LAB,
        summary: 'Every verified version of a result, newest first, with who changed what and why',
        permission:
          'lab.result.write or lab.result.verify or lab.result.amend or diagnostic.result.read',
        params: itemParams,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },

    // ------------------------------------------------------------------ radiology
    '/radiology/dashboard': {
      get: op({
        tag: RAD,
        summary: 'Radiology dashboard: counts and the "needs action" queues for a facility',
        permission: 'radiology.read',
        params: [query('facilityId', { type: 'string' }, 'Required')],
        ok: obj,
        errors: errs(401, 403, 404, 422, 429),
      }),
    },
    '/radiology/orders': {
      get: op({
        tag: RAD,
        summary: 'Radiology worklist: orders in the caller’s PERFORMING scope',
        permission: 'radiology.read',
        params: [...page, query('sort', { type: 'string' }), ...orderFilters],
        ok: list('DiagnosticOrder'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/radiology/orders/{id}': {
      get: op({
        tag: RAD,
        summary: 'Radiology order detail',
        permission: 'radiology.read',
        params: idParam,
        ok: envelope(ref('DiagnosticOrderDetail')),
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/radiology/orders/{id}/accept': {
      post: action(RAD, 'Receive (accept) a radiology order', 'radiology.manage', {
        body: json(ref('Empty')),
        ok: envelope(ref('DiagnosticOrder')),
      }),
    },
    '/radiology/orders/{id}/reject': {
      post: action(
        RAD,
        'Reject an unsuitable order before any work has started',
        'radiology.manage',
        { body: reasonBody, ok: envelope(ref('DiagnosticOrder')) },
      ),
    },
    '/radiology/orders/{id}/items/{itemId}/schedule': {
      post: op({
        tag: RAD,
        summary: 'Schedule the study for one imaging investigation',
        description:
          'One live study per investigation (409 if already scheduled). A named room cannot be double-booked (409 `room_busy`). Creates the accession number.',
        permission: 'radiology.manage',
        params: itemParams,
        body: json(ref('StudySchedule')),
        ok: envelope(ref('RadiologyStudy')),
        okStatus: 201,
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/radiology/studies': {
      get: op({
        tag: RAD,
        summary: 'Studies (schedule, reporting and verification queues)',
        permission: 'radiology.read',
        params: [
          ...page,
          query('status', { type: 'string' }, `Comma list of ${STUDY_STATUSES.join(', ')}`),
          query('stage', { enum: ['awaiting_report', 'awaiting_verification'] }),
          query('modality', { type: 'string' }),
          query('facilityId', { type: 'string' }),
          query('departmentId', { type: 'string' }),
          query('patientId', { type: 'string' }),
          query('from', { type: 'string', format: 'date' }),
          query('to', { type: 'string', format: 'date' }),
          query('q', { type: 'string' }),
          query('sort', { type: 'string' }),
        ],
        ok: list('RadiologyStudy'),
        errors: errs(401, 403, 422, 429),
      }),
    },
    '/radiology/studies/{id}': {
      get: op({
        tag: RAD,
        summary: 'Study with its report (an ordering clinician sees only a VERIFIED report)',
        permission: 'radiology.read or diagnostic.result.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/radiology/studies/{id}/reschedule': {
      post: action(RAD, 'Move a scheduled study', 'radiology.manage', {
        body: json(ref('StudyReschedule')),
        ok: envelope(ref('RadiologyStudy')),
      }),
    },
    '/radiology/studies/{id}/start': {
      post: action(RAD, 'Start acquisition', 'radiology.study.write', {
        body: json(ref('Empty')),
        ok: envelope(ref('RadiologyStudy')),
      }),
    },
    '/radiology/studies/{id}/complete': {
      post: action(
        RAD,
        'Complete acquisition (the study then awaits interpretation)',
        'radiology.study.write',
        { body: json(ref('StudyComplete')), ok: envelope(ref('RadiologyStudy')) },
      ),
    },
    '/radiology/studies/{id}/cancel': {
      post: action(
        RAD,
        'Cancel a scheduled or in-progress study (the investigation returns to "waiting")',
        'radiology.manage',
        { body: reasonBody, ok: envelope(ref('RadiologyStudy')) },
      ),
    },
    '/radiology/studies/{id}/report': {
      put: op({
        tag: RAD,
        summary:
          'Save the draft report (technique, findings, impression; revision-checked; author only)',
        permission: 'radiology.report.write',
        params: idParam,
        body: json(ref('ReportSave')),
        ok: envelope(ref('DiagnosticReport')),
        errors: errs(401, 403, 404, 409, 422, 429),
      }),
    },
    '/radiology/studies/{id}/report/submit': {
      post: action(
        RAD,
        'Submit the report for verification (findings and impression required)',
        'radiology.report.write',
        { body: json(ref('RevisionBody')), ok: envelope(ref('DiagnosticReport')) },
      ),
    },
    '/radiology/studies/{id}/report/return': {
      post: action(RAD, 'Send a submitted report back for correction', 'radiology.report.verify', {
        body: reasonBody,
        ok: envelope(ref('DiagnosticReport')),
      }),
    },
    '/radiology/studies/{id}/report/verify': {
      post: action(RAD, 'Verify (finalize) a submitted report', 'radiology.report.verify', {
        description:
          'Separate permission from writing; by default a different person (403 `separate_verifier_required`). Writes immutable version 1, completes the investigation, notifies the orderer.',
        body: json(ref('RevisionBody')),
        ok: envelope(ref('DiagnosticReport')),
      }),
    },
    '/radiology/studies/{id}/report/amend': {
      post: action(
        RAD,
        'Amend a verified report (reason required; previous versions kept)',
        'radiology.report.amend',
        { body: json(ref('ReportAmend')), ok: envelope(ref('DiagnosticReport')) },
      ),
    },
    '/radiology/studies/{id}/report/history': {
      get: op({
        tag: RAD,
        summary: 'Every verified version of the report, newest first',
        permission: 'radiology.read or diagnostic.result.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },

    // ------------------------------------------------------------------ the patient's own diagnostics
    '/me/diagnostics': {
      get: op({
        tag: SELF,
        summary: 'My diagnostic orders with friendly statuses and preparation instructions',
        description:
          'Takes no patient id: the patient is resolved from the login. Results appear once released (after the clinician’s review by default).',
        permission: 'self.diagnostic.read',
        params: page,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/me/diagnostics/{id}': {
      get: op({
        tag: SELF,
        summary: 'One of my orders, with the results/reports that have been released to me',
        description:
          'An order id is looked up only among the patient’s own orders. Never contains technician notes, accession numbers, rejection details or audit data.',
        permission: 'self.diagnostic.read',
        params: idParam,
        ok: obj,
        errors: errs(401, 403, 404, 429),
      }),
    },
    '/me/diagnostics/{id}/documents/{attachmentId}/url': {
      get: op({
        tag: SELF,
        summary: 'Signed URL for a document released to me',
        permission: 'self.diagnostic.read',
        params: [id, pathId('attachmentId')],
        ok: envelope(ref('SignedUrl')),
        errors: errs(401, 403, 404, 429),
      }),
    },
  };

  const schemas = {
    DiagnosticLookup: {
      type: 'object',
      properties: {
        kind: { enum: DIAGNOSTIC_LOOKUP_KINDS },
        code: str,
        label: str,
        sortOrder: { type: 'integer' },
        active: { type: 'boolean' },
      },
    },
    LookupUpsert: strictObj({
      label: str,
      sortOrder: { type: 'integer' },
      active: { type: 'boolean' },
      organizationId: str,
    }),
    CatalogItem: {
      type: 'object',
      properties: {
        id: str,
        code: str,
        name: str,
        type: { enum: DIAGNOSTIC_TYPES },
        category: str,
        specimenType: str,
        fasting: {
          type: 'object',
          properties: { required: { type: 'boolean' }, hours: { type: ['integer', 'null'] } },
        },
        preparation: str,
        turnaroundMinutes: { type: ['integer', 'null'] },
        modality: str,
        parameters: { type: 'array', items: ref('CatalogParameter') },
        facilityIds: { type: 'array', items: str },
        status: { enum: ['active', 'inactive'] },
      },
    },
    CatalogParameter: {
      type: 'object',
      properties: {
        key: str,
        label: str,
        valueType: { enum: RESULT_VALUE_TYPES },
        unit: str,
        decimals: { type: ['integer', 'null'] },
        required: { type: 'boolean' },
        options: { type: ['array', 'null'], items: str },
        abnormalValues: { type: ['array', 'null'], items: str },
        ranges: { type: 'array', items: { type: 'object' } },
      },
    },
    CatalogCreate: strictObj(
      {
        organizationId: str,
        code: { type: 'string', pattern: '^[A-Z0-9][A-Z0-9_.-]{1,29}$' },
        type: { enum: DIAGNOSTIC_TYPES },
        name: str,
        shortName: str,
        category: str,
        description: str,
        specimenType: str,
        preparation: str,
        fastingRequired: { type: 'boolean' },
        fastingHours: { type: 'integer', minimum: 1, maximum: 24 },
        turnaroundMinutes: { type: 'integer' },
        modality: str,
        defaultBodyPart: str,
        performingDepartmentId: { type: ['string', 'null'] },
        facilityIds: { type: 'array', items: str },
        parameters: { type: 'array', items: { type: 'object' }, maxItems: 60 },
        metadata: { type: 'object' },
      },
      ['code', 'type', 'name'],
    ),
    CatalogUpdate: {
      type: 'object',
      additionalProperties: false,
      description: 'Any of the CatalogCreate fields except organizationId, code and type.',
    },
    OrderPlace: strictObj(
      {
        encounterId: str,
        type: { enum: DIAGNOSTIC_TYPES },
        priority: { enum: DIAGNOSTIC_PRIORITIES },
        clinicalIndication: str,
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          items: strictObj({ investigationId: str }, ['investigationId']),
        },
      },
      ['encounterId', 'type', 'items'],
    ),
    OrderUpdate: strictObj({ priority: { enum: DIAGNOSTIC_PRIORITIES }, clinicalIndication: str }),
    DiagnosticItem: {
      type: 'object',
      properties: {
        id: str,
        name: str,
        code: str,
        type: { enum: DIAGNOSTIC_TYPES },
        status: { enum: DX_ITEM_STATUSES },
        priority: { enum: DIAGNOSTIC_PRIORITIES },
        fasting: { type: 'object' },
        preparation: str,
        recollectionRequired: { type: 'boolean' },
        specimen: { type: ['object', 'null'] },
        abnormal: { type: 'boolean' },
        critical: { type: 'boolean' },
        reviewStatus: { enum: ['none', 'pending', 'reviewed'] },
        contentVersion: { type: 'integer' },
      },
    },
    DiagnosticOrder: {
      type: 'object',
      properties: {
        id: str,
        number: str,
        type: { enum: DIAGNOSTIC_TYPES },
        status: { enum: DX_ORDER_STATUSES },
        priority: { enum: DIAGNOSTIC_PRIORITIES },
        clinicalIndication: { type: ['string', 'null'] },
        patient: { type: 'object' },
        items: { type: 'array', items: ref('DiagnosticItem') },
        progress: { type: 'object' },
        actions: { type: 'array', items: str },
        placedAt: instant,
      },
    },
    DiagnosticOrderDetail: {
      allOf: [ref('DiagnosticOrder')],
      properties: {
        contentVisibility: { enum: ['none', 'verified', 'all'] },
        content: { type: ['object', 'null'] },
        attachments: { type: 'array', items: ref('DiagnosticAttachment') },
      },
    },
    DiagnosticAttachment: {
      type: 'object',
      properties: {
        id: str,
        filename: str,
        title: str,
        mimeType: str,
        size: { type: 'integer' },
        patientVisible: { type: 'boolean' },
      },
    },
    SignedUrl: {
      type: 'object',
      properties: { url: str, method: str, expiresAt: instant, filename: str, mimeType: str },
    },
    SpecimenCollect: strictObj(
      {
        specimenType: str,
        itemIds: { type: 'array', items: str, minItems: 1, maxItems: 30 },
        collectedAt: instant,
        location: str,
        container: str,
        note: str,
      },
      ['specimenType', 'itemIds'],
    ),
    SpecimenReject: strictObj({ reasonCode: str, note: str }, ['reasonCode']),
    Specimen: {
      type: 'object',
      properties: {
        id: str,
        specimenNumber: str,
        accessionNumber: str,
        status: { enum: SPECIMEN_STATUSES },
        specimenType: str,
        collectedAt: instant,
        rejection: { type: ['object', 'null'] },
        investigations: { type: 'array', items: { type: 'object' } },
      },
    },
    ResultSave: strictObj(
      {
        revision: { type: 'integer', minimum: 0 },
        rows: {
          type: 'array',
          maxItems: 60,
          items: strictObj({ key: str, value: str, note: str }, ['key', 'value']),
        },
        interpretation: str,
      },
      ['revision', 'rows'],
    ),
    ResultAmend: strictObj(
      {
        contentVersion: { type: 'integer', minimum: 1 },
        rows: {
          type: 'array',
          maxItems: 60,
          items: strictObj({ key: str, value: str, note: str }, ['key', 'value']),
        },
        interpretation: str,
        reason: str,
      },
      ['contentVersion', 'rows', 'reason'],
    ),
    LabResult: {
      type: 'object',
      properties: {
        id: str,
        status: { enum: LAB_RESULT_STATUSES },
        revision: { type: 'integer' },
        contentVersion: { type: 'integer' },
        amended: { type: 'boolean' },
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: str,
              label: str,
              valueType: { enum: RESULT_VALUE_TYPES },
              value: str,
              unit: str,
              referenceText: str,
              flag: { enum: RESULT_FLAG_CODES },
              abnormal: { type: 'boolean' },
            },
          },
        },
        interpretation: str,
        verifiedAt: instant,
      },
    },
    LabReport: {
      type: 'object',
      properties: {
        order: { type: 'object' },
        facility: { type: 'object' },
        patient: { type: 'object' },
        sections: { type: 'array', items: { type: 'object' } },
        complete: { type: 'boolean' },
        amended: { type: 'boolean' },
      },
    },
    StudySchedule: strictObj(
      {
        scheduledStart: instant,
        durationMinutes: { type: 'integer', minimum: 5, maximum: 480 },
        room: str,
        bodyPart: str,
        laterality: { enum: LATERALITIES },
        technicianId: str,
        notes: str,
      },
      ['scheduledStart'],
    ),
    StudyReschedule: strictObj(
      { scheduledStart: instant, durationMinutes: { type: 'integer' }, room: str },
      ['scheduledStart'],
    ),
    StudyComplete: strictObj({ notes: str }),
    RadiologyStudy: {
      type: 'object',
      properties: {
        id: str,
        accessionNumber: str,
        modality: str,
        bodyPart: str,
        laterality: { enum: LATERALITIES },
        scheduledStart: instant,
        status: { enum: STUDY_STATUSES },
        reportStatus: { enum: ['none', ...REPORT_STATUSES] },
        external: {
          type: 'object',
          description: 'Reserved references for a later PACS / DICOM integration (not used yet).',
        },
      },
    },
    ReportSave: strictObj(
      { revision: { type: 'integer', minimum: 0 }, technique: str, findings: str, impression: str },
      ['revision'],
    ),
    ReportAmend: strictObj(
      {
        contentVersion: { type: 'integer', minimum: 1 },
        technique: str,
        findings: str,
        impression: str,
        reason: str,
      },
      ['contentVersion', 'findings', 'impression', 'reason'],
    ),
    DiagnosticReport: {
      type: 'object',
      properties: {
        id: str,
        status: { enum: REPORT_STATUSES },
        revision: { type: 'integer' },
        contentVersion: { type: 'integer' },
        technique: str,
        findings: str,
        impression: str,
        amended: { type: 'boolean' },
      },
    },
    ReviewCreate: strictObj(
      { subjectType: { enum: REVIEW_SUBJECT_TYPES }, subjectId: str, note: str },
      ['subjectType', 'subjectId'],
    ),
    InboxRow: {
      type: 'object',
      properties: {
        itemId: str,
        orderId: str,
        orderNumber: str,
        name: str,
        type: { enum: DIAGNOSTIC_TYPES },
        status: { enum: DX_ITEM_STATUSES },
        abnormal: { type: 'boolean' },
        critical: { type: 'boolean' },
        reviewStatus: str,
        patient: { type: 'object' },
      },
    },
    ReasonBody: strictObj({ reason: { type: 'string', minLength: 3, maxLength: 300 } }, ['reason']),
    RevisionBody: strictObj({ revision: { type: 'integer', minimum: 0 } }),
    Empty: strictObj({}),
  };

  return { paths, schemas, tags: [CAT, DXO, LAB, RAD] };
}
