import { z } from 'zod';
import { BLOCK_KINDS, SLOT_MINUTES, WEEKDAYS } from '@hospital-erp/shared';
import { listQuery, objectId } from '../../core/http/validate.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = z.string().regex(HHMM, 'Use 24-hour HH:MM');
const date = z.iso.date();

const range = z.strictObject({ start: hhmm, end: hhmm });
const day = z.strictObject({
  day: z.enum(WEEKDAYS),
  ranges: z.array(range).min(1).max(6),
});
const weekly = z
  .array(day)
  .min(1, 'Add at least one working day')
  .max(7)
  .refine((v) => new Set(v.map((d) => d.day)).size === v.length, 'One entry per weekday');

const slotMinutes = z.number().int().min(SLOT_MINUTES.min).max(SLOT_MINUTES.max);

export const scheduleCreateBody = z
  .strictObject({
    facilityId: objectId(),
    departmentId: objectId(),
    providerId: objectId(),
    slotMinutes,
    weekly,
    validFrom: date.optional(),
    validTo: date.optional(),
    notes: z.string().trim().max(300).optional(),
  })
  .refine((b) => !b.validFrom || !b.validTo || b.validFrom <= b.validTo, {
    path: ['validTo'],
    message: 'The end date must not be before the start date',
  });

export const scheduleUpdateBody = z
  .strictObject({
    slotMinutes: slotMinutes.optional(),
    weekly: weekly.optional(),
    validFrom: date.nullable().optional(),
    validTo: date.nullable().optional(),
    notes: z.string().trim().max(300).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change')
  .refine((b) => !b.validFrom || !b.validTo || b.validFrom <= b.validTo, {
    path: ['validTo'],
    message: 'The end date must not be before the start date',
  });

export const scheduleStatusBody = z.strictObject({
  status: z.enum(['active', 'inactive']),
  reason: z.string().trim().max(300).optional(),
});

export const scheduleListSchema = listQuery({
  sortable: ['createdAt'],
  defaultSort: '-createdAt',
  filters: {
    facilityId: objectId().optional(),
    departmentId: objectId().optional(),
    providerId: objectId().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  },
});

export const blockCreateBody = z
  .strictObject({
    providerId: objectId(),
    facilityIds: z.array(objectId()).min(1).max(10),
    kind: z.enum(BLOCK_KINDS),
    startAt: z.iso.datetime({ offset: true }),
    endAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((b) => new Date(b.startAt) < new Date(b.endAt), {
    path: ['endAt'],
    message: 'The end must be after the start',
  });

export const blockListQuery = z.object({
  providerId: objectId().optional(),
  facilityId: objectId().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const providerQuery = z.object({
  facilityId: objectId(),
  departmentId: objectId(),
  q: z.string().trim().max(60).optional(),
  scheduledOnly: z.enum(['true', 'false']).optional(),
});

export const availabilityQuery = z
  .object({
    facilityId: objectId(),
    departmentId: objectId(),
    providerId: objectId().optional(),
    from: z.iso.date(),
    to: z.iso.date().optional(),
  })
  .refine((q) => !q.to || q.to >= q.from, {
    path: ['to'],
    message: 'The end date must not be before the start date',
  });

export const idParams = z.object({ id: objectId() });

/** Permissions a picker may ask about; anything else is refused so this endpoint cannot be used to probe arbitrary grants. */
export const PLACE_PERMISSIONS = [
  'appointment.create',
  'appointment.read',
  'opd.register',
  'opd.checkin',
  'queue.read',
  'queue.manage',
  'schedule.read',
  'schedule.manage',
  'encounter.read',
  'encounter.create',
];
export const placesQuery = z.object({ permission: z.enum(PLACE_PERMISSIONS) });
