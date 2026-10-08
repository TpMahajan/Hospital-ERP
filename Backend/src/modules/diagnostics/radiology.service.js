import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { between, gt, inList, lt, ne } from '../../core/db/query.js';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { localDateOf } from '../../core/time/zoned.js';
import { allOf, paginate } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { acquireLock } from '../numbering/counter.model.js';
import { User } from '../users/user.model.js';
import { loadIdentityPatients, toIdentity } from '../patients/patient-identity.js';
import { orderingTarget, performingTarget, toReportDto, toStudyDto } from './diagnostics.dto.js';
import {
  DiagnosticOrder,
  DiagnosticOrderItem,
  DiagnosticReport,
  DiagnosticVersion,
  RadiologyStudy,
} from './diagnostics.models.js';

const invalid = (path, message, code = 'invalid') => ({ path, message, code });
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 24) || 'room';

/**
 * Radiology (ADR-0033, ADR-0034): scheduling, the study lifecycle, the reporting workspace and verification.
 *
 *   schedule → start (acquisition) → complete → report (draft → submitted → verified) → amend (new immutable version)
 *
 * Same rules as the laboratory: one guarded atomic update per transition, entry and verification are separate
 * permissions (and, by default, separate people), and a verified report is only ever changed by an amendment that keeps
 * every earlier version. There is no PACS or DICOM server: the study carries optional external references only.
 */
