import { z } from 'zod';
import { isValidTimezone, isValidLocale, isValidCurrency } from '../organizations/locale.js';

/** Request-schema fragments shared by the master-data resources. All objects are STRICT: unknown keys are errors. */
const trimmed = (max, min = 1) => z.string().trim().min(min).max(max);
const optionalText = (max) => z.string().trim().max(max).nullable().optional();

export const nameSchema = trimmed(200, 2);
export const codeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/, '2–20 letters, digits, "-" or "_"')
  .transform((v) => v.toUpperCase());

export const addressSchema = z
  .strictObject({
    line1: optionalText(200),
    line2: optionalText(200),
    city: optionalText(100),
    state: optionalText(100),
    postalCode: optionalText(20),
    country: optionalText(100),
  })
  .nullable();

export const contactSchema = z
  .strictObject({
    email: z.email().max(254).nullable().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9+()\-.\s]{5,30}$/, 'Digits, spaces and + ( ) - . only')
      .nullable()
      .optional(),
    website: z
      .string()
      .trim()
      .max(200)
      .regex(/^https?:\/\/[^\s]+$/i, 'Must start with http:// or https://')
      .nullable()
      .optional(),
  })
  .nullable();

export const timezoneSchema = z.string().refine(isValidTimezone, 'Unknown IANA timezone');
export const localeSchema = z
  .string()
  .refine(isValidLocale, 'Invalid BCP 47 locale (e.g. en, en-IN)');
export const currencySchema = z
  .string()
  .transform((v) => v.toUpperCase())
  .refine(isValidCurrency, 'Unknown ISO 4217 currency (e.g. INR)');

export const statusReasonBody = z.strictObject({ reason: trimmed(300).optional() });
export const statusQuery = z.enum(['active', 'inactive']).optional();
