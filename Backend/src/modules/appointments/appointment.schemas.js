import { z } from 'zod';
import { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, APPOINTMENT_TYPES } from '@hospital-erp/shared';
import { objectId } from '../../core/http/validate.js';

const text = (max) => z.string().trim().max(max);
const instant = z.iso.datetime({ offset: true });

export const bookBody = z.strictObject({
  patientId: objectId(),
  facilityId: objectId(),
  departmentId: objectId(),
  providerId: objectId(),
  startAt: instant,
  type: z.enum(APPOINTMENT_TYPES).optional(),
  source: z.enum(APPOINTMENT_SOURCES).optional(),
  reason: text(300).optional(),
  notes: text(1000).optional(),
});

export const updateBody = z
  .strictObject({
    type: z.enum(APPOINTMENT_TYPES).optional(),
    reason: text(300).nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

export const rescheduleBody = z.strictObject({
  startAt: instant,
  providerId: objectId().optional(),
  reason: z.string().trim().min(3, 'Say why (3+ characters)').max(300),
});

export const cancelBody = z.strictObject({
  reason: z.string().trim().min(3, 'Say why (3+ characters)').max(300),
});

const statusList = z
  .string()
  .transform((s) => s.split(',').filter(Boolean))
  .refine(
    (l) => l.length > 0 && l.length <= 8 && l.every((x) => APPOINTMENT_STATUSES.includes(x)),
    {
      message: 'Unknown status',
    },
  );

export const listSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
    sort: z.enum(['startAt', '-startAt', 'createdAt', '-createdAt']).default('startAt'),
    q: z.string().trim().min(1).max(60).optional(),
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    providerId: objectId().optional(),
    patientId: objectId().optional(),
    status: statusList.optional(),
    type: z.enum(APPOINTMENT_TYPES).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end date must not be before the start date',
  });

export const selfListSchema = z.object({
  scope: z.enum(['upcoming', 'history']).default('upcoming'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const idParams = z.object({ id: objectId() });
