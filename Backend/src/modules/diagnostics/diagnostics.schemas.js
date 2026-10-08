import { z } from 'zod';
import {
  DIAGNOSTIC_LOOKUP_KINDS,
  DIAGNOSTIC_PRIORITIES,
  DIAGNOSTIC_TYPES,
  DX_ORDER_STATUSES,
  LATERALITIES,
  RESULT_VALUE_TYPES,
  REVIEW_SUBJECT_TYPES,
  SPECIMEN_STATUSES,
  STUDY_STATUSES,
} from '@hospital-erp/shared';
import { listQuery, objectId } from '../../core/http/validate.js';

const text = (max) => z.string().trim().max(max);
const reason = z.string().trim().min(3, 'Say why (3+ characters)').max(300);
const lookupCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Lower-case letters, digits and _');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const csv = (values) =>
  z
    .string()
    .transform((s) =>
      s
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values)).max(values.length));

export const idParams = z.object({ id: objectId() });
export const patientParams = z.object({ patientId: objectId() });
export const itemParams = z.object({ id: objectId(), itemId: objectId() });
export const attachmentParams = z.object({ id: objectId(), attachmentId: objectId() });
export const lookupParams = z.object({
  kind: z.enum(DIAGNOSTIC_LOOKUP_KINDS),
  code: lookupCode,
});

// ---------------------------------------------------------------------------------------------- catalog

const num = z.number().finite().min(-1e9).max(1e9);
const rangeBody = z
  .strictObject({
    sex: z.enum(['any', 'male', 'female']).default('any'),
    ageMinYears: z.number().min(0).max(150).optional(),
    ageMaxYears: z.number().min(0).max(150).optional(),
    low: num.optional(),
    high: num.optional(),
    criticalLow: num.optional(),
    criticalHigh: num.optional(),
    text: text(120).optional(),
  })
  .superRefine((r, ctx) => {
    const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (r.low !== undefined && r.high !== undefined && r.low > r.high)
      bad('low', 'Low must not be above high');
    if (r.criticalLow !== undefined && r.low !== undefined && r.criticalLow > r.low)
      bad('criticalLow', 'The critical low limit must not be above the low limit');
    if (r.criticalHigh !== undefined && r.high !== undefined && r.criticalHigh < r.high)
      bad('criticalHigh', 'The critical high limit must not be below the high limit');
    if (r.ageMinYears !== undefined && r.ageMaxYears !== undefined && r.ageMinYears > r.ageMaxYears)
      bad('ageMinYears', 'The minimum age must not be above the maximum age');
  });

export const parameterBody = z
  .strictObject({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Lower-case letters, digits and _'),
    label: text(80).min(1),
    valueType: z.enum(RESULT_VALUE_TYPES),
    unit: text(24).optional(),
    decimals: z.number().int().min(0).max(6).optional(),
    required: z.boolean().default(true),
    options: z.array(text(40).min(1)).min(2).max(20).optional(),
    abnormalValues: z.array(text(40).min(1)).max(20).optional(),
    ranges: z.array(rangeBody).max(12).optional(),
  })
  .superRefine((p, ctx) => {
    const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (p.valueType === 'qualitative') {
      if (!p.options)
        bad('options', 'A qualitative parameter needs its allowed values (at least 2)');
      else {
        if (new Set(p.options).size !== p.options.length) bad('options', 'Values must be unique');
        if ((p.abnormalValues ?? []).some((v) => !p.options.includes(v)))
          bad('abnormalValues', 'Abnormal values must be among the allowed values');
      }
      if (p.ranges?.length) bad('ranges', 'A qualitative parameter has no numeric ranges');
    } else {
      if (p.options || p.abnormalValues)
        bad('options', 'Only a qualitative parameter has allowed values');
    }
    if (p.valueType === 'text' && p.ranges?.length) bad('ranges', 'A text parameter has no ranges');
  });

const parametersBody = z
  .array(parameterBody)
  .max(60)
  .superRefine((list, ctx) => {
    const seen = new Set();
    list.forEach((p, i) => {
      if (seen.has(p.key))
        ctx.addIssue({
          code: 'custom',
          path: [i, 'key'],
          message: 'Parameter keys must be unique',
        });
      seen.add(p.key);
    });
  });

