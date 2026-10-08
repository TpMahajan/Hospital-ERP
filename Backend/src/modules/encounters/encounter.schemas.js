import { z } from 'zod';
import { CONSULTATION_SECTIONS, ENCOUNTER_STATUSES, VISIT_PRIORITIES } from '@hospital-erp/shared';
import { objectId } from '../../core/http/validate.js';

const text = (max) => z.string().trim().max(max);
export const payerBody = z.strictObject({
  kind: z.enum(['self', 'insurance', 'corporate', 'other']),
  reference: text(80).optional(),
});

export const idParams = z.object({ id: objectId() });

const statusList = z
  .string()
  .transform((s) => s.split(',').filter(Boolean))
  .refine((l) => l.length > 0 && l.length <= 5 && l.every((x) => ENCOUNTER_STATUSES.includes(x)), {
    message: 'Unknown status',
  });

export const listSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.enum(['registeredAt', '-registeredAt']).default('-registeredAt'),
    q: z.string().trim().min(1).max(60).optional(),
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    providerId: objectId().optional(),
    patientId: objectId().optional(),
    status: statusList.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end date must not be before the start date',
  });

export const updateBody = z
  .strictObject({
    reason: text(300).nullable().optional(),
    payer: payerBody.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

export const directBody = z.strictObject({
  patientId: objectId(),
  facilityId: objectId(),
  departmentId: objectId(),
  reason: text(300).optional(),
  priority: z.enum(VISIT_PRIORITIES).optional(),
  payer: payerBody.optional(),
});

const sections = z.strictObject(
  Object.fromEntries(
    Object.entries(CONSULTATION_SECTIONS).map(([k, v]) => [k, text(v.max).optional()]),
  ),
);
export const consultationBody = z
  .strictObject({
    revision: z.number().int().min(0),
    autosave: z.boolean().optional(),
    sections: sections.optional(),
    followUp: z
      .strictObject({
        date: z.iso.date().nullable().optional(),
        instructions: text(1000).nullable().optional(),
      })
      .optional(),
  })
  .refine((b) => b.sections || b.followUp, 'Nothing to save');

export const completeBody = z.strictObject({ discardDrafts: z.boolean().optional() });
export const cancelBody = z.strictObject({
  reason: z.string().trim().min(3, 'Say why (3+ characters)').max(300),
});
