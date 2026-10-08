import { z } from 'zod';
import { QUEUE_STATUSES, VISIT_PRIORITIES } from '@hospital-erp/shared';
import { objectId } from '../../core/http/validate.js';
import { payerBody } from '../encounters/encounter.schemas.js';

const text = (max) => z.string().trim().max(max);
export const idParams = z.object({ id: objectId() });

export const checkInBody = z.strictObject({
  reason: text(300).optional(),
  priority: z.enum(VISIT_PRIORITIES).optional(),
  payer: payerBody.optional(),
});

export const walkInBody = z.strictObject({
  patientId: objectId(),
  facilityId: objectId(),
  departmentId: objectId(),
  providerId: objectId().optional(),
  reason: text(300).optional(),
  priority: z.enum(VISIT_PRIORITIES).default('routine'),
  payer: payerBody.optional(),
});

export const callNextBody = z.strictObject({
  facilityId: objectId(),
  departmentId: objectId(),
  providerId: objectId().optional(),
});

const reasonBody = z.strictObject({
  reason: z.string().trim().min(3, 'Say why (3+ characters)').max(300),
});
export const cancelBody = reasonBody;
export const skipBody = z.strictObject({ reason: text(300).optional() });
export const priorityBody = z.strictObject({
  priority: z.enum(VISIT_PRIORITIES),
  reason: z.string().trim().min(3, 'Say why (3+ characters)').max(300),
});
export const reassignBody = z.strictObject({ providerId: objectId().nullable() });

const statusList = z
  .string()
  .transform((s) => s.split(',').filter(Boolean))
  .refine((l) => l.length > 0 && l.length <= 6 && l.every((x) => QUEUE_STATUSES.includes(x)), {
    message: 'Unknown status',
  });

export const boardQuery = z.object({
  facilityId: objectId(),
  departmentId: objectId().optional(),
  providerId: objectId().optional(),
  includePool: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  status: statusList.optional(),
  date: z.iso.date().optional(),
});

export const summaryQuery = z.object({
  facilityId: objectId(),
  departmentId: objectId().optional(),
  providerId: objectId().optional(),
  date: z.iso.date().optional(),
});
