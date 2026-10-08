import { AUDIT_EVENTS } from '@hospital-erp/shared';
import { conflict, notFound, validationError } from '../../core/errors/app-error.js';
import { gte, inList, lt, ne } from '../../core/db/query.js';
import { allOf, paginate, snapshot, diffSnapshots } from '../master-data/index.js';
import { scopeFilter } from '../rbac/scope-filter.js';
import { Facility, Department } from '../organizations/organization.model.js';
import { Appointment } from '../appointments/appointment.model.js';
import { DoctorSchedule, ScheduleBlock } from './schedule.model.js';
import { clash, patternProblems, slotsForDate } from './schedule.rules.js';
import { localDateOf } from '../../core/time/zoned.js';

const EDITABLE = ['slotMinutes', 'weekly', 'validFrom', 'validTo', 'notes'];
const invalid = (path, message, code = 'invalid') => ({ path, message, code });

/**
 * Provider schedules and blocks (ADR-0026). Authority: `schedule.manage` at the schedule's exact facility/department;
 * reads need `schedule.read` in scope. A provider may not be scheduled in two places at the same hour, and a block
 * cannot be placed over appointments that are still booked — staff move those first (nothing is silently orphaned).
 */
export function createScheduleService({ audit, guards, placement, providers }) {
  const dto = (s, { provider, facility, department, warnings } = {}) => ({
    id: String(s._id),
    facilityId: String(s.facilityId),
    facilityName: facility?.name ?? null,
    departmentId: String(s.departmentId),
    departmentName: department?.name ?? null,
    providerId: String(s.providerId),
    provider: provider ?? null,
    slotMinutes: s.slotMinutes,
    weekly: s.weekly.map((d) => ({
      day: d.day,
      ranges: d.ranges.map((r) => ({ start: r.start, end: r.end })),
    })),
    validFrom: s.validFrom ?? null,
    validTo: s.validTo ?? null,
    notes: s.notes ?? null,
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    ...(warnings ? { warnings } : {}),
  });

  async function decorate(items) {
    const [provs, facs, deps] = await Promise.all([
      providers.names(items.map((s) => s.providerId)),
      Facility.find(
        { _id: inList([...new Set(items.map((s) => String(s.facilityId)))]) },
        { name: 1 },
      ).lean(),
      Department.find(
        { _id: inList([...new Set(items.map((s) => String(s.departmentId)))]) },
        { name: 1 },
      ).lean(),
    ]);
    const f = new Map(facs.map((x) => [String(x._id), x]));
    const d = new Map(deps.map((x) => [String(x._id), x]));
    return items.map((s) =>
      dto(s, {
        provider: provs.get(String(s.providerId)) ?? null,
        facility: f.get(String(s.facilityId)),
        department: d.get(String(s.departmentId)),
      }),
    );
  }

  async function load(access, id, permission = 'schedule.read') {
    const s = await DoctorSchedule.findOne({ _id: id });
    if (!s) throw notFound('Schedule not found');
    const target = {
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      departmentId: s.departmentId,
    };
    if (!access.can('schedule.read', target)) throw notFound('Schedule not found');
    if (permission !== 'schedule.read' && !access.can(permission, target))
      await guards.deny(permission, target);
    return s;
  }

  async function assertNoClash(candidate, ignoreId) {
    const others = await DoctorSchedule.find({
      providerId: candidate.providerId,
      status: 'active',
      ...(ignoreId ? { _id: ne(ignoreId) } : {}),
    }).lean();
    for (const other of others) {
      const hit = clash(candidate, other);
      if (hit) {
        const place =
          String(other.facilityId) === String(candidate.facilityId)
            ? 'another department of this facility'
            : 'another facility';
        throw conflict(
          `This provider is already scheduled at ${place} on ${hit.day} ${hit.from}–${hit.to}`,
          {
            details: [
              {
                path: 'weekly',
                message: `Overlaps an existing schedule (${hit.day} ${hit.from}–${hit.to})`,
                code: 'schedule_overlap',
              },
            ],
          },
        );
      }
    }
  }

  /** Future booked appointments that fall outside the pattern — information, never a blocker. */
  async function outsidePattern(s, timeZone) {
    const today = localDateOf(new Date(), timeZone);
    const booked = await Appointment.find(
      {
        providerId: s.providerId,
        facilityId: s.facilityId,
        departmentId: s.departmentId,
        holdsSlot: true,
        status: inList(['scheduled', 'confirmed']),
        localDate: gte(today),
      },
      { localDate: 1, startTime: 1 },
    )
      .limit(500)
      .lean();
    let outside = 0;
    for (const a of booked) {
      const ok = slotsForDate(s, a.localDate, timeZone).some((x) => x.startTime === a.startTime);
      if (!ok) outside += 1;
    }
    return outside;
  }

  async function create(access, body) {
    const place = await placement.resolve(access, 'schedule.manage', body);
    const problems = patternProblems(body.weekly);
    if (problems.length)
      throw validationError(problems.map((p) => invalid(p.path, p.message, 'invalid_pattern')));
    await providers.assertProvider(place.organizationId, body.providerId, place.target);
    const doc = new DoctorSchedule({
      organizationId: place.organizationId,
      facilityId: place.facility._id,
      departmentId: place.department._id,
      providerId: body.providerId,
      slotMinutes: body.slotMinutes,
      weekly: body.weekly,
      validFrom: body.validFrom,
      validTo: body.validTo,
      notes: body.notes,
      createdBy: access.userId,
      updatedBy: access.userId,
    });
    await assertNoClash(doc);
    try {
      await doc.save();
    } catch (err) {
      if (err?.code === 11000)
        throw conflict('This provider already has an active schedule in this department', {
          details: [invalid('providerId', 'An active schedule already exists here', 'duplicate')],
        });
      throw err;
    }
    await audit.record({
      event: AUDIT_EVENTS.SCHEDULE_CREATED,
      organizationId: doc.organizationId,
      facilityId: doc.facilityId,
      target: { type: 'DoctorSchedule', id: doc._id },
      metadata: {
        departmentId: String(doc.departmentId),
        providerId: String(doc.providerId),
        slotMinutes: doc.slotMinutes,
      },
    });
    return (await decorate([doc]))[0];
  }

  async function list(access, query) {
    const filter = allOf(scopeFilter(access, 'schedule.read'), {
      ...(query.facilityId ? { facilityId: query.facilityId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.status ? { status: query.status } : {}),
    });
    const { items, total } = await paginate(DoctorSchedule, {
      filter,
      sort: query.sort,
      page: query.page,
      limit: query.limit,
    });
    return { items: await decorate(items), total };
  }

  async function get(access, id) {
    const s = await load(access, id);
    const place = await placement
      .resolve(access, 'schedule.read', {
        facilityId: s.facilityId,
        departmentId: s.departmentId,
      })
      .catch(() => null);
    return {
      ...(await decorate([s]))[0],
      warnings: place
        ? { appointmentsOutsidePattern: await outsidePattern(s, place.timezone) }
        : undefined,
    };
  }

  async function update(access, id, body) {
    const s = await load(access, id, 'schedule.manage');
    const before = snapshot(s, EDITABLE);
    if (body.weekly) {
      const problems = patternProblems(body.weekly);
      if (problems.length)
        throw validationError(problems.map((p) => invalid(p.path, p.message, 'invalid_pattern')));
    }
    for (const k of EDITABLE) {
      if (body[k] === undefined) continue;
      s.set(k, body[k] === null ? undefined : body[k]);
    }
    if (s.validFrom && s.validTo && s.validFrom > s.validTo)
      throw validationError([invalid('validTo', 'The end date must not be before the start date')]);
    if (s.status === 'active') await assertNoClash(s, s._id);
    s.updatedBy = access.userId;
    const diff = diffSnapshots(before, snapshot(s, EDITABLE));
    if (!diff) return (await decorate([s]))[0];
    await s.save();
    await audit.record({
      event: AUDIT_EVENTS.SCHEDULE_UPDATED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DoctorSchedule', id: s._id },
      metadata: { fields: Object.keys(diff.after) },
      changes: diff,
    });
    const place = await placement.resolve(access, 'schedule.read', {
      facilityId: s.facilityId,
      departmentId: s.departmentId,
    });
    return dto(s, {
      ...(await decorate([s]).then((r) => ({ provider: r[0].provider }))),
      warnings: { appointmentsOutsidePattern: await outsidePattern(s, place.timezone) },
    });
  }

  async function setStatus(access, id, { status, reason }) {
    const s = await load(access, id, 'schedule.manage');
    if (s.status === status)
      throw conflict(`Already ${status}`, {
        details: [invalid('status', `Already ${status}`, 'no_change')],
      });
    if (status === 'active') await assertNoClash(s, s._id);
    const from = s.status;
    s.status = status;
    s.statusChangedAt = new Date();
    s.statusChangedBy = access.userId;
    s.updatedBy = access.userId;
    try {
      await s.save();
    } catch (err) {
      if (err?.code === 11000)
        throw conflict('Another active schedule already exists for this provider here', {
          details: [invalid('status', 'An active schedule already exists here', 'duplicate')],
        });
      throw err;
    }
    await audit.record({
      event: AUDIT_EVENTS.SCHEDULE_STATUS_CHANGED,
      organizationId: s.organizationId,
      facilityId: s.facilityId,
      target: { type: 'DoctorSchedule', id: s._id },
      reason,
      metadata: { from, to: status },
    });
    return (await decorate([s]))[0];
  }

  // ------------------------------------------------------------------------------------------ blocks
  const blockDto = (b, { provider, facility } = {}) => ({
    id: String(b._id),
    providerId: String(b.providerId),
    provider: provider ?? null,
    facilityId: String(b.facilityId),
    facilityName: facility?.name ?? null,
    kind: b.kind,
    startAt: b.startAt,
    endAt: b.endAt,
    reason: b.reason ?? null,
    status: b.status,
    createdAt: b.createdAt,
  });

  async function decorateBlocks(items) {
    const [provs, facs] = await Promise.all([
      providers.names(items.map((b) => b.providerId)),
      Facility.find(
        { _id: inList([...new Set(items.map((b) => String(b.facilityId)))]) },
        { name: 1 },
      ).lean(),
    ]);
    const f = new Map(facs.map((x) => [String(x._id), x]));
    return items.map((b) =>
      blockDto(b, {
        provider: provs.get(String(b.providerId)),
        facility: f.get(String(b.facilityId)),
      }),
    );
  }

  async function createBlocks(access, body) {
    const start = new Date(body.startAt);
    const end = new Date(body.endAt);
    if (end - start > 366 * 86_400_000)
      throw validationError([invalid('endAt', 'A block cannot be longer than a year')]);
    const places = [];
    for (const facilityId of [...new Set(body.facilityIds)])
      places.push(await placement.resolveFacility(access, 'schedule.manage', facilityId));
    const organizationId = places[0].organizationId;
    if (places.some((p) => String(p.organizationId) !== String(organizationId)))
      throw validationError([invalid('facilityIds', 'Facilities must belong to one organization')]);
    // The provider must exist in this organization (not necessarily scheduled at every facility listed).
    const known = await providers.names([body.providerId]);
    if (!known.has(String(body.providerId)))
      throw validationError([invalid('providerId', 'Unknown provider', 'not_a_provider')]);
    // Booked appointments inside the window must be moved first.
    const clashing = await Appointment.countDocuments({
      providerId: body.providerId,
      facilityId: inList(places.map((p) => String(p.facility._id))),
      holdsSlot: true,
      status: inList(['scheduled', 'confirmed', 'checked_in', 'in_progress']),
      startAt: lt(end),
      endAt: gte(new Date(start.getTime() + 1)),
    });
    if (clashing)
      throw conflict(
        `${clashing} booked appointment${clashing === 1 ? '' : 's'} fall inside this period — reschedule or cancel them first`,
        {
          details: [
            {
              path: 'startAt',
              message: 'Booked appointments overlap this block',
              code: 'appointments_conflict',
              count: clashing,
            },
          ],
        },
      );
    const docs = await ScheduleBlock.insertMany(
      places.map((p) => ({
        organizationId,
        providerId: body.providerId,
        facilityId: p.facility._id,
        kind: body.kind,
        startAt: start,
        endAt: end,
        reason: body.reason,
        createdBy: access.userId,
      })),
    );
    for (const b of docs)
      await audit.record({
        event: AUDIT_EVENTS.SCHEDULE_BLOCK_CREATED,
        organizationId,
        facilityId: b.facilityId,
        target: { type: 'ScheduleBlock', id: b._id },
        metadata: { providerId: String(b.providerId), kind: b.kind },
      });
    return { items: await decorateBlocks(docs) };
  }

  async function listBlocks(access, query) {
    const filter = allOf(scopeFilter(access, 'schedule.read', { departmentField: null }), {
      status: 'active',
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.facilityId ? { facilityId: query.facilityId } : {}),
      ...(query.from ? { endAt: gte(new Date(query.from)) } : {}),
      ...(query.to ? { startAt: lt(new Date(query.to)) } : {}),
    });
    const [items, total] = await Promise.all([
      ScheduleBlock.find(filter)
        .sort({ startAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      ScheduleBlock.countDocuments(filter),
    ]);
    return { items: await decorateBlocks(items), total };
  }

  async function removeBlock(access, id) {
    const b = await ScheduleBlock.findOne({ _id: id, status: 'active' });
    if (!b) throw notFound('Block not found');
    const target = { organizationId: b.organizationId, facilityId: b.facilityId };
    if (!access.can('schedule.read', target)) throw notFound('Block not found');
    if (!access.can('schedule.manage', target)) await guards.deny('schedule.manage', target);
    b.status = 'removed';
    b.removedAt = new Date();
    b.removedBy = access.userId;
    await b.save();
    await audit.record({
      event: AUDIT_EVENTS.SCHEDULE_BLOCK_REMOVED,
      organizationId: b.organizationId,
      facilityId: b.facilityId,
      target: { type: 'ScheduleBlock', id: b._id },
      metadata: { providerId: String(b.providerId) },
    });
    return { id: String(b._id), status: b.status };
  }

  return { create, list, get, update, setStatus, createBlocks, listBlocks, removeBlock };
}
