import mongoose from 'mongoose';
import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { between, inList } from '../../core/db/query.js';
import { conflict, validationError } from '../../core/errors/app-error.js';
import { allOf, paginate } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { nextNumber } from '../numbering/counter.model.js';
import { ClinicalOrder } from '../clinical/clinical.models.js';
import {
  PRIORITY_RANK,
  orderingTarget,
  performingTarget,
  toAttachmentDto,
  toReportDto,
  toResultDto,
  toStudyDto,
} from './diagnostics.dto.js';
import {
  DiagnosticAttachment,
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReport,
  DiagnosticReview,
  DiagnosticVersion,
  LabResult,
  RadiologyStudy,
  Specimen,
} from './diagnostics.models.js';

const TYPE_LABEL = { laboratory: 'Laboratory', radiology: 'Radiology' };
const CLINICAL_TYPE = { laboratory: 'lab', radiology: 'radiology' };
const invalid = (path, message, code = 'invalid') => ({ path, message, code });

/**
 * Diagnostic orders (ADR-0032, ADR-0033): placing, editing, cancelling, accepting and rejecting an order, and the order
 * lists and detail for both authorization sides. An order's status is derived from its items by the shared roll-up; this
 * service never writes `status` directly except through `core.recompute`.
 */
export function createDiagnosticOrderService({ audit, guards, ctx, core, catalog, events, db }) {
  // ------------------------------------------------------------------------------------------ placing

  async function place(access, body) {
    const e = await ctx.open(access, body.encounterId, {
      read: 'diagnostic.order.read',
      write: 'diagnostic.order.create',
      author: true,
      allow: ['in_consultation'],
    });
    const ids = body.items.map((i) => i.investigationId);
    if (new Set(ids.map(String)).size !== ids.length)
      throw validationError([
        invalid('items', 'An investigation can only be ordered once', 'duplicate'),
      ]);
    const entries = await catalog.resolveForOrder(e.organizationId, e.facilityId, body.type, ids);
    const departments = new Set(entries.map((c) => String(c.performingDepartmentId ?? '')));
    if (departments.size > 1)
      throw validationError([
        invalid(
          'items',
          'These investigations are done in different departments — order them separately',
          'mixed_performing_departments',
        ),
      ]);
    const performingDepartmentId = entries[0].performingDepartmentId ?? undefined;
    const rank = PRIORITY_RANK[body.priority];

    const order = await db.withTransaction(async (session) => {
      const number = await nextNumber(e.organizationId, 'diagnostic_order.number', 'DX', {
        session,
      });
      const now = new Date();
      const summary = entries
        .map((c) => c.shortName ?? c.name)
        .join(', ')
        .slice(0, 250);
      // Both ids are generated up front: the cross-links are immutable and must exist from the first write.
      const orderId = new mongoose.Types.ObjectId();
      const clinicalId = new mongoose.Types.ObjectId();
      await ClinicalOrder.create(
        [
          {
            _id: clinicalId,
            diagnosticOrderId: orderId,
            ...ctx.scopeOf(e),
            orderedBy: access.userId,
            number: await nextNumber(e.organizationId, 'clinical_order.number', 'ORD', { session }),
            type: CLINICAL_TYPE[body.type],
            description: `${TYPE_LABEL[body.type]} order ${number}: ${summary}`.slice(0, 300),
            priority: body.priority,
            clinicalNotes: body.clinicalIndication,
            requestedAt: now,
          },
        ],
        { session },
      );
      const [o] = await DiagnosticOrder.create(
        [
          {
            _id: orderId,
            ...ctx.scopeOf(e),
            performingDepartmentId,
            clinicalOrderId: clinicalId,
            number,
            type: body.type,
            priority: body.priority,
            priorityRank: rank,
            clinicalIndication: body.clinicalIndication,
            orderedBy: access.userId,
            itemCount: entries.length,
            placedAt: now,
          },
        ],
        { session },
      );
      await DiagnosticOrderItem.create(
        entries.map((c, index) => ({
          ...ctx.scopeOf(e),
          performingDepartmentId,
          orderId: o._id,
          seq: index + 1,
          investigationId: c._id,
          type: c.type,
          code: c.code,
          name: c.name,
          shortName: c.shortName,
          category: c.category,
          specimenType: c.specimenType,
          fastingRequired: c.fastingRequired,
          fastingHours: c.fastingHours,
          preparation: c.preparation,
          turnaroundMinutes: c.turnaroundMinutes,
          modality: c.modality,
          defaultBodyPart: c.defaultBodyPart,
          parameters: c.parameters,
          priority: body.priority,
          priorityRank: rank,
          orderedBy: access.userId,
        })),
        { session, ordered: true },
      );
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.order.created',
        summary: `${TYPE_LABEL[body.type]} order ${number} placed (${entries.length} investigation${entries.length === 1 ? '' : 's'})`,
      });
      return o;
    });

    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_PLACED,
      organizationId: order.organizationId,
      facilityId: order.facilityId,
      target: { type: 'DiagnosticOrder', id: order._id },
      metadata: {
        number: order.number,
        type: order.type,
        priority: order.priority,
        itemCount: order.itemCount,
        encounterId: String(order.encounterId),
      },
    });
    const emit = order.type === 'laboratory' ? events.lab : events.radiology;
    emit(order, 'placed');
    return (await core.decorateOrders(access, [order]))[0];
  }

  async function update(access, id, patch) {
    const o = await core.loadOrder(access, id, { via: 'ordering' });
    const target = orderingTarget(o);
    if (!access.can('diagnostic.order.update', target))
      await guards.deny('diagnostic.order.update', target);
    if (String(o.orderedBy) !== String(access.userId))
      await guards.deny('diagnostic.order.update', target, { reason: 'not_orderer' });
    const changed = [];
    await db.withTransaction(async (session) => {
      const fresh = await DiagnosticOrder.findOne({ _id: o._id }).session(session);
      if (!['placed', 'accepted'].includes(fresh.status))
        throw conflict('This order is already being worked on and can no longer be edited', {
          details: [
            { path: 'status', message: `Order is ${fresh.status}`, code: 'invalid_transition' },
          ],
        });
      changed.length = 0;
      if (patch.priority !== undefined && patch.priority !== fresh.priority) {
        fresh.priority = patch.priority;
        fresh.priorityRank = PRIORITY_RANK[patch.priority];
        await DiagnosticOrderItem.updateMany(
          { orderId: fresh._id },
          { $set: { priority: patch.priority, priorityRank: PRIORITY_RANK[patch.priority] } },
          { session },
        );
        changed.push('priority');
      }
      if (
        patch.clinicalIndication !== undefined &&
        patch.clinicalIndication !== fresh.clinicalIndication
      ) {
        fresh.clinicalIndication = patch.clinicalIndication;
        changed.push('clinicalIndication');
      }
      if (changed.length) {
        fresh.revision += 1;
        await fresh.save({ session });
        if (fresh.clinicalOrderId)
          await ClinicalOrder.updateOne(
            { _id: fresh.clinicalOrderId },
            { $set: { priority: fresh.priority, clinicalNotes: fresh.clinicalIndication } },
            { session },
          );
      }
    });
    if (changed.length) {
      await audit.record({
        event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_UPDATED,
        organizationId: o.organizationId,
        facilityId: o.facilityId,
        target: { type: 'DiagnosticOrder', id: o._id },
        metadata: { number: o.number, changedFields: changed },
      });
      (o.type === 'laboratory' ? events.lab : events.radiology)(o, 'updated');
    }
    return (await core.decorateOrders(access, [await DiagnosticOrder.findById(o._id)]))[0];
  }

  // ------------------------------------------------------------------------------------------ cancel / accept / reject

  async function cancel(access, id, { reason }) {
    const o = await core.loadOrder(access, id, { via: 'ordering' });
    const target = orderingTarget(o);
    if (!access.can('diagnostic.order.cancel', target))
      await guards.deny('diagnostic.order.cancel', target);
    if (String(o.orderedBy) !== String(access.userId))
      await guards.deny('diagnostic.order.cancel', target, { reason: 'not_orderer' });
    await db.withTransaction(async (session) => {
      const items = await DiagnosticOrderItem.find({ orderId: o._id }).session(session).lean();
      const live = items.filter((i) => !['cancelled', 'rejected'].includes(i.status));
      if (!live.length || live.some((i) => !core.CANCELLABLE.includes(i.status)))
        throw conflict('This order can no longer be cancelled — work on it has started', {
          details: [{ path: 'status', message: 'Work has started', code: 'invalid_transition' }],
        });
      const moved = await DiagnosticOrderItem.updateMany(
        { orderId: o._id, status: inList(core.CANCELLABLE) },
        { $set: { status: 'cancelled' } },
        { session },
      );
      if (moved.modifiedCount !== live.length)
        throw conflict('This order changed while you were cancelling it — reload and try again');
      await RadiologyStudy.updateMany(
        { orderId: o._id, status: 'scheduled' },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledBy: access.userId,
            cancelReason: 'Order cancelled',
          },
        },
        { session },
      );
      const now = new Date();
      await DiagnosticOrder.updateOne(
        { _id: o._id },
        { $set: { cancelledAt: now, cancelledBy: access.userId, cancelReason: reason } },
        { session },
      );
      if (o.clinicalOrderId)
        await ClinicalOrder.updateOne(
          { _id: o.clinicalOrderId },
          { $set: { cancelledAt: now, cancelledBy: access.userId, cancelReason: reason } },
          { session },
        );
      await core.recompute(session, o._id);
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.order.cancelled',
        summary: `${TYPE_LABEL[o.type]} order ${o.number} cancelled`,
      });
    });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_CANCELLED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticOrder', id: o._id },
      reason,
      metadata: { number: o.number, type: o.type },
    });
    (o.type === 'laboratory' ? events.lab : events.radiology)(o, 'cancelled');
    return (await core.decorateOrders(access, [await DiagnosticOrder.findById(o._id)]))[0];
  }

  async function accept(access, id) {
    const manage =
      (await DiagnosticOrder.findById(id, { type: 1 }).lean())?.type === 'radiology'
        ? 'radiology.manage'
        : 'lab.manage';
    const o = await core.loadForPerforming(access, id, manage);
    await db.withTransaction(async (session) => {
      const res = await DiagnosticOrder.findOneAndUpdate(
        { _id: o._id, status: 'placed', acceptedAt: null },
        { $set: { acceptedAt: new Date(), acceptedBy: access.userId }, $inc: { revision: 1 } },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This order has already been received or is no longer waiting', {
          details: [
            { path: 'status', message: 'Not awaiting acceptance', code: 'invalid_transition' },
          ],
        });
      await core.recompute(session, o._id);
    });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_ACCEPTED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticOrder', id: o._id },
      metadata: { number: o.number, type: o.type },
    });
    (o.type === 'laboratory' ? events.lab : events.radiology)(o, 'accepted');
    return (await core.decorateOrders(access, [await DiagnosticOrder.findById(o._id)]))[0];
  }

  async function reject(access, id, { reason }) {
    const type = (await DiagnosticOrder.findById(id, { type: 1 }).lean())?.type;
    const o = await core.loadForPerforming(
      access,
      id,
      type === 'radiology' ? 'radiology.manage' : 'lab.manage',
    );
    await db.withTransaction(async (session) => {
      const items = await DiagnosticOrderItem.find({ orderId: o._id }).session(session).lean();
      const live = items.filter((i) => !['cancelled', 'rejected'].includes(i.status));
      if (!live.length || live.some((i) => i.status !== 'placed'))
        throw conflict('Only an order whose work has not started can be rejected', {
          details: [{ path: 'status', message: 'Work has started', code: 'invalid_transition' }],
        });
      const moved = await DiagnosticOrderItem.updateMany(
        { orderId: o._id, status: 'placed' },
        { $set: { status: 'rejected' } },
        { session },
      );
      if (moved.modifiedCount !== live.length)
        throw conflict('This order changed — reload and try again');
      await DiagnosticOrder.updateOne(
        { _id: o._id },
        { $set: { rejectedAt: new Date(), rejectedBy: access.userId, rejectReason: reason } },
        { session },
      );
      await core.recompute(session, o._id);
    });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_REJECTED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticOrder', id: o._id },
      reason,
      metadata: { number: o.number, type: o.type },
    });
    await core.notifyOrderer(o, 'A diagnostic order was not accepted');
    (o.type === 'laboratory' ? events.lab : events.radiology)(o, 'rejected');
    return (await core.decorateOrders(access, [await DiagnosticOrder.findById(o._id)]))[0];
  }

  // ------------------------------------------------------------------------------------------ lists

  /** Resolve the free-text box: order number, accession number, MRN or patient name → a filter fragment. */
  async function searchFragment(q) {
    if (!q) return null;
    const t = q.trim();
    if (/^DX-\d{3,}$/i.test(t)) return { number: t.toUpperCase() };
    if (/^[LR]-[A-Za-z0-9]+-\d{6}-\d{4}$/i.test(t)) {
      const acc = t.toUpperCase();
      const [specimens, studies] = await Promise.all([
        Specimen.find({ accessionNumber: acc }, { orderId: 1 }).limit(5).lean(),
        RadiologyStudy.find({ accessionNumber: acc }, { orderId: 1 }).limit(5).lean(),
      ]);
      return { _id: inList([...specimens, ...studies].map((x) => x.orderId)) };
    }
    return core.patientSearch(t);
  }

  async function buildFilter(scope, q) {
    const parts = [scope];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ departmentId: q.departmentId });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.encounterId) parts.push({ encounterId: q.encounterId });
    if (q.type) parts.push({ type: q.type });
    if (q.priority) parts.push({ priority: q.priority });
    if (q.status?.length) parts.push({ status: inList(q.status) });
    if (q.providerId) parts.push({ orderedBy: q.providerId });
    if (q.mine) parts.push({ orderedBy: q.__userId });
    if (q.from || q.to)
      parts.push({
        placedAt: between(
          q.from ? new Date(`${q.from}T00:00:00.000Z`) : undefined,
          q.to ? new Date(`${q.to}T23:59:59.999Z`) : undefined,
        ),
      });
    if (q.investigationId) {
      const hits = await DiagnosticOrderItem.find(
        {
          investigationId: q.investigationId,
          ...(q.facilityId ? { facilityId: q.facilityId } : {}),
        },
        { orderId: 1 },
      )
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();
      parts.push({ _id: inList(hits.map((h) => h.orderId)) });
    }
    const search = await searchFragment(q.q);
    if (search) parts.push(search);
    return allOf(...parts);
  }

  async function listPage(access, scope, q) {
    const filter = await buildFilter(scope, { ...q, __userId: access.userId });
    const { items, total } = await paginate(DiagnosticOrder, {
      filter,
      sort: q.sort,
      page: q.page,
      limit: q.limit,
    });
    return { items: await core.decorateOrders(access, items), total };
  }

  /** Doctor-side list: orders in the caller's ORDERING scope. */
  async function list(access, q) {
    return listPage(access, scopeFilter(access, 'diagnostic.order.read'), q);
  }

  /** Worklist for the performing department: orders of `type` in the caller's PERFORMING scope. */
  async function listForPerforming(access, type, q) {
    const permission = type === 'laboratory' ? 'lab.read' : 'radiology.read';
    return listPage(
      access,
      allOf(scopeFilter(access, permission, { departmentField: 'performingDepartmentId' }), {
        type,
      }),
      { ...q, type },
    );
  }

  // ------------------------------------------------------------------------------------------ detail

  /** Which result content the caller may see for this order: nothing, verified only, or every state. */
  function contentVisibility(access, o) {
    const performing = performingTarget(o);
    const workers =
      o.type === 'laboratory'
        ? ['lab.result.write', 'lab.result.verify', 'lab.result.amend']
        : ['radiology.report.write', 'radiology.report.verify', 'radiology.report.amend'];
    if (workers.some((p) => access.can(p, performing))) return 'all';
    if (access.can('diagnostic.result.read', orderingTarget(o))) return 'verified';
    if (o.type === 'laboratory' && access.can('lab.report.read', performing)) return 'verified';
    return 'none';
  }

  async function get(access, id) {
    const o = await core.loadOrder(access, id);
    const [dto] = await core.decorateOrders(access, [o]);
    const visibility = contentVisibility(access, o);
    let content = null;
    if (visibility !== 'none') {
      const verifiedOnly = visibility === 'verified';
      const statusFilter = verifiedOnly ? { status: 'verified' } : {};
      if (o.type === 'laboratory') {
        const results = await LabResult.find({ orderId: o._id, ...statusFilter }).lean();
        const names = await core.names(
          results.flatMap((r) => [r.enteredBy, r.submittedBy, r.verifiedBy, r.amendedBy]),
        );
        content = {
          results: results.map((r) => toResultDto(r, { names, includeEntryTrail: !verifiedOnly })),
        };
      } else {
        const [studies, reports] = await Promise.all([
          RadiologyStudy.find({ orderId: o._id }).lean(),
          DiagnosticReport.find({ orderId: o._id, ...statusFilter }).lean(),
        ]);
        const names = await core.names([
          ...studies.map((s) => s.technicianId),
          ...reports.flatMap((r) => [r.authorId, r.submittedBy, r.verifiedBy, r.amendedBy]),
        ]);
        const reportById = new Map(reports.map((r) => [String(r.studyId), r]));
        content = {
          studies: studies.map((s) =>
            toStudyDto(s, { names, report: reportById.get(String(s._id)) }),
          ),
          reports: reports.map((r) => toReportDto(r, { names })),
        };
      }
      // Review state of the verified content (doctor workspace)
      const reviews = await DiagnosticReview.find({ orderId: o._id })
        .sort({ reviewedAt: -1 })
        .limit(60)
        .lean();
      const reviewerNames = await core.names(reviews.map((r) => r.reviewedBy));
      content.reviews = reviews.map((r) => ({
        itemId: String(r.itemId),
        subjectType: r.subjectType,
        contentVersion: r.contentVersion,
        reviewedBy: reviewerNames.get(String(r.reviewedBy)) ?? { id: String(r.reviewedBy) },
        reviewedAt: r.reviewedAt,
        note: r.note ?? null,
      }));
    }
    // Working documents are for the people doing the work; an ordering clinician sees them once something is completed.
    const showAttachments =
      visibility === 'all' ||
      (visibility === 'verified' && dto.items.some((i) => i.status === 'completed'));
    const attachments = showAttachments
      ? (
          await DiagnosticAttachment.find({ orderId: o._id, status: 'active' })
            .sort({ createdAt: -1 })
            .limit(50)
            .lean()
        ).map(toAttachmentDto)
      : [];
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ORDER_VIEWED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticOrder', id: o._id },
      metadata: { number: o.number, type: o.type, contentVisibility: visibility },
    });
    return { ...dto, contentVisibility: visibility, content, attachments };
  }

  /** Patient merge participant (ADR-0024): every diagnostics collection follows the surviving patient. */
  async function repoint(session, fromId, toId) {
    const out = {};
    const models = {
      diagnostic_orders: DiagnosticOrder,
      diagnostic_order_items: DiagnosticOrderItem,
      specimens: Specimen,
      laboratory_results: LabResult,
      radiology_studies: RadiologyStudy,
      diagnostic_reports: DiagnosticReport,
      diagnostic_reviews: DiagnosticReview,
      diagnostic_attachments: DiagnosticAttachment,
    };
    for (const [name, Model] of Object.entries(models)) {
      const res = await Model.updateMany(
        { patientId: fromId },
        { $set: { patientId: toId } },
        { session },
      );
      out[name] = res.modifiedCount;
    }
    // The append-only version history is re-pointed through the driver, outside the model's update guards (as the timeline is).
    const oid = (v) => new mongoose.Types.ObjectId(String(v)); // the raw driver does not cast
    const versions = await DiagnosticVersion.collection.updateMany(
      { patientId: oid(fromId) },
      { $set: { patientId: oid(toId) } },
      { session },
    );
    out.diagnostic_report_versions = versions.modifiedCount;
    return out;
  }

  return {
    place,
    update,
    cancel,
    accept,
    reject,
    list,
    listForPerforming,
    get,
    contentVisibility,
    repoint,
  };
}
