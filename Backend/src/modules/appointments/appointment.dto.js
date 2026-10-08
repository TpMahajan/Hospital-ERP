import { APPOINTMENT_TRANSITIONS, canTransition } from '@hospital-erp/shared';
import { toIdentity } from '../patients/patient-identity.js';
import { localDateOf } from '../../core/time/zoned.js';

const id = (v) => (v ? String(v) : null);

/**
 * What a STAFF caller sees. `actions` is a UX hint computed from the status table and the caller's permissions — the API
 * re-checks everything; hiding a button is never the control.
 */
export function toAppointmentDto(
  a,
  { patient, provider, facility, department, access, now = new Date() } = {},
) {
  const target = {
    organizationId: a.organizationId,
    facilityId: a.facilityId,
    departmentId: a.departmentId,
  };
  const can = (perm) => (access ? access.can(perm, target) : false);
  const from = a.status;
  const started = a.startAt <= now;
  const actions = [];
  if (canTransition(APPOINTMENT_TRANSITIONS, from, 'confirmed') && can('appointment.update'))
    actions.push('confirm');
  // check-in opens on the day of the appointment (the API enforces the same rule)
  const isToday = localDateOf(now, a.timezone) === a.localDate;
  if (canTransition(APPOINTMENT_TRANSITIONS, from, 'checked_in') && isToday && can('opd.checkin'))
    actions.push('check_in');
  if (['scheduled', 'confirmed'].includes(from) && can('appointment.update'))
    actions.push('reschedule');
  if (['scheduled', 'confirmed'].includes(from) && can('appointment.cancel'))
    actions.push('cancel');
  if (['scheduled', 'confirmed'].includes(from) && started && can('appointment.manage'))
    actions.push('no_show');
  if (
    ['scheduled', 'confirmed', 'checked_in', 'in_progress'].includes(from) &&
    can('appointment.update')
  )
    actions.push('edit');
  return {
    id: String(a._id),
    number: a.number,
    status: a.status,
    type: a.type,
    source: a.source,
    startAt: a.startAt,
    endAt: a.endAt,
    localDate: a.localDate,
    startTime: a.startTime,
    timezone: a.timezone,
    reason: a.reason ?? null,
    notes: a.notes ?? null,
    patient: patient ? toIdentity(patient, access, now) : { id: String(a.patientId) },
    provider: provider ?? { id: String(a.providerId) },
    facility: { id: String(a.facilityId), name: facility?.name ?? null },
    department: { id: String(a.departmentId), name: department?.name ?? null },
    encounterId: id(a.encounterId),
    checkedInAt: a.checkedInAt ?? null,
    confirmedAt: a.confirmedAt ?? null,
    cancellation: a.cancellation?.at
      ? { at: a.cancellation.at, by: id(a.cancellation.by), reason: a.cancellation.reason ?? null }
      : null,
    rescheduledFromId: id(a.rescheduledFromId),
    rescheduledToId: id(a.rescheduledToId),
    history: (a.history ?? []).map((h) => ({
      from: h.from ?? null,
      to: h.to,
      at: h.at,
      by: id(h.by),
      reason: h.reason ?? null,
    })),
    actions,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/**
 * What the PATIENT sees about their own appointment. Deliberately narrow: no internal notes, no staff ids, no history,
 * no cancellation reason text (staff comments are internal) — only whether the hospital or the patient cancelled.
 */
export function toSelfAppointmentDto(a, { provider, facility, department, patientUserId }) {
  const cancelled = a.status === 'cancelled';
  return {
    id: String(a._id),
    number: a.number,
    status: a.status,
    type: a.type,
    startAt: a.startAt,
    endAt: a.endAt,
    localDate: a.localDate,
    startTime: a.startTime,
    timezone: a.timezone,
    reason: a.reason ?? null,
    provider: provider
      ? { displayName: provider.displayName, designation: provider.designation }
      : null,
    department: { name: department?.name ?? null },
    facility: {
      name: facility?.name ?? null,
      address: facility?.address ?? null,
      phone: facility?.contact?.phone ?? null,
    },
    checkedInAt: a.checkedInAt ?? null,
    cancelledBy: cancelled
      ? patientUserId && String(a.cancellation?.by) === String(patientUserId)
        ? 'patient'
        : 'hospital'
      : null,
    rescheduledToId: id(a.rescheduledToId),
  };
}