export function createRadiologyService({ audit, guards, core, events, db, lookups, settings }) {
  const asRadiology = (o) => {
    if (o.type !== 'radiology') throw notFound('Order not found');
    return o;
  };

  async function loadStudy(access, id, permission) {
    const s = await RadiologyStudy.findOne({ _id: id });
    if (!s || !access.can('radiology.read', performingTarget(s))) throw notFound('Study not found');
    if (permission && !access.can(permission, performingTarget(s)))
      await guards.deny(permission, performingTarget(s));
    return s;
  }

  const signal = (s, change, status) =>
    events.radiology(
      { ...(s.toObject?.() ?? s), studyId: s._id, orderId: s.orderId, status: status ?? s.status },
      change,
    );

  /** No two live studies may overlap in one room (a per-room lock serialises concurrent schedulers). */
  async function assertRoomFree(
    session,
    { organizationId, facilityId, room, start, end, exceptId },
  ) {
    if (!room) return;
    await acquireLock(organizationId, `radiology.room.${facilityId}.${slug(room)}`, { session });
    const clash = await RadiologyStudy.findOne({
      facilityId,
      room,
      status: inList(['scheduled', 'in_progress']),
      scheduledStart: lt(end),
      scheduledEnd: gt(start),
      ...(exceptId ? { _id: ne(exceptId) } : {}),
    })
      .session(session)
      .lean();
    if (clash)
      throw conflict(`Room "${room}" is already booked at that time`, {
        details: [{ path: 'room', message: 'Room is busy', code: 'room_busy' }],
      });
  }

  function window(body, durationFallback) {
    const start = new Date(body.scheduledStart);
    const minutes = body.durationMinutes ?? durationFallback;
    return { start, end: new Date(start.getTime() + minutes * 60_000), minutes };
  }

  // ------------------------------------------------------------------------------------------ scheduling

  async function schedule(access, orderId, itemId, body) {
    const o = asRadiology(await core.loadForPerforming(access, orderId, 'radiology.manage'));
    const { start, end, minutes } = window(body, 30);
    if (start.getTime() < Date.now() - 15 * 60_000)
      throw validationError([invalid('scheduledStart', 'The time is in the past', 'past')]);
    if (body.technicianId) {
      const tech = await User.findOne(
        {
          _id: body.technicianId,
          organizationId: o.organizationId,
          userType: 'staff',
          status: 'active',
          deletedAt: null,
        },
        { _id: 1 },
      ).lean();
      if (!tech)
        throw validationError([invalid('technicianId', 'Technician not found', 'not_found')]);
    }
    const { facility, timezone } = await core.facilityInfo(o);
    let study;
    try {
      study = await db.withTransaction(async (session) => {
        const item = await DiagnosticOrderItem.findOne({ _id: itemId, orderId: o._id }).session(
          session,
        );
        if (!item) throw notFound('Investigation not found');
        core.assertItemsIn(
          [item],
          ['placed'],
          'This investigation is already scheduled or in progress',
        );
        await assertRoomFree(session, {
          organizationId: o.organizationId,
          facilityId: o.facilityId,
          room: body.room,
          start,
          end,
        });
        const moved = await DiagnosticOrderItem.updateOne(
          { _id: item._id, status: 'placed' },
          { $set: { status: 'scheduled', recollectionRequired: false } },
          { session },
        );
        if (moved.modifiedCount !== 1)
          throw conflict('Someone else has just scheduled this investigation', {
            details: [{ path: 'status', message: 'Already scheduled', code: 'invalid_transition' }],
          });
        const modalityLabels = await lookups.labelMaps(o.organizationId, ['modality']);
        const [sp] = await RadiologyStudy.create(
          [
            {
              organizationId: o.organizationId,
              facilityId: o.facilityId,
              departmentId: o.departmentId,
              performingDepartmentId: o.performingDepartmentId,
              patientId: o.patientId,
              encounterId: o.encounterId,
              orderId: o._id,
              itemId: item._id,
              accessionNumber: await core.nextAccession(session, {
                organizationId: o.organizationId,
                facility,
                type: 'radiology',
                timezone,
              }),
              modality: item.modality,
              modalityLabel: modalityLabels.modality.get(item.modality) ?? item.modality,
              bodyPart: body.bodyPart ?? item.defaultBodyPart,
              laterality: body.laterality ?? 'not_applicable',
              scheduledStart: start,
              scheduledEnd: end,
              durationMinutes: minutes,
              room: body.room,
              studyDate: localDateOf(start, timezone),
              technicianId: body.technicianId,
              notes: body.notes,
            },
          ],
          { session },
        );
        await DiagnosticOrderItem.updateOne(
          { _id: item._id },
          { $set: { studyId: sp._id } },
          { session },
        );
        await DiagnosticOrder.updateOne(
          { _id: o._id, acceptedAt: null },
          { $set: { acceptedAt: new Date(), acceptedBy: access.userId } },
          { session },
        );
        await core.recompute(session, o._id);
        return sp;
      });
    } catch (err) {
      if (err?.code === 11000)
        throw conflict('This investigation is already scheduled', {
          details: [{ path: 'status', message: 'Already scheduled', code: 'invalid_transition' }],
        });
      throw err;
    }
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_STUDY_SCHEDULED,
      organizationId: o.organizationId,
      facilityId: o.facilityId,
      target: { type: 'RadiologyStudy', id: study._id },
      metadata: {
        orderNumber: o.number,
        accessionNumber: study.accessionNumber,
        modality: study.modality,
      },
    });
    signal(study, 'scheduled');
    return (await decorateStudies(access, [study]))[0];
  }

  async function reschedule(access, id, body) {
    const s = await loadStudy(access, id, 'radiology.manage');
    const { start, end, minutes } = window(body, s.durationMinutes ?? 30);
    if (start.getTime() < Date.now() - 15 * 60_000)
      throw validationError([invalid('scheduledStart', 'The time is in the past', 'past')]);
    const { timezone } = await core.facilityInfo(s);
    const room = body.room ?? s.room;
    await db.withTransaction(async (session) => {
      await assertRoomFree(session, {
        organizationId: s.organizationId,
        facilityId: s.facilityId,
        room,
        start,
        end,
        exceptId: s._id,
      });
      const res = await RadiologyStudy.findOneAndUpdate(
        { _id: s._id, status: 'scheduled' },
        {
          $set: {
            scheduledStart: start,
            scheduledEnd: end,
            durationMinutes: minutes,
            studyDate: localDateOf(start, timezone),
            ...(room ? { room } : {}),
          },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('Only a scheduled study can be moved', {
          details: [{ path: 'status', message: 'Not scheduled', code: 'invalid_transition' }],
        });
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_STUDY_RESCHEDULED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'RadiologyStudy', id: s._id },
      metadata: { accessionNumber: s.accessionNumber },
    });
    signal(s, 'rescheduled', 'scheduled');
    return (await decorateStudies(access, [await RadiologyStudy.findById(s._id)]))[0];
  }

  async function transition(
    access,
    id,
    { permission, from, to, itemFrom, itemTo, set, auditEvent, change, unscheduleItem },
  ) {
    const s = await loadStudy(access, id, permission);
    await db.withTransaction(async (session) => {
      const res = await RadiologyStudy.findOneAndUpdate(
        { _id: s._id, status: inList(from) },
        { $set: { status: to, ...set(access) } },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict(`This study can no longer be ${to.replace('_', ' ')}`, {
          details: [
            {
              path: 'status',
              message: `Study is not ${from.join(' / ')}`,
              code: 'invalid_transition',
            },
          ],
        });
      const moved = await DiagnosticOrderItem.updateOne(
        { _id: s.itemId, status: inList(itemFrom) },
        { $set: { status: itemTo }, ...(unscheduleItem ? { $unset: { studyId: '' } } : {}) },
        { session },
      );
      if (moved.modifiedCount !== 1)
        throw conflict('The investigation changed — reload and try again');
      await core.recompute(session, s.orderId);
    });
    await audit.record({
      event: auditEvent,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'RadiologyStudy', id: s._id },
      metadata: { accessionNumber: s.accessionNumber },
    });
    signal(s, change, to);
    return (await decorateStudies(access, [await RadiologyStudy.findById(s._id)]))[0];
  }

  const start = (access, id) =>
    transition(access, id, {
      permission: 'radiology.study.write',
      from: ['scheduled'],
      to: 'in_progress',
      itemFrom: ['scheduled'],
      itemTo: 'in_progress',
      set: (a) => ({ startedAt: new Date(), technicianId: a.userId }),
      auditEvent: AUDIT_EVENTS.RADIOLOGY_STUDY_STARTED,
      change: 'started',
    });

  async function complete(access, id, { notes } = {}) {
    return transition(access, id, {
      permission: 'radiology.study.write',
      from: ['in_progress'],
      to: 'completed',
      itemFrom: ['in_progress'],
      itemTo: 'result_pending',
      set: () => ({ completedAt: new Date(), ...(notes ? { notes } : {}) }),
      auditEvent: AUDIT_EVENTS.RADIOLOGY_STUDY_COMPLETED,
      change: 'completed',
    });
  }

  const cancelStudy = (access, id, { reason }) =>
    transition(access, id, {
      permission: 'radiology.manage',
      from: ['scheduled', 'in_progress'],
      to: 'cancelled',
      itemFrom: ['scheduled', 'in_progress'],
      itemTo: 'placed',
      unscheduleItem: true,
      set: (a) => ({ cancelledAt: new Date(), cancelledBy: a.userId, cancelReason: reason }),
      auditEvent: AUDIT_EVENTS.RADIOLOGY_STUDY_CANCELLED,
      change: 'cancelled',
    });

  // ------------------------------------------------------------------------------------------ reports

  const contentOf = (r) => ({
    technique: r.technique ?? '',
    findings: r.findings ?? '',
    impression: r.impression ?? '',
    authorId: r.authorId ? String(r.authorId) : null,
    submittedBy: r.submittedBy ? String(r.submittedBy) : null,
    verifiedBy: r.verifiedBy ? String(r.verifiedBy) : null,
  });

  function reportVisibility(access, s) {
    const target = performingTarget(s);
    if (
      ['radiology.report.write', 'radiology.report.verify', 'radiology.report.amend'].some((p) =>
        access.can(p, target),
      )
    )
      return 'all';
    if (access.can('diagnostic.result.read', orderingTarget(s))) return 'verified';
    return 'none';
  }

  /** The study and its report as the caller may see them (an ordering clinician sees only a VERIFIED report). */
  async function getStudy(access, id) {
    const s = await RadiologyStudy.findOne({ _id: id });
    if (!s) throw notFound('Study not found');
    const performing = access.can('radiology.read', performingTarget(s));
    const visibility = reportVisibility(access, s);
    if (!performing && visibility === 'none') throw notFound('Study not found');
    const [report, order, item] = await Promise.all([
      DiagnosticReport.findOne({ studyId: s._id }).lean(),
      DiagnosticOrder.findById(s.orderId, {
        number: 1,
        clinicalIndication: 1,
        priority: 1,
        orderedBy: 1,
      }).lean(),
      DiagnosticOrderItem.findById(s.itemId).lean(),
    ]);
    const shown =
      report &&
      (visibility === 'all' || (visibility === 'verified' && report.status === 'verified'))
        ? report
        : null;
    const names = await core.names([
      s.technicianId,
      order?.orderedBy,
      ...(shown ? [shown.authorId, shown.submittedBy, shown.verifiedBy, shown.amendedBy] : []),
    ]);
    const [dto] = await decorateStudies(access, [s], {
      reports: new Map(report ? [[String(s._id), report]] : []),
    });
    return {
      study: dto,
      order: order
        ? {
            id: String(s.orderId),
            number: order.number,
            priority: order.priority,
            // The clinical indication is clinical content: only those who may read the order or work on it see it.
            clinicalIndication: order.clinicalIndication ?? null,
            orderedBy: names.get(String(order.orderedBy)) ?? null,
          }
        : null,
      investigation: item ? { name: item.name, code: item.code } : null,
      report: shown ? toReportDto(shown, { names }) : null,
      reportVisibility: visibility,
    };
  }

  async function saveReport(access, id, body) {
    const s = await loadStudy(access, id, 'radiology.report.write');
    const o = await DiagnosticOrder.findById(s.orderId);
    const doc = await db.withTransaction(async (session) => {
      const fresh = await RadiologyStudy.findOne({ _id: s._id }).session(session);
      if (fresh.status !== 'completed')
        throw conflict('A report can be written once the study is completed', {
          details: [
            { path: 'status', message: `Study is ${fresh.status}`, code: 'invalid_transition' },
          ],
        });
      const existing = await DiagnosticReport.findOne({ studyId: s._id }).session(session);
      if (existing) {
        if (existing.status !== 'draft')
          throw conflict('This report is no longer a draft', {
            details: [
              {
                path: 'status',
                message: `Report is ${existing.status}`,
                code: 'invalid_transition',
              },
            ],
          });
        if (existing.authorId && String(existing.authorId) !== String(access.userId))
          await guards.deny('radiology.report.write', performingTarget(s), {
            reason: 'not_report_author',
          });
        if (body.revision !== existing.revision)
          throw conflict('This report was changed by someone else — reload to see the latest', {
            details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
          });
        existing.technique = body.technique;
        existing.findings = body.findings;
        existing.impression = body.impression;
        existing.revision += 1;
        existing.savedAt = new Date();
        await existing.save({ session });
        return existing;
      }
      if (body.revision !== 0)
        throw conflict('This report was changed by someone else — reload to see the latest', {
          details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
        });
      const [created] = await DiagnosticReport.create(
        [
          {
            organizationId: s.organizationId,
            facilityId: s.facilityId,
            departmentId: s.departmentId,
            performingDepartmentId: s.performingDepartmentId,
            patientId: s.patientId,
            encounterId: s.encounterId,
            orderId: s.orderId,
            itemId: s.itemId,
            studyId: s._id,
            technique: body.technique,
            findings: body.findings,
            impression: body.impression,
            revision: 1,
            authorId: access.userId,
            savedAt: new Date(),
          },
        ],
        { session },
      );
      await RadiologyStudy.updateOne(
        { _id: s._id },
        { $set: { reportId: created._id, reportStatus: 'draft' } },
        { session },
      );
      return created;
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_REPORT_SAVED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DiagnosticReport', id: doc._id },
      metadata: {
        orderNumber: o.number,
        accessionNumber: s.accessionNumber,
        revision: doc.revision,
      },
    });
    return toReportDto(doc, { names: await core.names([doc.authorId]) });
  }

  async function submitReport(access, id, { revision } = {}) {
    const s = await loadStudy(access, id, 'radiology.report.write');
    const o = await DiagnosticOrder.findById(s.orderId);
    const doc = await db.withTransaction(async (session) => {
      const existing = await DiagnosticReport.findOne({ studyId: s._id }).session(session);
      if (!existing || existing.status !== 'draft')
        throw conflict('There is no draft report to submit', {
          details: [{ path: 'status', message: 'No draft', code: 'invalid_transition' }],
        });
      if (String(existing.authorId) !== String(access.userId))
        await guards.deny('radiology.report.write', performingTarget(s), {
          reason: 'not_report_author',
        });
      if (revision !== undefined && revision !== existing.revision)
        throw conflict('This report was changed by someone else — reload to see the latest', {
          details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
        });
      const issues = [];
      if (!existing.findings?.trim())
        issues.push(invalid('findings', 'Findings are required', 'required'));
      if (!existing.impression?.trim())
        issues.push(invalid('impression', 'An impression is required', 'required'));
      if (issues.length) throw validationError(issues);
      const res = await DiagnosticReport.findOneAndUpdate(
        { _id: existing._id, status: 'draft', revision: existing.revision },
        {
          $set: { status: 'submitted', submittedBy: access.userId, submittedAt: new Date() },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This report changed while you were submitting it — reload and try again');
      await RadiologyStudy.updateOne(
        { _id: s._id },
        { $set: { reportStatus: 'submitted' } },
        { session },
      );
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.entered',
        summary: `Report written (order ${o.number})`,
        ref: { type: 'DiagnosticReport', id: String(res._id) },
      });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_REPORT_SUBMITTED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DiagnosticReport', id: doc._id },
      metadata: { orderNumber: o.number, accessionNumber: s.accessionNumber },
    });
    signal(s, 'report_submitted', 'completed');
    return toReportDto(doc, { names: await core.names([doc.authorId, doc.submittedBy]) });
  }

  async function returnReport(access, id, { reason }) {
    const s = await loadStudy(access, id, 'radiology.report.verify');
    const o = await DiagnosticOrder.findById(s.orderId);
    const doc = await db.withTransaction(async (session) => {
      const res = await DiagnosticReport.findOneAndUpdate(
        { studyId: s._id, status: 'submitted' },
        {
          $set: {
            status: 'draft',
            returnedBy: access.userId,
            returnedAt: new Date(),
            returnReason: reason,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('There is no submitted report to send back', {
          details: [{ path: 'status', message: 'Not submitted', code: 'invalid_transition' }],
        });
      await RadiologyStudy.updateOne(
        { _id: s._id },
        { $set: { reportStatus: 'draft' } },
        { session },
      );
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_REPORT_RETURNED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DiagnosticReport', id: doc._id },
      reason,
      metadata: { orderNumber: o.number },
    });
    signal(s, 'report_returned', 'completed');
    return toReportDto(doc, { names: await core.names([doc.authorId]) });
  }

  async function verifyReport(access, id, { revision } = {}) {
    const s = await loadStudy(access, id, 'radiology.report.verify');
    const o = await DiagnosticOrder.findById(s.orderId);
    const separate = await settings.resolve(
      s.organizationId,
      'diagnostics.separate_verifier',
      s.facilityId,
    );
    let item;
    const doc = await db.withTransaction(async (session) => {
      const existing = await DiagnosticReport.findOne({ studyId: s._id }).session(session);
      item = await DiagnosticOrderItem.findById(s.itemId).session(session);
      if (!existing || existing.status !== 'submitted' || item.status !== 'result_pending')
        throw conflict('There is no submitted report to verify', {
          details: [{ path: 'status', message: 'Nothing to verify', code: 'invalid_transition' }],
        });
      if (
        separate &&
        [existing.authorId, existing.submittedBy].some(
          (u) => u && String(u) === String(access.userId),
        )
      )
        await core.denySamePerson(access, 'radiology.report.verify', performingTarget(s));
      const now = new Date();
      const res = await DiagnosticReport.findOneAndUpdate(
        { _id: existing._id, status: 'submitted', revision: revision ?? existing.revision },
        {
          $set: {
            status: 'verified',
            verifiedBy: access.userId,
            verifiedAt: now,
            contentVersion: 1,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict(
          'This report changed or was verified by someone else — reload to see the latest',
          {
            details: [{ path: 'revision', message: 'Stale revision', code: 'stale_revision' }],
          },
        );
      await DiagnosticVersion.create(
        [
          {
            organizationId: s.organizationId,
            facilityId: s.facilityId,
            departmentId: s.departmentId,
            performingDepartmentId: s.performingDepartmentId,
            patientId: s.patientId,
            subjectType: 'radiology_report',
            subjectId: res._id,
            version: 1,
            kind: 'verified',
            content: contentOf(res),
            actorId: access.userId,
            at: now,
          },
        ],
        { session },
      );
      const moved = await DiagnosticOrderItem.updateOne(
        { _id: item._id, status: 'result_pending' },
        {
          $set: {
            status: 'completed',
            completedAt: now,
            verifiedAt: now,
            contentVersion: 1,
            reviewStatus: 'pending',
            abnormal: false,
            critical: false,
          },
        },
        { session },
      );
      if (moved.modifiedCount !== 1)
        throw conflict('The investigation changed — reload and try again');
      await RadiologyStudy.updateOne(
        { _id: s._id },
        { $set: { reportStatus: 'verified' } },
        { session },
      );
      const rolled = await core.recompute(session, o._id);
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.verified',
        summary: `Report verified (order ${o.number})`,
        ref: { type: 'DiagnosticReport', id: String(res._id) },
      });
      if (rolled.changed && rolled.order.status === 'completed')
        await core.timelineEvent(session, {
          order: o,
          actorUserId: access.userId,
          type: 'diagnostic.report.completed',
          summary: `Radiology report completed (order ${o.number})`,
        });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_REPORT_VERIFIED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DiagnosticReport', id: doc._id },
      metadata: {
        orderNumber: o.number,
        accessionNumber: s.accessionNumber,
        separateVerifier: Boolean(separate),
      },
    });
    await core.notifyOrderer(o, 'A radiology report is ready');
    signal(s, 'report_verified', 'completed');
    events.resultReady({ ...item.toObject(), status: 'completed' }, 'verified');
    return toReportDto(doc, {
      names: await core.names([doc.authorId, doc.submittedBy, doc.verifiedBy]),
    });
  }

  async function amendReport(access, id, body) {
    const s = await loadStudy(access, id, 'radiology.report.amend');
    const o = await DiagnosticOrder.findById(s.orderId);
    const doc = await db.withTransaction(async (session) => {
      const existing = await DiagnosticReport.findOne({ studyId: s._id }).session(session);
      if (!existing || existing.status !== 'verified')
        throw conflict('Only a verified report can be amended', {
          details: [{ path: 'status', message: 'Not verified', code: 'invalid_transition' }],
        });
      if (existing.contentVersion !== body.contentVersion)
        throw conflict('This report was amended by someone else — reload to see the latest', {
          details: [{ path: 'contentVersion', message: 'Stale version', code: 'stale_revision' }],
        });
      if (
        body.findings === existing.findings &&
        body.impression === existing.impression &&
        (body.technique ?? '') === (existing.technique ?? '')
      )
        throw validationError([invalid('findings', 'Nothing was changed', 'no_change')]);
      const now = new Date();
      const version = existing.contentVersion + 1;
      const res = await DiagnosticReport.findOneAndUpdate(
        { _id: existing._id, status: 'verified', contentVersion: existing.contentVersion },
        {
          $set: {
            technique: body.technique,
            findings: body.findings,
            impression: body.impression,
            amendedBy: access.userId,
            amendedAt: now,
            contentVersion: version,
          },
          $inc: { amendmentCount: 1, revision: 1 },
        },
        { returnDocument: 'after', session },
      );
      if (!res)
        throw conflict('This report was amended by someone else — reload to see the latest', {
          details: [{ path: 'contentVersion', message: 'Stale version', code: 'stale_revision' }],
        });
      await DiagnosticVersion.create(
        [
          {
            organizationId: s.organizationId,
            facilityId: s.facilityId,
            departmentId: s.departmentId,
            performingDepartmentId: s.performingDepartmentId,
            patientId: s.patientId,
            subjectType: 'radiology_report',
            subjectId: res._id,
            version,
            kind: 'amended',
            content: contentOf(res),
            reason: body.reason,
            actorId: access.userId,
            at: now,
          },
        ],
        { session },
      );
      await DiagnosticOrderItem.updateOne(
        { _id: s.itemId },
        { $set: { contentVersion: version, reviewStatus: 'pending', verifiedAt: now } },
        { session },
      );
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.result.amended',
        summary: `Report amended (order ${o.number})`,
        ref: { type: 'DiagnosticReport', id: String(res._id) },
      });
      await core.timelineEvent(session, {
        order: o,
        actorUserId: access.userId,
        type: 'diagnostic.report.amended',
        summary: `Radiology report amended (order ${o.number})`,
      });
      return res;
    });
    await audit.record({
      event: AUDIT_EVENTS.RADIOLOGY_REPORT_AMENDED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DiagnosticReport', id: doc._id },
      reason: body.reason,
      metadata: { orderNumber: o.number, version: doc.contentVersion },
    });
    await core.notifyOrderer(o, 'A radiology report was amended');
    const item = await DiagnosticOrderItem.findById(s.itemId).lean();
    events.resultReady(item, 'amended');
    signal(s, 'report_amended', 'completed');
    return toReportDto(doc, {
      names: await core.names([doc.authorId, doc.verifiedBy, doc.amendedBy]),
    });
  }

  async function reportHistory(access, id) {
    const s = await RadiologyStudy.findOne({ _id: id });
    if (
      !s ||
      (!access.can('radiology.read', performingTarget(s)) && reportVisibility(access, s) === 'none')
    )
      throw notFound('Study not found');
    if (reportVisibility(access, s) === 'none')
      await guards.deny('diagnostic.result.read', orderingTarget(s));
    const report = await DiagnosticReport.findOne(
      { studyId: s._id, status: 'verified' },
      { _id: 1 },
    ).lean();
    if (!report) return { versions: [] };
    const versions = await DiagnosticVersion.find({
      subjectType: 'radiology_report',
      subjectId: report._id,
    })
      .sort({ version: -1 })
      .limit(50)
      .lean();
    const names = await core.names(versions.map((v) => v.actorId));
    return {
      versions: versions.map((v) => ({
        version: v.version,
        kind: v.kind,
        at: v.at,
        by: names.get(String(v.actorId)) ?? { id: String(v.actorId) },
        reason: v.reason ?? null,
        technique: v.content.technique ?? '',
        findings: v.content.findings,
        impression: v.content.impression,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------ lists & dashboard

  async function decorateStudies(access, studies, { reports } = {}) {
    if (!studies.length) return [];
    const [identities, items, names, labels] = await Promise.all([
      loadIdentityPatients(studies.map((s) => s.patientId)),
      DiagnosticOrderItem.find(
        { _id: inList(studies.map((s) => s.itemId)) },
        { name: 1, shortName: 1, code: 1 },
      ).lean(),
      core.names(studies.map((s) => s.technicianId)),
      lookups.labelMaps(studies[0].organizationId, ['modality']),
    ]);
    const itemById = new Map(items.map((i) => [String(i._id), i]));
    return studies.map((s) => {
      const identity = identities.get(String(s.patientId));
      return toStudyDto(s, {
        names,
        labels,
        item: itemById.get(String(s.itemId)),
        patient: identity ? toIdentity(identity, access) : undefined,
        report: reports?.get(String(s._id)),
      });
    });
  }

  const studyScope = (access) =>
    scopeFilter(access, 'radiology.read', { departmentField: 'performingDepartmentId' });

  async function listStudies(access, q) {
    const parts = [studyScope(access)];
    if (q.facilityId) parts.push({ facilityId: q.facilityId });
    if (q.departmentId) parts.push({ performingDepartmentId: q.departmentId });
    if (q.status?.length) parts.push({ status: inList(q.status) });
    if (q.modality) parts.push({ modality: q.modality });
    if (q.patientId) parts.push({ patientId: q.patientId });
    if (q.stage === 'awaiting_report')
      parts.push({ status: 'completed', reportStatus: inList(['none', 'draft']) });
    if (q.stage === 'awaiting_verification') parts.push({ reportStatus: 'submitted' });
    if (q.from || q.to)
      parts.push({
        scheduledStart: between(
          q.from ? new Date(`${q.from}T00:00:00.000Z`) : undefined,
          q.to ? new Date(`${q.to}T23:59:59.999Z`) : undefined,
        ),
      });
    if (q.q) {
      const t = q.q.trim();
      if (/^R-[A-Za-z0-9]+-\d{6}-\d{4}$/i.test(t)) parts.push({ accessionNumber: t.toUpperCase() });
      else parts.push(await core.patientSearch(t));
    }
    const { items, total } = await paginate(RadiologyStudy, {
      filter: allOf(...parts),
      sort: q.sort,
      page: q.page,
      limit: q.limit,
    });
    return { items: await decorateStudies(access, items), total };
  }

  async function dashboard(access, facilityId) {
    const place = await core.facilityContext(access, 'radiology.read', facilityId);
    const day = core.localDay(place.timezone);
    const base = allOf(studyScope(access), { facilityId });
    const itemBase = allOf(studyScope(access), { facilityId, type: 'radiology' });
    const now = new Date();
    const studies = (extra) => RadiologyStudy.countDocuments(allOf(base, extra));
    const [
      pendingOrders,
      awaitingScheduling,
      scheduled,
      awaitingAcquisition,
      inProgress,
      awaitingInterpretation,
      pendingVerification,
      completedToday,
    ] = await Promise.all([
      DiagnosticOrder.countDocuments(allOf(base, { type: 'radiology', status: 'placed' })),
      DiagnosticOrderItem.countDocuments(allOf(itemBase, { status: 'placed' })),
      studies({ status: 'scheduled' }),
      studies({ status: 'scheduled', scheduledStart: between(undefined, now) }),
      studies({ status: 'in_progress' }),
      studies({ status: 'completed', reportStatus: inList(['none', 'draft']) }),
      studies({ reportStatus: 'submitted' }),
      DiagnosticOrderItem.countDocuments(
        allOf(itemBase, { status: 'completed', completedAt: between(day.start, day.end) }),
      ),
    ]);
    const [acquisition, reporting, verification, unscheduled] = await Promise.all([
      RadiologyStudy.find(allOf(base, { status: 'scheduled' }))
        .sort({ scheduledStart: 1 })
        .limit(8)
        .lean(),
      RadiologyStudy.find(
        allOf(base, { status: 'completed', reportStatus: inList(['none', 'draft']) }),
      )
        .sort({ completedAt: 1 })
        .limit(8)
        .lean(),
      RadiologyStudy.find(allOf(base, { reportStatus: 'submitted' }))
        .sort({ completedAt: 1 })
        .limit(8)
        .lean(),
      DiagnosticOrderItem.find(allOf(itemBase, { status: 'placed' }))
        .sort({ priorityRank: -1, createdAt: 1 })
        .limit(8)
        .lean(),
    ]);
    const [a, r, v, u] = await Promise.all([
      decorateStudies(access, acquisition),
      decorateStudies(access, reporting),
      decorateStudies(access, verification),
      core.queueRows(access, unscheduled),
    ]);
    return {
      date: day.date,
      counts: {
        pendingOrders,
        awaitingScheduling,
        scheduled,
        awaitingAcquisition,
        inProgress,
        awaitingInterpretation,
        pendingVerification,
        completedToday,
      },
      queues: { scheduling: u, acquisition: a, reporting: r, verification: v },
    };
  }

  return {
    schedule,
    reschedule,
    start,
    complete,
    cancelStudy,
    getStudy,
    saveReport,
    submitReport,
    returnReport,
    verifyReport,
    amendReport,
    reportHistory,
    listStudies,
    dashboard,
    reportVisibility,
  };
}
