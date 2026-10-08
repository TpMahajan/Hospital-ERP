import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { allOf } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { nextNumber } from '../numbering/counter.model.js';
import { ClinicalOrder } from './clinical.models.js';

/**
 * Clinical order FOUNDATION (ADR-0028): the generic request one clinician makes of another service. This phase can create and
 * cancel a request; accepting, performing and resulting belong to the owning module (laboratory, radiology, pharmacy),
 * which will extend `status` and reference the order's `_id`. Audit and timeline carry the order TYPE, never its description.
 */
export function createOrderService({ audit, guards, ctx, providers, timeline, db }) {
  const dto = (o, names) => ({
    id: String(o._id),
    number: o.number,
    encounterId: String(o.encounterId),
    type: o.type,
    description: o.description,
    priority: o.priority,
    clinicalNotes: o.clinicalNotes ?? null,
    catalogCode: o.catalogCode ?? null,
    status: o.status,
    orderedBy: names?.get(String(o.orderedBy)) ?? { id: String(o.orderedBy) },
    requestedAt: o.requestedAt,
    cancelledAt: o.cancelledAt ?? null,
    cancelReason: o.cancelReason ?? null,
  });

  async function create(access, encounterId, body) {
    // Laboratory and radiology are ordered from the investigation catalog and followed by their own workflow (ADR-0032).
    if (body.type === 'lab' || body.type === 'radiology')
      throw validationError([
        {
          path: 'type',
          message:
            'Laboratory and radiology investigations are ordered from the diagnostics catalog',
          code: 'use_diagnostic_orders',
        },
      ]);
    const e = await ctx.open(access, encounterId, {
      read: 'clinical.order.read',
      write: 'clinical.order.create',
      author: true,
      allow: ['in_consultation'],
    });
    const doc = await db.withTransaction(async (session) => {
      const o = new ClinicalOrder({
        ...ctx.scopeOf(e),
        orderedBy: access.userId,
        number: await nextNumber(e.organizationId, 'clinical_order.number', 'ORD', { session }),
        type: body.type,
        description: body.description,
        priority: body.priority,
        clinicalNotes: body.clinicalNotes,
        catalogCode: body.catalogCode,
        requestedAt: new Date(),
      });
      await o.save({ session });
      await timeline.record(
        {
          organizationId: e.organizationId,
          patientId: e.patientId,
          facilityId: e.facilityId,
          actorUserId: access.userId,
          type: 'clinical_order.requested',
          summary: `${body.type[0].toUpperCase()}${body.type.slice(1)} order ${o.number} requested`,
          ref: { type: 'encounter', id: String(e._id) },
        },
        { session },
      );
      return o;
    });
    await audit.record({
      event: AUDIT_EVENTS.CLINICAL_ORDER_REQUESTED,
      organizationId: doc.organizationId,
      facilityId: doc.facilityId,
      target: { type: 'ClinicalOrder', id: doc._id },
      metadata: {
        number: doc.number,
        type: doc.type,
        priority: doc.priority,
        encounterId: String(doc.encounterId),
      },
    });
    return dto(doc, await providers.names([access.userId]));
  }

  async function list(access, encounterId) {
    const e = await ctx.open(access, encounterId, { read: 'clinical.order.read' });
    const items = await ClinicalOrder.find({ encounterId: e._id })
      .sort({ requestedAt: -1, _id: 1 })
      .limit(100)
      .lean();
    const names = await providers.names(items.map((o) => o.orderedBy));
    return { items: items.map((o) => dto(o, names)) };
  }

  async function cancel(access, id, { reason }) {
    const o = await ClinicalOrder.findOne({ _id: id });
    if (!o || !access.can('clinical.order.read', ctx.targetOf(o)))
      throw notFound('Order not found');
    if (o.diagnosticOrderId)
      throw conflict('Cancel this investigation from the diagnostics workspace', {
        details: [
          { path: 'status', message: 'Managed by diagnostics', code: 'managed_by_diagnostics' },
        ],
      });
    if (!access.can('clinical.order.cancel', ctx.targetOf(o)))
      await guards.deny('clinical.order.cancel', ctx.targetOf(o));
    if (String(o.orderedBy) !== String(access.userId))
      await guards.deny('clinical.order.cancel', ctx.targetOf(o), { reason: 'not_orderer' });
    const res = await ClinicalOrder.findOneAndUpdate(
      { _id: o._id, status: 'requested' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: access.userId,
          cancelReason: reason,
        },
      },
      { returnDocument: 'after' },
    );
    if (!res)
      throw conflict('This order can no longer be cancelled', {
        details: [{ path: 'status', message: `Order is ${o.status}`, code: 'invalid_transition' }],
      });
    await audit.record({
      event: AUDIT_EVENTS.CLINICAL_ORDER_CANCELLED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'ClinicalOrder', id: o._id },
      reason,
      metadata: { number: o.number, type: o.type },
    });
    return dto(res, await providers.names([res.orderedBy]));
  }

  async function recentForPatient(access, patientId, { limit }) {
    const items = await ClinicalOrder.find(
      allOf(scopeFilter(access, 'clinical.order.read'), { patientId }),
    )
      .sort({ requestedAt: -1, _id: 1 })
      .limit(limit)
      .lean();
    const names = await providers.names(items.map((o) => o.orderedBy));
    return items.map((o) => dto(o, names));
  }

  async function repoint(session, fromId, toId) {
    const res = await ClinicalOrder.updateMany(
      { patientId: fromId },
      { $set: { patientId: toId } },
      { session },
    );
    return { clinicalOrders: res.modifiedCount };
  }

  return { create, list, cancel, recentForPatient, repoint };
}
