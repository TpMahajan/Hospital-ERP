import { z } from 'zod';
import {
  BLOOD_GROUPS,
  CONTACT_KINDS,
  DOCUMENT_CLASSIFICATIONS,
  DOB_PRECISIONS,
  PATIENT_STATUSES,
  RELATIONSHIPS,
  TIMELINE_EVENT_TYPE_CODES,
} from '@hospital-erp/shared';
import { listQuery, objectId } from '../../core/http/validate.js';
import { addressSchema } from '../master-data/schemas.js';

/**
 * Request schemas (strict: unknown keys are errors — mass-assignment protection). Fields the client may NEVER send:
 * organizationId, status (except through the status endpoint), mrn, createdBy/updatedBy, merge fields, internal flags,
 * derived keys. Semantic validation that depends on organization configuration (allowed genders, identifier types)
 * happens in the service, against the effective settings.
 */
const text = (max, min = 1) => z.string().trim().min(min).max(max);
const optText = (max) => z.string().trim().max(max).nullable().optional();
const code = z.string().regex(/^[a-z][a-z0-9_]{1,29}$/, 'Invalid code');
const isoDate = z.iso.date();
const phone = z.string().trim().max(30);

const personName = z.strictObject({
  first: text(100),
  middle: optText(100),
  last: optText(100),
  preferred: optText(100),
});

const contactInfo = z.strictObject({
  mobile: phone.nullable().optional(),
  alternatePhone: phone.nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  address: addressSchema.optional(),
});

const dobFields = {
  dobPrecision: z.enum(DOB_PRECISIONS).optional(),
  dateOfBirth: isoDate.optional(),
  approximateAgeYears: z.number().int().min(0).max(150).optional(),
};

export const identifierIn = z.strictObject({
  type: code,
  value: text(60, 3),
  issuer: optText(100),
});

export const contactIn = z.strictObject({
  kind: z.enum(CONTACT_KINDS),
  name: text(200, 2),
  relationship: z.enum(RELATIONSHIPS),
  phone,
  alternatePhone: phone.nullable().optional(),
  address: addressSchema.optional(),
  priority: z.number().int().min(1).max(99).optional(),
  isLegalGuardian: z.boolean().optional(),
  relatedPatientId: objectId().optional(),
});

export const contactPatch = z
  .strictObject({
    name: text(200, 2).optional(),
    relationship: z.enum(RELATIONSHIPS).optional(),
    phone: phone.optional(),
    alternatePhone: phone.nullable().optional(),
    address: addressSchema.optional(),
    priority: z.number().int().min(1).max(99).optional(),
    isLegalGuardian: z.boolean().optional(),
    relatedPatientId: objectId().nullable().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

const insuranceIn = z.strictObject({
  provider: text(150),
  policyNumber: optText(60),
  memberId: optText(60),
  validFrom: isoDate.nullable().optional(),
  validTo: isoDate.nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
export const insuranceBody = z.strictObject({ insurance: z.array(insuranceIn).max(5) });

const registrationFields = {
  facilityId: objectId().optional(),
  departmentId: objectId().optional(),
  name: personName,
  gender: code,
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  ...dobFields,
  contact: contactInfo,
  identifiers: z.array(identifierIn).max(10).optional(),
  contacts: z.array(contactIn).max(12).optional(),
  insurance: z.array(insuranceIn).max(5).optional(),
};

export const duplicateCheckBody = z.strictObject(registrationFields);
export const registerBody = z.strictObject({
  ...registrationFields,
  duplicateReview: z
    .strictObject({ acknowledged: z.literal(true), reason: z.string().trim().max(300).optional() })
    .optional(),
});

export const updateBody = z
  .strictObject({
    name: z
      .strictObject({
        first: text(100).optional(),
        middle: optText(100),
        last: optText(100),
        preferred: optText(100),
      })
      .optional(),
    gender: code.optional(),
    bloodGroup: z.enum(BLOOD_GROUPS).nullable().optional(),
    ...dobFields,
    contact: contactInfo.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to change');

export const statusBody = z.strictObject({
  status: z.enum(['active', 'inactive', 'deceased', 'archived']),
  reason: z.string().trim().max(300).optional(),
  deceasedAt: isoDate.optional(),
});

export const medicalBody = z
  .strictObject({
    allergies: z
      .array(
        z.strictObject({
          substance: text(150),
          reaction: optText(200),
          severity: z.enum(['mild', 'moderate', 'severe', 'unknown']).optional(),
          status: z.enum(['active', 'inactive']).optional(),
        }),
      )
      .max(30)
      .optional(),
    alerts: z
      .array(
        z.strictObject({
          text: text(200),
          severity: z.enum(['info', 'warning', 'critical']).optional(),
        }),
      )
      .max(20)
      .optional(),
    conditions: z
      .array(z.strictObject({ text: text(200) }))
      .max(30)
      .optional(),
    emergencyNotes: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one section');

export const associationBody = z.strictObject({
  facilityId: objectId(),
  departmentId: objectId().optional(),
});
export const portalBody = z.strictObject({ email: z.email().max(254).optional() });
export const previewMergeBody = z.strictObject({ duplicatePatientId: objectId() });
export const mergeBody = z.strictObject({
  duplicatePatientId: objectId(),
  reason: text(300, 10),
  confirmMrn: text(40),
  fillFields: z.array(z.string().max(40)).max(10).optional(),
});
export const documentDeleteBody = z.strictObject({ reason: z.string().trim().max(300).optional() });

export const listSchema = listQuery({
  sortable: ['name', 'mrn', 'createdAt', 'dateOfBirth', 'lastActivityAt', 'status'],
  defaultSort: '-createdAt',
  filters: {
    status: z.enum(PATIENT_STATUSES).optional(),
    gender: code.optional(),
    facilityId: objectId().optional(),
    mrn: z.string().trim().max(40).optional(),
    mobile: z.string().trim().max(30).optional(),
    email: z.string().trim().max(254).optional(),
    identifier: z.string().trim().min(3).max(60).optional(),
    identifierType: code.optional(),
    dob: isoDate.optional(),
    registeredFrom: isoDate.optional(),
    registeredTo: isoDate.optional(),
  },
}).refine((q) => !q.identifier || q.identifierType, {
  path: ['identifierType'],
  message: 'Say which identification type to search',
});

export const timelineQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  type: z.enum(TIMELINE_EVENT_TYPE_CODES).optional(),
});

export const uploadQuery = z.object({
  filename: z.string().trim().min(1).max(150),
  classification: z.enum(DOCUMENT_CLASSIFICATIONS).default('other'),
  title: z.string().trim().max(150).optional(),
});

export const idParams = z.object({ id: objectId() });
export const contactParams = z.object({ id: objectId(), contactId: objectId() });
export const identifierParams = z.object({ id: objectId(), identifierId: objectId() });
export const documentParams = z.object({ id: objectId(), documentId: objectId() });
export const formOptionsQuery = z.object({ facilityId: objectId().optional() });
