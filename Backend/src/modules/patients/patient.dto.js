import { describeAge, isoDate, maskTail, normalizePhone } from './patient.rules.js';

/**
 * Response shapes. Whitelisted field by field — a patient document is never serialised wholesale, so derived keys
 * (`keys`, `sortName`, `searchTokens`, identifier keys), user links and internal flags can never leak.
 * Identifier values are masked unless their type is explicitly non-sensitive; list views show only a masked mobile.
 */

export const displayName = (n = {}) => [n.first, n.middle, n.last].filter(Boolean).join(' ') || '—';

export const maskPhone = (raw) => {
  const p = raw && normalizePhone(raw);
  return p ? maskTail(p.normalized.replace(/^\+/, ''), 4) : null;
};

const id = (v) => (v ? String(v) : null);

const identifierDto = (i) => ({
  id: String(i._id),
  type: i.type,
  value: i.sensitive === false ? i.value : maskTail(i.value),
  masked: i.sensitive !== false,
  status: i.status,
  unique: Boolean(i.unique),
  issuer: i.issuer ?? null,
  createdAt: i.createdAt,
});

export const contactDto = (c) => ({
  id: String(c._id),
  kind: c.kind,
  name: c.name,
  relationship: c.relationship,
  phone: c.phone,
  alternatePhone: c.alternatePhone ?? null,
  address: c.address ?? null,
  priority: c.priority,
  status: c.status,
  isLegalGuardian: Boolean(c.isLegalGuardian),
  relatedPatientId: id(c.relatedPatientId),
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

const insuranceDto = (i) => ({
  id: String(i._id),
  provider: i.provider,
  policyNumber: i.policyNumber ?? null,
  memberId: i.memberId ?? null,
  validFrom: isoDate(i.validFrom),
  validTo: isoDate(i.validTo),
  status: i.status,
});

export const medicalDto = (m = {}) => ({
  allergies: (m.allergies ?? []).map((a) => ({
    id: String(a._id),
    substance: a.substance,
    reaction: a.reaction ?? null,
    severity: a.severity,
    status: a.status,
  })),
  alerts: (m.alerts ?? []).map((a) => ({ id: String(a._id), text: a.text, severity: a.severity })),
  conditions: (m.conditions ?? []).map((c) => ({ id: String(c._id), text: c.text })),
  emergencyNotes: m.emergencyNotes ?? null,
  updatedAt: m.updatedAt ?? null,
});

const base = (p, now) => ({
  id: String(p._id),
  mrn: p.mrn,
  status: p.status,
  name: {
    first: p.name.first,
    middle: p.name.middle ?? null,
    last: p.name.last ?? null,
    preferred: p.name.preferred ?? null,
  },
  displayName: displayName(p.name),
  gender: p.gender,
  dateOfBirth: isoDate(p.dateOfBirth),
  dobPrecision: p.dobPrecision,
  age: describeAge(p, now),
});

/** Compact row for lists/search. */
export function toPatientListItem(p, { facilityNames = new Map(), now = new Date() } = {}) {
  return {
    ...base(p, now),
    mobileMasked: maskPhone(p.contact?.mobile),
    facilities: (p.facilityIds ?? []).map((f) => ({
      id: String(f),
      name: facilityNames.get(String(f)) ?? null,
    })),
    lastActivityAt: p.lastActivityAt ?? p.createdAt,
    createdAt: p.createdAt,
  };
}

/** Full staff view (the caller already passed authorization and scope checks). */
export function toPatientDto(p, { facilityNames = new Map(), now = new Date() } = {}) {
  return {
    ...base(p, now),
    organizationId: String(p.organizationId),
    bloodGroup: p.bloodGroup ?? null,
    contact: {
      mobile: p.contact?.mobile ?? null,
      mobileMasked: maskPhone(p.contact?.mobile),
      alternatePhone: p.contact?.alternatePhone ?? null,
      email: p.contact?.email ?? null,
      address: p.contact?.address ?? null,
    },
    identifiers: (p.identifiers ?? []).map(identifierDto),
    contacts: (p.contacts ?? []).map(contactDto),
    insurance: (p.insurance ?? []).map(insuranceDto),
    medical: medicalDto(p.medical),
    photoDocumentId: id(p.photoDocumentId),
    associations: (p.associations ?? []).map((a) => ({
      facilityId: String(a.facilityId),
      facilityName: facilityNames.get(String(a.facilityId)) ?? null,
      departmentId: id(a.departmentId),
      since: a.since ?? null,
    })),
    registration: p.registration?.at
      ? {
          facilityId: id(p.registration.facilityId),
          facilityName: facilityNames.get(String(p.registration.facilityId)) ?? null,
          at: p.registration.at,
          duplicateReviewed: Boolean(p.registration.duplicateOverride?.level),
        }
      : null,
    portalLinked: Boolean(p.userId),
    statusChangedAt: p.statusChangedAt ?? null,
    statusReason: p.statusReason ?? null,
    deceasedAt: isoDate(p.deceasedAt),
    archivedAt: p.archivedAt ?? null,
    archiveReason: p.archiveReason ?? null,
    mergedIntoPatientId: id(p.mergedIntoPatientId),
    mergedAt: p.mergedAt ?? null,
    mergeReason: p.mergeReason ?? null,
    mergedFromPatientIds: (p.mergedFromPatientIds ?? []).map(String),
    lastActivityAt: p.lastActivityAt ?? p.createdAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** What a patient sees about themself in the app: identity, contact, emergency contacts, identifiers (masked). */
export function toSelfDto(p, { now = new Date() } = {}) {
  return {
    ...base(p, now),
    bloodGroup: p.bloodGroup ?? null,
    contact: {
      mobile: p.contact?.mobile ?? null,
      alternatePhone: p.contact?.alternatePhone ?? null,
      email: p.contact?.email ?? null,
      address: p.contact?.address ?? null,
    },
    identifiers: (p.identifiers ?? []).filter((i) => i.status === 'active').map(identifierDto),
    emergencyContacts: (p.contacts ?? []).filter((c) => c.status === 'active').map(contactDto),
    insurance: (p.insurance ?? []).filter((i) => i.status === 'active').map(insuranceDto),
    medical: medicalDto(p.medical),
    photoDocumentId: id(p.photoDocumentId),
  };
}
