import { inList } from '../../core/db/query.js';
import { notFound } from '../../core/errors/app-error.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { coversAny } from '../rbac/delegation.js';
import { Patient } from '../patients/patient.model.js';
import { toIdentity } from '../patients/patient-identity.js';
import { patientElements } from '../patients/patient.rules.js';
import { Encounter } from '../encounters/encounter.model.js';

/**
 * The patient's clinical overview for the clinical workspace (`/clinical/patients/:patientId`). Every section is gated by its
 * OWN permission and scoped by `scopeFilter` — a nurse sees vitals, a receptionist sees visits only. The patient is "found"
 * for the caller only if they can see the demographic record or hold an encounter of this patient in their scope; otherwise 404.
 */
export function createClinicalSummaryService({
  encounters,
  vitals,
  diagnoses,
  prescriptions,
  orders,
}) {
  async function summary(access, patientId) {
    const patient = await Patient.findOne({ _id: patientId, deletedAt: null });
    if (!patient) throw notFound('Patient not found');
    const visible = coversAny(access, 'patient.read', patientElements(patient));
    const encounterFilter = allOf(scopeFilter(access, 'encounter.read'), {
      patientId: patient._id,
    });
    const [recent, open] = await Promise.all([
      Encounter.find(encounterFilter).sort({ registeredAt: -1, _id: 1 }).limit(15).lean(),
      Encounter.findOne(
        allOf(encounterFilter, { status: inList(['waiting', 'in_consultation']) }),
        { _id: 1 },
      ).lean(),
    ]);
    if (!visible && !recent.length) throw notFound('Patient not found');
    const has = (p) => access.hasPermission(p);
    const [encounterDtos, trend, dx, rx, ord] = await Promise.all([
      encounters.decorate(access, recent),
      has('vitals.read') ? vitals.trend(access, patient._id, { limit: 20 }) : null,
      has('diagnosis.read') ? diagnoses.recentForPatient(access, patient._id, { limit: 15 }) : null,
      has('prescription.read')
        ? prescriptions.recentForPatient(access, patient._id, { limit: 10 })
        : null,
      has('clinical.order.read')
        ? orders.recentForPatient(access, patient._id, { limit: 10 })
        : null,
    ]);
    return {
      patient: toIdentity(patient, access),
      openEncounterId: open ? String(open._id) : null,
      encounters: encounterDtos,
      vitals: trend?.items ?? null,
      diagnoses: dx,
      prescriptions: rx,
      orders: ord,
      canViewPatientRecord: visible,
    };
  }
  return { summary };
}
