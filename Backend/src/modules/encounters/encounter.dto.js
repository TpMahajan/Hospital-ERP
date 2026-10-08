import { toIdentity } from '../patients/patient-identity.js';

const id = (v) => (v ? String(v) : null);

/**
 * An encounter as STAFF see it. Deliberately OPERATIONAL: who, where, when, status. The consultation text, vitals,
 * diagnoses, notes and prescriptions are separate resources behind their own permissions (`clinical.read`, `vitals.read`,
 * …), so a receptionist who may see that a visit exists never receives its clinical content (Phase 3 brief §26).
 */
export function toEncounterDto(
  e,
  { patient, provider, facility, department, appointment, queue, access, now = new Date() } = {},
) {
  const target = {
    organizationId: e.organizationId,
    facilityId: e.facilityId,
    departmentId: e.departmentId,
  };
  const can = (perm) => (access ? access.can(perm, target) : false);
  const open = ['waiting', 'in_consultation'].includes(e.status);
  const actions = [];
  if (e.status === 'waiting' && can('encounter.update') && can('clinical.write'))
    actions.push('start');
  if (e.status === 'in_consultation' && can('encounter.complete') && can('clinical.write'))
    actions.push('complete');
  if (open && can('encounter.update')) actions.push('cancel');
  return {
    id: String(e._id),
    number: e.number,
    status: e.status,
    type: e.type,
    source: e.source,
    priority: e.priority,
    reason: e.reason ?? null,
    localDate: e.localDate,
    registeredAt: e.registeredAt,
    waitingAt: e.waitingAt ?? null,
    startedAt: e.startedAt ?? null,
    completedAt: e.completedAt ?? null,
    cancelledAt: e.cancelledAt ?? null,
    cancelReason: e.cancelReason ?? null,
    patient: patient ? toIdentity(patient, access, now) : { id: String(e.patientId) },
    provider: provider ?? (e.providerId ? { id: String(e.providerId) } : null),
    facility: { id: String(e.facilityId), name: facility?.name ?? null },
    department: { id: String(e.departmentId), name: department?.name ?? null },
    appointment: appointment
      ? {
          id: String(appointment._id),
          number: appointment.number,
          startTime: appointment.startTime,
          localDate: appointment.localDate,
        }
      : e.appointmentId
        ? { id: String(e.appointmentId) }
        : null,
    queue: queue
      ? { id: String(queue._id), tokenLabel: queue.tokenLabel, status: queue.status }
      : e.queueEntryId
        ? { id: id(e.queueEntryId) }
        : null,
    payer: { kind: e.payer?.kind ?? 'self', reference: e.payer?.reference ?? null },
    // what this caller may do to the encounter itself — UX hints; the API re-checks every action
    actions,
    permissions: {
      clinicalRead: can('clinical.read'),
      clinicalWrite: can('clinical.write'),
      vitalsRead: can('vitals.read'),
      vitalsWrite: can('vitals.write'),
      diagnosisRead: can('diagnosis.read'),
      diagnosisWrite: can('diagnosis.write'),
      prescriptionRead: can('prescription.read'),
      prescriptionWrite: can('prescription.write'),
      orderRead: can('clinical.order.read'),
      orderCreate: can('clinical.order.create'),
    },
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}
