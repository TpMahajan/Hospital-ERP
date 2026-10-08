import { z } from 'zod';
import {
  CODING_SYSTEMS,
  DIAGNOSIS_RANKS,
  DIAGNOSIS_TYPES,
  DURATION_UNITS,
  MEDICATION_ROUTES,
  ORDER_PRIORITIES,
  ORDER_TYPES,
  VITAL_RANGES,
} from '@hospital-erp/shared';
import { objectId } from '../../core/http/validate.js';

const text = (max) => z.string().trim().max(max);
const reason = z.string().trim().min(3, 'Say why (3+ characters)').max(300);
export const idParams = z.object({ id: objectId() });
export const patientParams = z.object({ patientId: objectId() });

// ---- vitals
const vitalNumber = (k) => {
  const r = VITAL_RANGES[k];
  const factor = 10 ** r.decimals;
  return z
    .number()
    .min(r.min, `${r.label} must be at least ${r.min} ${r.unit}`)
    .max(r.max, `${r.label} must be at most ${r.max} ${r.unit}`)
    .refine((n) => Math.abs(Math.round(n * factor) - n * factor) < 1e-6, {
      message: r.decimals
        ? `${r.label} allows ${r.decimals} decimal place`
        : `${r.label} must be a whole number`,
    })
    .optional();
};
export const vitalsBody = z
  .strictObject({
    temperatureC: vitalNumber('temperatureC'),
    heartRate: vitalNumber('heartRate'),
    respiratoryRate: vitalNumber('respiratoryRate'),
    systolic: vitalNumber('systolic'),
    diastolic: vitalNumber('diastolic'),
    spo2: vitalNumber('spo2'),
    heightCm: vitalNumber('heightCm'),
    weightKg: vitalNumber('weightKg'),
    painScore: vitalNumber('painScore'),
    note: text(300).optional(),
  })
  .superRefine((b, ctx) => {
    const { note: _n, ...values } = b;
    if (!Object.values(values).some((v) => v !== undefined))
      ctx.addIssue({ code: 'custom', message: 'Record at least one measurement', path: [] });
    if ((b.systolic === undefined) !== (b.diastolic === undefined))
      ctx.addIssue({
        code: 'custom',
        message: 'Blood pressure needs both systolic and diastolic',
        path: [b.systolic === undefined ? 'systolic' : 'diastolic'],
      });
    if (b.systolic !== undefined && b.diastolic !== undefined && b.systolic <= b.diastolic)
      ctx.addIssue({
        code: 'custom',
        message: 'Systolic must be higher than diastolic',
        path: ['systolic'],
      });
  });
export const voidBody = z.strictObject({ reason });
export const trendQuery = z.object({ limit: z.coerce.number().int().min(1).max(60).default(20) });

// ---- diagnoses
const coding = z.strictObject({ system: z.enum(CODING_SYSTEMS), code: text(30).min(1) });
export const diagnosisBody = z.strictObject({
  text: z.string().trim().min(2).max(300),
  type: z.enum(DIAGNOSIS_TYPES).default('provisional'),
  rank: z.enum(DIAGNOSIS_RANKS).default('secondary'),
  coding: coding.optional(),
  notes: text(1000).optional(),
});
export const diagnosisPatch = z
  .strictObject({
    text: z.string().trim().min(2).max(300).optional(),
    type: z.enum(DIAGNOSIS_TYPES).optional(),
    rank: z.enum(DIAGNOSIS_RANKS).optional(),
    coding: coding.nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

// ---- notes
export const noteCreateBody = z.strictObject({
  type: z.enum(['progress', 'procedure', 'addendum']),
  title: text(120).optional(),
  content: z.string().trim().min(1, 'Write the note').max(10000),
  finalize: z.boolean().optional(),
});
export const notePatch = z
  .strictObject({
    revision: z.number().int().min(0),
    title: text(120).optional(),
    content: z.string().trim().min(1).max(10000).optional(),
  })
  .refine((b) => b.title !== undefined || b.content !== undefined, 'Nothing to change');
export const noteFinalizeBody = z.strictObject({ revision: z.number().int().min(0) });
export const noteAmendBody = z.strictObject({
  revision: z.number().int().min(0),
  content: z.string().trim().min(1).max(10000),
  reason,
});

// ---- prescriptions
export const itemBody = z.strictObject({
  medicationName: z.string().trim().min(2).max(150),
  dosage: z.string().trim().min(1).max(60),
  route: z.enum(MEDICATION_ROUTES).default('oral'),
  frequency: z.string().trim().min(1).max(60),
  duration: z
    .strictObject({ value: z.number().int().min(1).max(365), unit: z.enum(DURATION_UNITS) })
    .optional(),
  quantity: z.number().int().min(1).max(9999).optional(),
  instructions: text(300).optional(),
});
export const prescriptionCreateBody = z.strictObject({
  notes: text(1000).optional(),
  items: z.array(itemBody).max(30).optional(),
});
export const prescriptionPatch = z
  .strictObject({
    revision: z.number().int().min(0),
    notes: text(1000).optional(),
    items: z.array(itemBody).max(30).optional(),
  })
  .refine((b) => b.notes !== undefined || b.items !== undefined, 'Nothing to change');
export const prescriptionRevisionBody = z.strictObject({ revision: z.number().int().min(0) });
export const prescriptionCancelBody = z.strictObject({ reason: text(300).optional() });

// ---- orders
export const orderBody = z.strictObject({
  type: z.enum(ORDER_TYPES),
  description: z.string().trim().min(2).max(300),
  priority: z.enum(ORDER_PRIORITIES).default('routine'),
  clinicalNotes: text(1000).optional(),
  catalogCode: text(40).optional(),
});
export const orderCancelBody = z.strictObject({ reason });