const metadataBody = z
  .record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean()]))
  .refine((m) => Object.keys(m).length <= 20, 'At most 20 metadata entries');

const catalogFields = {
  name: text(120).min(2),
  shortName: text(40).optional(),
  category: text(60).optional(),
  description: text(500).optional(),
  specimenType: lookupCode.optional(),
  preparation: text(500).optional(),
  fastingRequired: z.boolean().optional(),
  fastingHours: z.number().int().min(1).max(24).optional(),
  turnaroundMinutes: z.number().int().min(1).max(43200).optional(),
  modality: lookupCode.optional(),
  defaultBodyPart: text(80).optional(),
  performingDepartmentId: objectId().nullable().optional(),
  facilityIds: z.array(objectId()).max(50).optional(),
  parameters: parametersBody.optional(),
  metadata: metadataBody.optional(),
};

export const catalogCreate = z
  .strictObject({
    organizationId: objectId().optional(),
    code: z
      .string()
      .regex(/^[A-Z0-9][A-Z0-9_.-]{1,29}$/, 'Upper-case letters, digits, . _ - (2–30)'),
    type: z.enum(DIAGNOSTIC_TYPES),
    ...catalogFields,
  })
  .superRefine((b, ctx) => {
    if (b.fastingRequired === false && b.fastingHours !== undefined)
      ctx.addIssue({
        code: 'custom',
        path: ['fastingHours'],
        message: 'Fasting hours need "fasting required"',
      });
    if (b.type === 'radiology' && b.parameters?.length)
      ctx.addIssue({
        code: 'custom',
        path: ['parameters'],
        message: 'An imaging investigation is reported as findings and impression, not parameters',
      });
  });

export const catalogPatch = z
  .strictObject({
    ...Object.fromEntries(Object.entries(catalogFields).map(([k, v]) => [k, v.optional()])),
  })
  .partial();

export const catalogStatusBody = z.strictObject({ reason: reason.optional() });

export const catalogListQuery = listQuery({
  sortable: ['name', 'code', 'category', 'createdAt'],
  defaultSort: 'name',
  filters: {
    organizationId: objectId().optional(),
    type: z.enum(DIAGNOSTIC_TYPES).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    category: text(60).optional(),
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
  },
});

