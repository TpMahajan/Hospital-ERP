import { AUDIT_EVENTS, ABNORMAL_FLAGS } from '@hospital-erp/shared';
import { gte, inList } from '../../core/db/query.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import { allOf, paginate } from '../master-data/index.js';
import { coversAny } from '../rbac/delegation.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Patient } from '../patients/patient.model.js';
import { loadIdentityPatients, toIdentity } from '../patients/patient-identity.js';
import { patientElements } from '../patients/patient.rules.js';
import { orderingTarget } from './diagnostics.dto.js';
import {
  DiagnosticAttachment,
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReport,
  DiagnosticReview,
  LabResult,
  RadiologyStudy,
} from './diagnostics.models.js';

const LIVE = [
  'placed',
  'scheduled',
  'collected',
  'received',
  'processing',
  'in_progress',
  'result_pending',
];

/** What a patient is told about an investigation — a small, friendly vocabulary that hides the internal workflow. */
const PATIENT_STATUS = Object.freeze({
  placed: 'ordered',
  scheduled: 'scheduled',
  collected: 'sample_collected',
  received: 'in_progress',
  processing: 'in_progress',
  in_progress: 'in_progress',
  result_pending: 'in_progress',
  completed: 'results_ready',
  cancelled: 'cancelled',
  rejected: 'cancelled',
});

/**
 * Doctor review, the doctor's results inbox, the patient's diagnostic history (staff view) and the patient's OWN view
 * (ADR-0033 … ADR-0035).
 *
 * Review: a clinician acknowledges a VERIFIED result at a specific content version; an amendment raises the version, so the
 * result is "waiting for review" again. Patient release: by default a result becomes visible to the patient only after
 * the ordering clinician has reviewed it (`diagnostics.patient_release`, per facility); the patient DTO is built from an
 * allow-list and never carries workflow, technician, accession or audit data.
 */
