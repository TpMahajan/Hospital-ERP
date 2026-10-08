import { z } from 'zod';
import {
  DEFAULT_GENDER_OPTIONS,
  DEFAULT_IDENTIFIER_TYPES,
  DEFAULT_MRN_FORMAT,
} from '@hospital-erp/shared';

/**
 * Typed settings registry (Project Context §17 "Configuration"). Only keys declared here can be stored;
 * each has a validation schema, the scopes it may be set at, and an in-code default.
 *
 * Resolution: facility override → organization value → default.
 * These are NON-secret, hospital-changeable values. Secrets and infrastructure config stay in the environment.
 *
 * Phase 1 declares only what belongs to Phase 1. Each later phase registers its own keys (appointment slot
 * length, invoice numbering, notification templates …) here rather than inventing storage.
 */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const day = z
  .strictObject({
    closed: z.boolean().optional(),
    open: z.string().regex(HHMM, 'Use 24-hour HH:MM').optional(),
    close: z.string().regex(HHMM, 'Use 24-hour HH:MM').optional(),
  })
  .superRefine((d, ctx) => {
    if (d.closed) return;
    if (!d.open || !d.close)
      ctx.addIssue({
        code: 'custom',
        message: 'A working day needs open and close times (or mark it closed)',
      });
    else if (d.open >= d.close)
      ctx.addIssue({ code: 'custom', message: 'Opening time must be before closing time' });
  });

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const workingHours = z.strictObject(Object.fromEntries(DAYS.map((d) => [d, day])));

const DEFAULT_HOURS = Object.fromEntries(
  DAYS.map((d) => [d, d === 'sun' ? { closed: true } : { open: '09:00', close: '17:00' }]),
);

export const SETTINGS_REGISTRY = {
  'hospital.working_hours': {
    description:
      'Regular working hours (local time of the organization). A facility may override the organization value.',
    scopes: ['organization', 'facility'],
    schema: workingHours,
    default: DEFAULT_HOURS,
  },
};

const code = z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'Lower-case letters, digits and _ (2–30)');
const label = z.string().trim().min(1).max(60);
const unique = (items) => new Set(items.map((i) => i.code)).size === items.length;

SETTINGS_REGISTRY['patient.mrn_format'] = {
  description:
    'Medical record number format. The sequence is allocated per organization; the prefix defaults to the organization code. Changing it affects NEW numbers only.',
  scopes: ['organization'],
  schema: z.strictObject({
    prefix: z
      .string()
      .regex(/^[A-Za-z0-9]{1,12}$/, '1–12 letters or digits')
      .nullable(),
    digits: z.number().int().min(4).max(10),
    separator: z.enum(['-', '']),
  }),
  default: DEFAULT_MRN_FORMAT,
};
SETTINGS_REGISTRY['patient.gender_options'] = {
  description:
    'Allowed gender values for patient records (code + label). The API validates against this list.',
  scopes: ['organization'],
  schema: z
    .array(z.strictObject({ code, label }))
    .min(2)
    .max(12)
    .refine(unique, 'Codes must be unique'),
  default: DEFAULT_GENDER_OPTIONS,
};
SETTINGS_REGISTRY['patient.identifier_types'] = {
  description:
    'Approved patient identification types. unique: at most one active patient may hold a value; sensitive: values are masked in every response.',
  scopes: ['organization'],
  schema: z
    .array(z.strictObject({ code, label, unique: z.boolean(), sensitive: z.boolean() }))
    .min(1)
    .max(12)
    .refine(unique, 'Codes must be unique'),
  default: DEFAULT_IDENTIFIER_TYPES,
};

SETTINGS_REGISTRY['appointment.booking_window_days'] = {
  description:
    'How many days ahead appointments may be booked (counted from today in the organization time zone). A facility may override the organization value.',
  scopes: ['organization', 'facility'],
  schema: z.number().int().min(1).max(365),
  default: 90,
};

SETTINGS_REGISTRY['opd.queue_delay_minutes'] = {
  description:
    'A waiting patient is flagged as delayed on the queue board after this many minutes (urgent and emergency patients use a quarter of it). A facility may override the organization value.',
  scopes: ['organization', 'facility'],
  schema: z.number().int().min(5).max(240),
  default: 30,
};

SETTINGS_REGISTRY['diagnostics.separate_verifier'] = {
  description:
    'When on, the person who verifies a laboratory result or a radiology report must be a different person from the one who entered it (four-eyes principle). Turn off only for a department with a single qualified person. A facility may override the organization value.',
  scopes: ['organization', 'facility'],
  schema: z.boolean(),
  default: true,
};

SETTINGS_REGISTRY['diagnostics.patient_release'] = {
  description:
    'When a patient may see a verified result or report in the app: after_review (once the ordering clinician has reviewed it) or on_verification (as soon as it is verified). A facility may override the organization value.',
  scopes: ['organization', 'facility'],
  schema: z.enum(['after_review', 'on_verification']),
  default: 'after_review',
};

Object.freeze(SETTINGS_REGISTRY);
export const SETTING_KEYS = Object.keys(SETTINGS_REGISTRY);
