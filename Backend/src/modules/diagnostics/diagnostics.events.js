import { REALTIME_EVENTS } from '@hospital-erp/shared';
import { orderingTarget, performingTarget } from './diagnostics.dto.js';

/**
 * Real-time signals for diagnostics (ADR-0036). Payloads are SIGNALS — ids, a status and a change label, never a patient
 * name, an investigation, a value or a finding. A client that receives one refetches through the permission-checked REST
 * API, so the socket cannot become a side channel around authorization.
 *
 *   laboratory.item.changed   → `<scope>#laboratory`  (permission `lab.read`, at the PERFORMING department)
 *   radiology.study.changed   → `<scope>#radiology`   (permission `radiology.read`, at the PERFORMING department)
 *   diagnostic.result.ready   → `<scope>#diagnostics` (permission `diagnostic.result.read`, at the ORDERING department)
 *
 * Emission is best effort and happens AFTER the database commit; a failed or disabled socket layer (or a missing Redis)
 * never fails the business operation — the worklists also refresh on a timer and on reconnect.
 */
export function createDiagnosticEvents({ realtime, logger }) {
  const id = (v) => (v ? String(v) : null);
  const safely = (fn) => {
    try {
      fn();
    } catch (err) {
      logger.warn({ err: { message: err.message } }, 'realtime emit failed');
    }
  };

  return {
    /** A laboratory work item (or its order/specimen) changed. */
    lab(rec, change, extra = {}) {
      safely(() =>
        realtime.emitToChannel('laboratory', performingTarget(rec), REALTIME_EVENTS.LAB_CHANGED, {
          orderId: id(rec.orderId ?? rec._id),
          itemId: id(rec.itemId ?? null),
          change,
          status: rec.status ?? null,
          facilityId: id(rec.facilityId),
          at: new Date().toISOString(),
          ...extra,
        }),
      );
    },
    radiology(rec, change, extra = {}) {
      safely(() =>
        realtime.emitToChannel(
          'radiology',
          performingTarget(rec),
          REALTIME_EVENTS.RADIOLOGY_CHANGED,
          {
            orderId: id(rec.orderId ?? rec._id),
            studyId: id(rec.studyId ?? null),
            itemId: id(rec.itemId ?? null),
            change,
            status: rec.status ?? null,
            facilityId: id(rec.facilityId),
            at: new Date().toISOString(),
            ...extra,
          },
        ),
      );
    },
    /** A verified result/report is available (or amended) for the ordering clinicians. */
    resultReady(item, change = 'verified') {
      safely(() =>
        realtime.emitToChannel(
          'diagnostics',
          orderingTarget(item),
          REALTIME_EVENTS.DIAGNOSTIC_RESULT_READY,
          {
            orderId: id(item.orderId),
            itemId: id(item._id),
            type: item.type,
            change,
            facilityId: id(item.facilityId),
            at: new Date().toISOString(),
          },
        ),
      );
    },
  };
}
