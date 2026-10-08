import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { notFound } from '../../core/errors/app-error.js';
import { Patient } from './patient.model.js';
import { toSelfDto } from './patient.dto.js';

/**
 * Patient self-service (ADR-0020). A patient's login resolves to THEIR record by the server-side link
 * (`users.patientId` ⇄ `patients.userId`, both must agree). No patient id is ever read from the request, so a patient
 * cannot "change the id" to see someone else. Staff endpoints are not reachable by patients (they hold only `self.*`).
 * Guardians/attendants get no access in Phase 2: a relationship is a contact record, not an authority.
 */
export function createPatientSelfService({ patients, documents }) {
  async function resolve(auth) {
    const user = auth.user;
    if (user.userType !== 'patient' || !user.patientId)
      throw notFound('No patient record is linked to this account');
    const patient = await Patient.findOne({ _id: user.patientId, deletedAt: null });
    if (!patient || String(patient.userId) !== String(user._id) || patient.status === 'merged') {
      throw notFound('No patient record is linked to this account');
    }
    return patient;
  }

  async function profile(auth) {
    const patient = await resolve(auth);
    await patients.auditPatient(AUDIT_EVENTS.PATIENT_VIEWED, patient, {
      metadata: { via: 'self' },
    });
    return toSelfDto(patient);
  }

  /** Light link summary for `/auth/me`: who is this login? */
  async function link(auth) {
    if (auth.user.userType !== 'patient' || !auth.user.patientId) return null;
    const p = await Patient.findOne(
      { _id: auth.user.patientId, userId: auth.user._id, deletedAt: null },
      { mrn: 1, status: 1 },
    ).lean();
    return p ? { id: String(p._id), mrn: p.mrn, status: p.status } : null;
  }

  async function documentList(auth) {
    return documents.selfList(await resolve(auth));
  }

  async function documentUrl(auth, documentId) {
    return documents.selfUrl(await resolve(auth), documentId);
  }

  return { resolve, profile, link, documentList, documentUrl };
}
