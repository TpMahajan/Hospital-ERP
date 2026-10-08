import { REALTIME_EVENTS } from '@hospital-erp/shared';

/**
 * Real-time signals for the OPD workflow (ADR-0027). Payloads are SIGNALS — ids, statuses and the token label — never a
 * name, MRN or clinical text. A client that receives one refetches through the permission-checked REST API, so the
 * socket cannot become a side channel around authorization. Rooms are the permission-gated `<scope>#queue|appointments|
 * encounters` rooms (see core/realtime/gateway.js): only users holding `queue.read` / `appointment.read` /
 * `encounter.read` for that facility or department are ever joined.
 *
 * Emission is best effort and happens AFTER the database commit; a failed or disabled socket layer never fails the
 * business operation (the queue board also refreshes on a timer and on reconnect).
 */
export function createVisitEvents({ realtime, logger }) {
  const target = (r) => ({
    organizationId: r.organizationId,
    facilityId: r.facilityId,
    departmentId: r.departmentId,
  });
  const id = (v) => (v ? String(v) : null);
  const safely = (fn) => {
    try {
      fn();
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'realtime emit failed');
    }
  };

  return {
    queue(entry, change = 'updated') {
      safely(() =>
        realtime.emitToChannel('queue', target(entry), REALTIME_EVENTS.QUEUE_CHANGED, {
          id: id(entry._id),
          change,
          status: entry.status,
          tokenLabel: entry.tokenLabel,
          priority: entry.priority,
          facilityId: id(entry.facilityId),
          departmentId: id(entry.departmentId),
          providerId: id(entry.providerId),
          encounterId: id(entry.encounterId),
          at: new Date().toISOString(),
        }),
      );
    },
    appointment(appointment) {
      safely(() =>
        realtime.emitToChannel(
          'appointments',
          target(appointment),
          REALTIME_EVENTS.APPOINTMENT_CHANGED,
          {
            id: id(appointment._id),
            status: appointment.status,
            facilityId: id(appointment.facilityId),
            departmentId: id(appointment.departmentId),
            providerId: id(appointment.providerId),
            localDate: appointment.localDate,
            at: new Date().toISOString(),
          },
        ),
      );
    },
    encounter(encounter) {
      safely(() =>
        realtime.emitToChannel('encounters', target(encounter), REALTIME_EVENTS.ENCOUNTER_CHANGED, {
          id: id(encounter._id),
          status: encounter.status,
          facilityId: id(encounter.facilityId),
          departmentId: id(encounter.departmentId),
          providerId: id(encounter.providerId),
          at: new Date().toISOString(),
        }),
      );
    },
  };
}