export function createReviewService({ audit, guards, core, db, settings, storage }) {
  // ------------------------------------------------------------------------------------------ review

  async function review(access, { subjectType, subjectId, note }) {
    const Subject = subjectType === 'lab_result' ? LabResult : DiagnosticReport;
    const subject = await Subject.findOne({ _id: subjectId });
    if (!subject || !access.can('diagnostic.result.read', orderingTarget(subject)))
      throw notFound('Result not found');
    if (!access.can('diagnostic.result.review', orderingTarget(subject)))
      await guards.deny('diagnostic.result.review', orderingTarget(subject));
    if (subject.status !== 'verified')
      throw conflict('Only a verified result can be reviewed', {
        details: [
          { path: 'status', message: `Result is ${subject.status}`, code: 'invalid_transition' },
        ],
      });
    const order = await DiagnosticOrder.findById(subject.orderId);
    let created = true;
    try {
      await db.withTransaction(async (session) => {
        await DiagnosticReview.create(
          [
            {
              organizationId: subject.organizationId,
              facilityId: subject.facilityId,
              departmentId: subject.departmentId,
              patientId: subject.patientId,
              encounterId: subject.encounterId,
              orderId: subject.orderId,
              itemId: subject.itemId,
              subjectType,
              subjectId: subject._id,
              contentVersion: subject.contentVersion,
              reviewedBy: access.userId,
              reviewedAt: new Date(),
              note,
            },
          ],
          { session },
        );
        await DiagnosticOrderItem.updateOne(
          { _id: subject.itemId, contentVersion: subject.contentVersion },
          { $set: { reviewStatus: 'reviewed' } },
          { session },
        );
        await core.timelineEvent(session, {
          order,
          actorUserId: access.userId,
          type: 'diagnostic.result.reviewed',
          summary: `Result reviewed by a clinician (order ${order.number})`,
          ref: {
            type: subjectType === 'lab_result' ? 'LabResult' : 'DiagnosticReport',
            id: String(subject._id),
          },
        });
      });
    } catch (err) {
      // A duplicate key inside a transaction aborts it, so the unique index is handled OUTSIDE: this clinician has already
      // acknowledged this version (a double click or a retry) — idempotent, nothing else to do.
      if (err?.code !== 11000) throw err;
      created = false;
    }
    if (created)
      await audit.record({
        event: AUDIT_EVENTS.DIAGNOSTIC_RESULT_REVIEWED,
        organizationId: subject.organizationId,
        facilityId: subject.facilityId,
        target: {
          type: subjectType === 'lab_result' ? 'LabResult' : 'DiagnosticReport',
          id: subject._id,
        },
        metadata: { orderNumber: order.number, contentVersion: subject.contentVersion },
      });
    return { reviewed: true, alreadyReviewed: !created, contentVersion: subject.contentVersion };
  }

  // ------------------------------------------------------------------------------------------ doctor inbox

  const VIEW_FILTER = {
    pending: { status: inList(LIVE) },
    ready: { status: 'completed', reviewStatus: 'pending' },
    abnormal: { status: 'completed', abnormal: true },
    reviewed: { status: 'completed', reviewStatus: 'reviewed' },
  };

  function inboxScope(access, view) {
    const permission = view === 'pending' ? 'diagnostic.order.read' : 'diagnostic.result.read';
    return scopeFilter(access, permission);
  }

  async function inbox(access, q) {
    const parts = [inboxScope(access, q.view), VIEW_FILTER[q.view]];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ departmentId: q.departmentId });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.type) parts.push({ type: q.type });
    if (q.mine) parts.push({ orderedBy: access.userId });
    const sort =
      q.view === 'pending'
        ? { priorityRank: -1, createdAt: 1, _id: 1 }
        : { verifiedAt: -1, _id: 1 };
    const filter = allOf(...parts);
    const [items, total] = await Promise.all([
      DiagnosticOrderItem.find(filter)
        .sort(sort)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      DiagnosticOrderItem.countDocuments(filter),
    ]);
    return { items: await rows(access, items), total };
  }

  async function rows(access, items) {
    if (!items.length) return [];
    const [orders, identities, reviews] = await Promise.all([
      DiagnosticOrder.find(
        { _id: inList(items.map((i) => i.orderId)) },
        { number: 1, orderedBy: 1, encounterId: 1 },
      ).lean(),
      loadIdentityPatients(items.map((i) => i.patientId)),
      DiagnosticReview.find({ itemId: inList(items.map((i) => i._id)) })
        .sort({ reviewedAt: -1 })
        .lean(),
    ]);
    const names = await core.names([
      ...orders.map((o) => o.orderedBy),
      ...reviews.map((r) => r.reviewedBy),
    ]);
    const orderById = new Map(orders.map((o) => [String(o._id), o]));
    const reviewByItem = new Map();
    for (const r of reviews) {
      const key = String(r.itemId);
      if (
        !reviewByItem.has(key) &&
        r.contentVersion === items.find((i) => String(i._id) === key)?.contentVersion
      )
        reviewByItem.set(key, r);
    }
    return items.map((i) => {
      const o = orderById.get(String(i.orderId));
      const identity = identities.get(String(i.patientId));
      const r = reviewByItem.get(String(i._id));
      return {
        itemId: String(i._id),
        orderId: String(i.orderId),
        orderNumber: o?.number ?? null,
        encounterId: o ? String(o.encounterId) : null,
        type: i.type,
        name: i.name,
        shortName: i.shortName ?? null,
        status: i.status,
        priority: i.priority,
        abnormal: Boolean(i.abnormal),
        critical: Boolean(i.critical),
        reviewStatus: i.reviewStatus,
        contentVersion: i.contentVersion,
        verifiedAt: i.verifiedAt ?? null,
        orderedBy: o ? (names.get(String(o.orderedBy)) ?? null) : null,
        reviewedBy: r ? (names.get(String(r.reviewedBy)) ?? null) : null,
        reviewedAt: r?.reviewedAt ?? null,
        patient: identity ? toIdentity(identity, access) : { id: String(i.patientId) },
        canReview:
          i.status === 'completed' && access.can('diagnostic.result.review', orderingTarget(i)),
      };
    });
  }

  async function summary(access, q) {
    const mine = q.mine ? { orderedBy: access.userId } : {};
    const common = [];
    if (q.facilityId) common.push({ facilityId: q.facilityId });
    if (q.departmentId) common.push({ departmentId: q.departmentId });
    const count = (view, extra = {}) =>
      DiagnosticOrderItem.countDocuments(
        allOf(inboxScope(access, view), VIEW_FILTER[view], mine, ...common, extra),
      );
    const since = new Date(Date.now() - 24 * 3600_000);
    const [pending, awaitingReview, abnormalUnreviewed, critical, reviewedRecently] =
      await Promise.all([
        count('pending'),
        count('ready'),
        count('abnormal', { reviewStatus: 'pending' }),
        count('abnormal', { critical: true, reviewStatus: 'pending' }),
        DiagnosticReview.countDocuments(
          allOf(
            inboxScope(access, 'reviewed'),
            q.mine ? { reviewedBy: access.userId } : {},
            ...common,
            { reviewedAt: gte(since) },
          ),
        ),
      ]);
    return {
      pending,
      awaitingReview,
      abnormalUnreviewed,
      critical,
      reviewedLast24h: reviewedRecently,
    };
  }

  // ------------------------------------------------------------------------------------------ patient workspace (staff)

  async function patientDiagnostics(access, patientId, q) {
    const patient = await Patient.findOne({ _id: patientId, deletedAt: null });
    if (!patient) throw notFound('Patient not found');
    const visible = coversAny(access, 'patient.read', patientElements(patient));
    const scope = allOf(scopeFilter(access, 'diagnostic.order.read'), { patientId: patient._id });
    const filter = allOf(scope, q.type ? { type: q.type } : {});
    const { items, total } = await paginate(DiagnosticOrder, {
      filter,
      sort: [['placedAt', -1]],
      page: q.page,
      limit: q.limit,
    });
    if (!visible && total === 0 && !(await DiagnosticOrder.exists(scope)))
      throw notFound('Patient not found');
    const resultScope = allOf(scopeFilter(access, 'diagnostic.result.read'), {
      patientId: patient._id,
    });
    const [orders, history, pending, ready, abnormal] = await Promise.all([
      core.decorateOrders(access, items),
      DiagnosticOrderItem.find(allOf(resultScope, { status: 'completed' }))
        .sort({ verifiedAt: -1 })
        .limit(30)
        .lean(),
      DiagnosticOrderItem.countDocuments(allOf(scope, { status: inList(LIVE) })),
      DiagnosticOrderItem.countDocuments(
        allOf(resultScope, { status: 'completed', reviewStatus: 'pending' }),
      ),
      DiagnosticOrderItem.countDocuments(
        allOf(resultScope, { status: 'completed', abnormal: true }),
      ),
    ]);
    return {
      orders,
      total,
      history: await rows(access, history),
      counts: { pending, awaitingReview: ready, abnormal },
    };
  }

  // ------------------------------------------------------------------------------------------ the patient's own view

  async function releasePolicy(order, cache) {
    const key = String(order.facilityId);
    if (!cache.has(key))
      cache.set(
        key,
        await settings.resolve(
          order.organizationId,
          'diagnostics.patient_release',
          order.facilityId,
        ),
      );
    return cache.get(key);
  }

  const isReleased = (item, policy) =>
    item.status === 'completed' &&
    (policy === 'on_verification' || item.reviewStatus === 'reviewed');

  function patientItem(i, released, study) {
    return {
      id: String(i._id),
      name: i.name,
      type: i.type,
      status: released
        ? 'results_ready'
        : i.status === 'completed'
          ? 'in_progress'
          : PATIENT_STATUS[i.status],
      fastingRequired: Boolean(i.fastingRequired),
      fastingHours: i.fastingHours ?? null,
      preparation: i.preparation ?? null,
      scheduledStart:
        i.type === 'radiology' && study && study.status !== 'cancelled'
          ? study.scheduledStart
          : null,
      released,
    };
  }

  /** The signed-in patient's orders (never takes a patient id from the client — the caller resolved it from the login). */
  async function selfList(patient, { page, limit }) {
    const filter = {
      patientId: patient._id,
      status: inList([
        'placed',
        'accepted',
        'scheduled',
        'in_progress',
        'result_pending',
        'completed',
      ]),
    };
    const { items: orders, total } = await paginate(DiagnosticOrder, {
      filter,
      sort: [['placedAt', -1]],
      page,
      limit,
    });
    const items = await DiagnosticOrderItem.find({
      orderId: inList(orders.map((o) => o._id)),
      status: inList([
        'placed',
        'scheduled',
        'collected',
        'received',
        'processing',
        'in_progress',
        'result_pending',
        'completed',
      ]),
    })
      .sort({ orderId: 1, seq: 1 })
      .lean();
    const studies = await RadiologyStudy.find(
      { itemId: inList(items.filter((i) => i.type === 'radiology').map((i) => i._id)) },
      { itemId: 1, scheduledStart: 1, status: 1 },
    ).lean();
    const studyByItem = new Map(studies.map((s) => [String(s.itemId), s]));
    const names = await core.names(orders.map((o) => o.orderedBy));
    const cache = new Map();
    const out = [];
    for (const o of orders) {
      const policy = await releasePolicy(o, cache);
      const mine = items.filter((i) => String(i.orderId) === String(o._id));
      const dtos = mine.map((i) =>
        patientItem(i, isReleased(i, policy), studyByItem.get(String(i._id))),
      );
      out.push({
        id: String(o._id),
        number: o.number,
        type: o.type,
        placedAt: o.placedAt,
        orderedBy: names.get(String(o.orderedBy))?.displayName ?? null,
        items: dtos,
        resultsReady: dtos.filter((d) => d.released).length,
        needsPreparation: dtos.some(
          (d) => d.status === 'ordered' && (d.fastingRequired || d.preparation),
        ),
      });
    }
    return { items: out, total };
  }

  async function selfGet(patient, orderId) {
    const o = await DiagnosticOrder.findOne({ _id: orderId, patientId: patient._id });
    if (!o || ['cancelled', 'rejected'].includes(o.status)) throw notFound('Order not found');
    const items = await DiagnosticOrderItem.find({ orderId: o._id }).sort({ seq: 1 }).lean();
    const policy = await releasePolicy(o, new Map());
    const releasedIds = items.filter((i) => isReleased(i, policy)).map((i) => i._id);
    const [labResults, reports, studies, names, attachments] = await Promise.all([
      o.type === 'laboratory'
        ? LabResult.find({ itemId: inList(releasedIds), status: 'verified' }).lean()
        : [],
      o.type === 'radiology'
        ? DiagnosticReport.find({ itemId: inList(releasedIds), status: 'verified' }).lean()
        : [],
      o.type === 'radiology' ? RadiologyStudy.find({ orderId: o._id }).lean() : [],
      core.names([o.orderedBy]),
      releasedIds.length
        ? DiagnosticAttachment.find({ orderId: o._id, status: 'active', patientVisible: true })
            .sort({ createdAt: -1 })
            .limit(20)
            .lean()
        : [],
    ]);
    const resultByItem = new Map(labResults.map((r) => [String(r.itemId), r]));
    const reportByItem = new Map(reports.map((r) => [String(r.itemId), r]));
    const studyByItem = new Map(studies.map((s) => [String(s.itemId), s]));
    return {
      id: String(o._id),
      number: o.number,
      type: o.type,
      placedAt: o.placedAt,
      orderedBy: names.get(String(o.orderedBy))?.displayName ?? null,
      items: items
        .filter((i) => !['cancelled', 'rejected'].includes(i.status))
        .map((i) => {
          const released = isReleased(i, policy);
          const study = studyByItem.get(String(i._id));
          const result = released ? resultByItem.get(String(i._id)) : null;
          const report = released ? reportByItem.get(String(i._id)) : null;
          return {
            ...patientItem(i, released, study),
            result: result
              ? {
                  rows: result.rows.map((r) => ({
                    label: r.label,
                    value: r.value,
                    unit: r.unit ?? null,
                    referenceText: r.referenceText ?? '',
                    flag: r.flag,
                    outsideRange: ABNORMAL_FLAGS.includes(r.flag),
                  })),
                  interpretation: result.interpretation ?? null,
                  verifiedAt: result.verifiedAt,
                  amended: result.amendmentCount > 0,
                }
              : null,
            report: report
              ? {
                  modality: study?.modalityLabel ?? null,
                  bodyPart: study?.bodyPart ?? null,
                  studyDate: study?.studyDate ?? null,
                  technique: report.technique ?? null,
                  findings: report.findings,
                  impression: report.impression,
                  verifiedAt: report.verifiedAt,
                  amended: report.amendmentCount > 0,
                }
              : null,
          };
        }),
      attachments: attachments.map((a) => ({
        id: String(a._id),
        title: a.title ?? a.filename,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
      })),
    };
  }

  async function selfAttachmentUrl(patient, orderId, attachmentId) {
    const o = await DiagnosticOrder.findOne({ _id: orderId, patientId: patient._id });
    if (!o) throw notFound('Document not found');
    const items = await DiagnosticOrderItem.find(
      { orderId: o._id },
      { status: 1, reviewStatus: 1 },
    ).lean();
    const policy = await releasePolicy(o, new Map());
    if (!items.some((i) => isReleased(i, policy))) throw notFound('Document not found');
    const doc = await DiagnosticAttachment.findOne({
      _id: attachmentId,
      orderId: o._id,
      patientVisible: true,
      status: 'active',
    });
    if (!doc) throw notFound('Document not found');
    const signed = await storage.createDownloadUrl({
      organizationId: o.organizationId,
      key: doc.objectKey,
      filename: doc.filename,
    });
    await audit.record({
      event: AUDIT_EVENTS.DIAGNOSTIC_ATTACHMENT_ACCESSED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'DiagnosticAttachment', id: doc._id },
      metadata: { orderNumber: o.number, via: 'patient' },
    });
    return {
      url: signed.url,
      method: signed.method,
      expiresAt: signed.expiresAt,
      filename: doc.filename,
      mimeType: doc.mimeType,
    };
  }

  return { review, inbox, summary, patientDiagnostics, selfList, selfGet, selfAttachmentUrl };
}