export const lookupQuery = z.object({
  organizationId: objectId().optional(),
  kind: z.enum(DIAGNOSTIC_LOOKUP_KINDS).optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export const lookupBody = z.strictObject({
  label: text(80).min(1).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  active: z.boolean().optional(),
});
export const lookupOrgBody = z.object({ organizationId: objectId().optional() });

// ---------------------------------------------------------------------------------------------- orders

export const placeOrderBody = z.strictObject({
  encounterId: objectId(),
  type: z.enum(DIAGNOSTIC_TYPES),
  priority: z.enum(DIAGNOSTIC_PRIORITIES).default('routine'),
  clinicalIndication: text(1000).optional(),
  items: z
    .array(z.strictObject({ investigationId: objectId() }))
    .min(1)
    .max(30),
});
export const orderPatch = z
  .strictObject({
    priority: z.enum(DIAGNOSTIC_PRIORITIES).optional(),
    clinicalIndication: text(1000).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nothing to change');
export const reasonBody = z.strictObject({ reason });

const orderFilters = {
  facilityId: objectId().optional(),
  departmentId: objectId().optional(),
  patientId: objectId().optional(),
  encounterId: objectId().optional(),
  providerId: objectId().optional(),
  investigationId: objectId().optional(),
  priority: z.enum(DIAGNOSTIC_PRIORITIES).optional(),
  status: csv(DX_ORDER_STATUSES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
};
export const orderListQuery = listQuery({
  sortable: ['placedAt', 'priorityRank', 'number'],
  defaultSort: '-placedAt',
  filters: { ...orderFilters, type: z.enum(DIAGNOSTIC_TYPES).optional() },
});
export const workOrderListQuery = listQuery({
  sortable: ['placedAt', 'priorityRank', 'number'],
  defaultSort: '-priorityRank,placedAt',
  filters: orderFilters,
});

export const resultsInboxQuery = listQuery({
  sortable: ['verifiedAt', 'createdAt'],
  defaultSort: '-verifiedAt',
  filters: {
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    patientId: objectId().optional(),
    type: z.enum(DIAGNOSTIC_TYPES).optional(),
    view: z.enum(['pending', 'ready', 'abnormal', 'reviewed']).default('ready'),
    mine: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  },
});
export const summaryQuery = z.object({
  facilityId: objectId().optional(),
  departmentId: objectId().optional(),
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export const dashboardQuery = z.object({ facilityId: objectId() });
export const patientDiagnosticsQuery = listQuery({
  sortable: ['placedAt'],
  defaultSort: '-placedAt',
  maxLimit: 50,
  filters: { type: z.enum(DIAGNOSTIC_TYPES).optional() },
});
export const selfListQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(15),
});

// ---------------------------------------------------------------------------------------------- laboratory

export const collectBody = z.strictObject({
  specimenType: lookupCode,
  itemIds: z.array(objectId()).min(1).max(30),
  collectedAt: z.string().datetime().optional(),
  location: text(60).optional(),
  container: text(40).optional(),
  note: text(300).optional(),
});
export const specimenRejectBody = z.strictObject({
  reasonCode: lookupCode,
  note: text(300).optional(),
});
export const specimenListQuery = listQuery({
  sortable: ['collectedAt', 'accessionNumber'],
  defaultSort: '-collectedAt',
  filters: {
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    status: csv(SPECIMEN_STATUSES).optional(),
    patientId: objectId().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  },
});

const rowBody = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  value: z.union([z.string().max(500), z.number().finite()]).transform((v) => String(v).trim()),
  note: text(200).optional(),
});
export const resultSaveBody = z.strictObject({
  revision: z.number().int().min(0),
  rows: z.array(rowBody).max(60),
  interpretation: text(2000).optional(),
});
export const resultAmendBody = z.strictObject({
  contentVersion: z.number().int().min(1),
  rows: z.array(rowBody).max(60),
  interpretation: text(2000).optional(),
  reason,
});
export const revisionBody = z.strictObject({ revision: z.number().int().min(0).optional() });
export const resultQueueQuery = listQuery({
  sortable: ['submittedAt', 'createdAt'],
  defaultSort: 'createdAt',
  filters: {
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    stage: z.enum(['entry', 'verification', 'completed']).default('entry'),
  },
});

// ---------------------------------------------------------------------------------------------- radiology

const isoInstant = z.string().datetime();
export const scheduleBody = z.strictObject({
  scheduledStart: isoInstant,
  durationMinutes: z.number().int().min(5).max(480).default(30),
  room: text(40).optional(),
  bodyPart: text(80).optional(),
  laterality: z.enum(LATERALITIES).optional(),
  technicianId: objectId().optional(),
  notes: text(500).optional(),
});
export const rescheduleBody = z.strictObject({
  scheduledStart: isoInstant,
  durationMinutes: z.number().int().min(5).max(480).optional(),
  room: text(40).optional(),
});
export const completeStudyBody = z.strictObject({ notes: text(500).optional() });
export const studyListQuery = listQuery({
  sortable: ['scheduledStart', 'accessionNumber'],
  defaultSort: 'scheduledStart',
  filters: {
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    status: csv(STUDY_STATUSES).optional(),
    modality: lookupCode.optional(),
    patientId: objectId().optional(),
    stage: z.enum(['awaiting_report', 'awaiting_verification']).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  },
});
export const reportSaveBody = z.strictObject({
  revision: z.number().int().min(0),
  technique: text(2000).optional(),
  findings: text(8000).optional(),
  impression: text(4000).optional(),
});
export const reportAmendBody = z.strictObject({
  contentVersion: z.number().int().min(1),
  technique: text(2000).optional(),
  findings: text(8000).min(1, 'Findings are required'),
  impression: text(4000).min(1, 'An impression is required'),
  reason,
});

// ---------------------------------------------------------------------------------------------- reviews & attachments

export const reviewBody = z.strictObject({
  subjectType: z.enum(REVIEW_SUBJECT_TYPES),
  subjectId: objectId(),
  note: text(300).optional(),
});
export const uploadQuery = z.object({
  filename: z.string().trim().min(1).max(150),
  itemId: objectId().optional(),
  title: text(120).optional(),
  patientVisible: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
