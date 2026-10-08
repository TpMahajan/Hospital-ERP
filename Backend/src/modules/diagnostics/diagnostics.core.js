import { AUDIT_EVENTS, deriveOrderStatus } from '@hospital-erp/shared';
import { inList } from '../../core/db/query.js';
import { searchFilter } from '../../core/db/searchable.js';
import { conflict, forbidden, notFound } from '../../core/errors/app-error.js';
import { addDays, localDateOf, zonedToUtc } from '../../core/time/zoned.js';
import { allOf } from '../master-data/index.js';
import { nextSequence } from '../numbering/counter.model.js';
import { ClinicalOrder } from '../clinical/clinical.models.js';
import { Facility, Organization } from '../organizations/organization.model.js';
import { Patient } from '../patients/patient.model.js';
import { loadIdentityPatients, toIdentity } from '../patients/patient-identity.js';
import {
  orderingTarget,
  performingTarget,
  toItemDto,
  toOrderDto,
  toSpecimenDto,
} from './diagnostics.dto.js';
import { DiagnosticOrder, DiagnosticOrderItem, Specimen } from './diagnostics.models.js';

/** Order status → the generic clinical-order status it mirrors (the visit's Orders list stays truthful). */
const CLINICAL_MIRROR = Object.freeze({
  placed: 'requested',
  accepted: 'accepted',
  scheduled: 'accepted',
  in_progress: 'in_progress',
  result_pending: 'in_progress',
  completed: 'completed',
  cancelled: 'cancelled',
  rejected: 'rejected',
});

const CANCELLABLE = ['placed', 'scheduled'];

/**
 * Building blocks shared by the order, laboratory, radiology and review services: record loading with the 404/403 rules,
 * the order roll-up, accession numbers, timeline/notification helpers and DTO decoration. One place, so the four services
 * cannot each invent a slightly different rule.
 *
 * Two authorization sides exist for every record (ADR-0033):
 *   ORDERING    the clinical department that placed the order — doctors, the patient's chart  (`diagnostic.*`)
 *   PERFORMING  the laboratory / radiology department that does the work                      (`lab.*`, `radiology.*`)
 * A record is visible to a caller who holds the read permission of EITHER side at the matching place; otherwise it does not
 * exist for them (404).
 */
