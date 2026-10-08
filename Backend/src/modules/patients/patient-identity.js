import { inList } from '../../core/db/query.js';
import { coversAny } from '../rbac/delegation.js';
import { Patient } from './patient.model.js';
import { displayName, maskPhone } from './patient.dto.js';
import { describeAge, isoDate, patientElements } from './patient.rules.js';

/**
 * The compact patient IDENTITY every clinical screen shows (appointment cards, queue, encounter header): who is this,
 * how old, which MRN, any safety alerts. One function, so the shape — and what is withheld — cannot drift between modules.
 *
 *  - name, MRN, gender, age, status: shown to anyone who reached the record through a clinical/operational permission;
 *  - mobile (full) and alerts: only when the viewer also holds `patient.read` over the patient (the Phase 2 rule), otherwise
 *    the mobile is masked and alerts are omitted;
 *  - never: identifiers, address, insurance, contacts, documents.
 */
export const IDENTITY_SELECT =
  'mrn name gender dateOfBirth dobPrecision status contact.mobile photoDocumentId medical.alerts organizationId associations facilityIds departmentIds userId';

export function toIdentity(p, access, now = new Date()) {
  const privileged = access ? coversAny(access, 'patient.read', patientElements(p)) : false;
  return {
    id: String(p._id),
    mrn: p.mrn,
    displayName: displayName(p.name),
    gender: p.gender,
    age: describeAge(p, now),
    dateOfBirth: privileged ? isoDate(p.dateOfBirth) : null,
    status: p.status,
    mobile: privileged ? (p.contact?.mobile ?? null) : null,
    mobileMasked: maskPhone(p.contact?.mobile),
    hasPhoto: Boolean(p.photoDocumentId),
    alerts: privileged
      ? (p.medical?.alerts ?? []).map((a) => ({ text: a.text, severity: a.severity }))
      : [],
  };
}

/** Load identity documents for many patients at once (one query), keyed by id. */
export async function loadIdentityPatients(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const docs = await Patient.find({ _id: inList(unique) })
    .select(IDENTITY_SELECT)
    .lean();
  return new Map(docs.map((p) => [String(p._id), p]));
}