export function createDiagnosticsCore({
  audit,
  guards,
  providers,
  placement,
  timeline,
  notifications,
  lookups,
}) {
  const performingRead = (type) => (type === 'laboratory' ? 'lab.read' : 'radiology.read');

  /** Load an order the caller may see (`via`: 'ordering' | 'performing' | 'any'); else 404. */
  async function loadOrder(access, id, { via = 'any', session } = {}) {
    const o = await DiagnosticOrder.findOne({ _id: id }).session(session ?? null);
    if (!o) throw notFound('Order not found');
    const ordering = access.can('diagnostic.order.read', orderingTarget(o));
    const performing = access.can(performingRead(o.type), performingTarget(o));
    const ok =
      via === 'ordering' ? ordering : via === 'performing' ? performing : ordering || performing;
    if (!ok) throw notFound('Order not found');
    return o;
  }

  /** Load an order for a PERFORMING-side action: visible via `read`, then the action permission or 403 + audit. */
  async function loadForPerforming(access, id, permission, { session } = {}) {
    const o = await loadOrder(access, id, { via: 'performing', session });
    if (!access.can(permission, performingTarget(o)))
      await guards.deny(permission, performingTarget(o));
    return o;
  }

  async function loadItem(access, orderId, itemId, { session } = {}) {
    const item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId }).session(
      session ?? null,
    );
    if (!item) throw notFound('Investigation not found');
    return item;
  }

  /**
   * Recompute and store the order's status from its items INSIDE the caller's transaction. Concurrent item changes of one
   * order write the same order document, so MongoDB aborts the loser and `withTransaction` re-runs it against what the
   * winner committed — the roll-up can never be computed from a stale view.
   */
  async function recompute(session, orderId) {
    const [order, items] = await Promise.all([
      DiagnosticOrder.findById(orderId).session(session),
      DiagnosticOrderItem.find({ orderId }, { status: 1 }).session(session).lean(),
    ]);
    const previous = order.status;
    const status = deriveOrderStatus(
      items.map((i) => i.status),
      { accepted: Boolean(order.acceptedAt) },
    );
    if (status !== previous) {
      order.status = status;
      order.revision += 1;
      if (status === 'completed') order.completedAt = new Date();
      await order.save({ session });
      if (order.clinicalOrderId)
        await ClinicalOrder.updateOne(
          { _id: order.clinicalOrderId },
          { $set: { status: CLINICAL_MIRROR[status] } },
          { session },
        );
    }
    return { order, previous, changed: status !== previous };
  }

  /**
   * Human-readable, unique, concurrency-safe accession number: `L-MAIN-261007-0042` (laboratory) / `R-…` (radiology) =
   * type · facility code · local date · daily sequence per facility and type. The sequence is one atomic `$inc` on a
   * counter row, so concurrent collectors can never get the same number; the unique index on (organization, accession)
   * is the backstop. The date is the FACILITY's local day (ADR-0030, D52).
   */
  async function nextAccession(session, { organizationId, facility, type, timezone }) {
    const letter = type === 'laboratory' ? 'l' : 'r';
    const ymd = localDateOf(new Date(), timezone).replaceAll('-', '');
    const seq = await nextSequence(organizationId, `accession.${facility._id}.${letter}.${ymd}`, {
      session,
    });
    const code =
      String(facility.code ?? 'FAC')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) || 'FAC';
    return `${letter.toUpperCase()}-${code}-${ymd.slice(2)}-${String(seq).padStart(4, '0')}`;
  }

  async function timelineEvent(session, { order, actorUserId, type, summary, ref }) {
    return timeline.record(
      {
        organizationId: order.organizationId,
        patientId: order.patientId,
        facilityId: order.facilityId,
        actorUserId,
        type,
        summary,
        ref: ref ?? { type: 'DiagnosticOrder', id: String(order._id) },
      },
      { session },
    );
  }

  /** Best-effort, content-free inbox notice for the ordering clinician. Never fails the operation. */
  async function notifyOrderer(order, title) {
    await notifications.notify({
      organizationId: order.organizationId,
      userIds: [order.orderedBy],
      type: 'diagnostic.result_ready',
      title,
      body: `Order ${order.number}`,
      ref: { type: 'DiagnosticOrder', id: String(order._id) },
    });
  }

  /** Assert that every item of `ids` is in one of `statuses`, else a 409 naming the first offender. */
  function assertItemsIn(items, statuses, message) {
    const bad = items.find((i) => !statuses.includes(i.status));
    if (bad)
      throw conflict(
        message ?? `"${bad.shortName ?? bad.name}" is ${bad.status.replace('_', ' ')}`,
        {
          details: [
            { path: 'status', message: `Item is ${bad.status}`, code: 'invalid_transition' },
          ],
        },
      );
  }

  /** The facility record (name, code, contact) and its organization's time zone. */
  async function facilityInfo(rec) {
    const [facility, org] = await Promise.all([
      Facility.findOne(
        { _id: rec.facilityId },
        { name: 1, code: 1, address: 1, contact: 1 },
      ).lean(),
      Organization.findOne({ _id: rec.organizationId }, { name: 1, timezone: 1 }).lean(),
    ]);
    return { facility, organization: org, timezone: org?.timezone ?? 'UTC' };
  }

  /** Facility visibility for dashboards: the caller must hold `permission` somewhere in it, else 404. */
  const facilityContext = (access, permission, facilityId) =>
    placement.facilityContext(access, permission, facilityId);

  /** `[start, end)` of the facility's local day containing now, as UTC instants, plus its date string. */
  function localDay(timezone, now = new Date()) {
    const date = localDateOf(now, timezone);
    return {
      date,
      start: zonedToUtc(date, '00:00', timezone),
      end: zonedToUtc(addDays(date, 1), '00:00', timezone),
    };
  }

  /** Free text → a patient filter fragment (MRN when it looks like one, else the name/contact tokens). Bounded to 200 patients. */
  async function patientSearch(text) {
    const t = String(text).trim();
    const textFilter = /^[A-Za-z]{2,10}-\d{3,}$/.test(t)
      ? { mrn: t.toUpperCase() }
      : searchFilter(t);
    const patients = await Patient.find(allOf({ deletedAt: null }, textFilter), { _id: 1 })
      .limit(200)
      .lean();
    return { patientId: inList(patients.map((p) => p._id)) };
  }

  /**
   * Four-eyes refusal: the person who entered a result (or wrote a report) may not verify it when the organization's
   * `diagnostics.separate_verifier` setting is on. 403 with its own code, and an ACCESS_DENIED audit row.
   */
  async function denySamePerson(access, permission, target) {
    await audit.record({
      event: AUDIT_EVENTS.ACCESS_DENIED,
      outcome: 'denied',
      organizationId: target.organizationId,
      facilityId: target.facilityId,
      metadata: { required: [permission], target, reason: 'separate_verifier_required' },
    });
    throw forbidden('A different person must verify this — the person who entered it cannot', {
      details: [
        {
          path: 'verifier',
          message: 'Separate verifier required',
          code: 'separate_verifier_required',
        },
      ],
    });
  }

  /** Compact rows for the dashboards' "needs action" queues: item + order number + patient identity. */
  async function queueRows(access, items) {
    if (!items.length) return [];
    const [orders, identities] = await Promise.all([
      DiagnosticOrder.find({ _id: inList(items.map((i) => i.orderId)) }, { number: 1 }).lean(),
      loadIdentityPatients(items.map((i) => i.patientId)),
    ]);
    const numberById = new Map(orders.map((o) => [String(o._id), o.number]));
    const now = Date.now();
    return items.map((i) => {
      const identity = identities.get(String(i.patientId));
      return {
        orderId: String(i.orderId),
        itemId: String(i._id),
        orderNumber: numberById.get(String(i.orderId)) ?? null,
        name: i.name,
        shortName: i.shortName ?? null,
        priority: i.priority,
        status: i.status,
        recollectionRequired: Boolean(i.recollectionRequired),
        patient: identity ? toIdentity(identity, access) : { id: String(i.patientId) },
        waitingMinutes: Math.max(0, Math.floor((now - new Date(i.createdAt).getTime()) / 60000)),
      };
    });
  }

  // ------------------------------------------------------------------------------------------ decoration

  async function names(ids) {
    return providers.names(ids);
  }

  /** Orders → DTOs with items, patient identity, names and the actions the caller may take (3 batched queries). */
  async function decorateOrders(access, orders, { withItems = true } = {}) {
    if (!orders.length) return [];
    const orderIds = orders.map((o) => o._id);
    const items = withItems
      ? await DiagnosticOrderItem.find({ orderId: inList(orderIds) })
          .sort({ orderId: 1, seq: 1 })
          .lean()
      : [];
    const specIds = [
      ...new Set(
        items
          .map((i) => i.specimenId)
          .filter(Boolean)
          .map(String),
      ),
    ];
    const [identities, nameMap, place, labels, specimens] = await Promise.all([
      loadIdentityPatients(orders.map((o) => o.patientId)),
      names(orders.map((o) => o.orderedBy)),
      placement.names(orders),
      lookups.labelMaps(orders[0].organizationId),
      specIds.length ? Specimen.find({ _id: inList(specIds) }).lean() : [],
    ]);
    const specById = new Map(specimens.map((s) => [String(s._id), s]));
    const byOrder = new Map();
    for (const i of items) {
      const list = byOrder.get(String(i.orderId)) ?? [];
      list.push(i);
      byOrder.set(String(i.orderId), list);
    }
    return orders.map((o) => {
      const own = byOrder.get(String(o._id)) ?? [];
      const identity = identities.get(String(o.patientId));
      return toOrderDto(o, {
        items: own.map((i) =>
          toItemDto(i, {
            specimen: i.specimenId ? specById.get(String(i.specimenId)) : null,
            labels,
          }),
        ),
        patient: identity ? toIdentity(identity, access) : undefined,
        names: nameMap,
        place: {
          facility: place.facilities.get(String(o.facilityId)),
          department: place.departments.get(String(o.departmentId)),
        },
        actions: actionsFor(access, o, own),
      });
    });
  }

  /** What the caller may do with this order right now (UI hints; every action is authorized again server-side). */
  function actionsFor(access, o, items) {
    const actions = [];
    const ordering = orderingTarget(o);
    const performing = performingTarget(o);
    const live = items.filter((i) => !['cancelled', 'rejected'].includes(i.status));
    const isOrderer = String(o.orderedBy) === String(access.userId);
    if (
      isOrderer &&
      live.length &&
      live.every((i) => CANCELLABLE.includes(i.status)) &&
      access.can('diagnostic.order.cancel', ordering)
    )
      actions.push('cancel');
    if (
      isOrderer &&
      ['placed', 'accepted'].includes(o.status) &&
      access.can('diagnostic.order.update', ordering)
    )
      actions.push('edit');
    const manage = o.type === 'laboratory' ? 'lab.manage' : 'radiology.manage';
    if (access.can(manage, performing)) {
      if (o.status === 'placed') actions.push('accept');
      if (live.length && live.every((i) => i.status === 'placed')) actions.push('reject');
      if (o.type === 'radiology' && live.some((i) => i.status === 'placed'))
        actions.push('schedule');
    }
    if (
      o.type === 'laboratory' &&
      access.can('lab.collect', performing) &&
      live.some((i) => i.status === 'placed')
    )
      actions.push('collect');
    return actions;
  }

  async function decorateSpecimens(access, specimens) {
    if (!specimens.length) return [];
    const itemIds = specimens.flatMap((s) => s.itemIds);
    const [items, identities, nameMap] = await Promise.all([
      DiagnosticOrderItem.find(
        { _id: inList(itemIds) },
        { name: 1, shortName: 1, status: 1 },
      ).lean(),
      loadIdentityPatients(specimens.map((s) => s.patientId)),
      names(specimens.flatMap((s) => [s.collectedBy, s.receivedBy])),
    ]);
    const itemById = new Map(items.map((i) => [String(i._id), i]));
    return specimens.map((s) => {
      const identity = identities.get(String(s.patientId));
      return toSpecimenDto(s, {
        names: nameMap,
        patient: identity ? toIdentity(identity, access) : undefined,
        items: s.itemIds.map((id) => itemById.get(String(id))).filter(Boolean),
      });
    });
  }

  return {
    CANCELLABLE,
    CLINICAL_MIRROR,
    loadOrder,
    loadForPerforming,
    loadItem,
    recompute,
    nextAccession,
    facilityInfo,
    facilityContext,
    localDay,
    patientSearch,
    denySamePerson,
    queueRows,
    timelineEvent,
    notifyOrderer,
    assertItemsIn,
    decorateOrders,
    decorateSpecimens,
    actionsFor,
    names,
    performingRead,
  };
}
