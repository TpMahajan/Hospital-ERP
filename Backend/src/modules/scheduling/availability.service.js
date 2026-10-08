import { SLOT_HOLDING_STATUSES } from '@hospital-erp/shared';
import { gte, inList, lt } from '../../core/db/query.js';
import { validationError } from '../../core/errors/app-error.js';
import { Appointment } from '../appointments/appointment.model.js';
import { DoctorSchedule, ScheduleBlock } from './schedule.model.js';
import { overlaps, slotsForDate } from './schedule.rules.js';
import { addDays, daysBetween, localDateOf, zonedToUtc } from '../../core/time/zoned.js';

export const MAX_AVAILABILITY_DAYS = 14;

/**
 * Availability = the schedule's slot grid minus blocks minus booked appointments minus the past (ADR-0026).
 * Computed on demand — there is no slot table. A slot is only ever CLAIMED by an appointment, and booking re-runs this
 * same computation inside its transaction, so what the screen shows is advice and what the server accepts is the rule.
 */
export function createAvailabilityService({ placement, settings, providers }) {
  /** Slots of ONE provider's schedule over [fromDate, toDate], annotated with a status. */
  async function slotsFor(schedule, { fromDate, toDate, timezone, now, windowEnd, blocks, held }) {
    const days = [];
    const span = daysBetween(fromDate, toDate);
    for (let i = 0; i <= span; i += 1) {
      const date = addDays(fromDate, i);
      const slots = slotsForDate(schedule, date, timezone).map((s) => {
        let status = 'available';
        if (date > windowEnd) status = 'closed';
        else if (s.startAt <= now) status = 'past';
        else if (blocks.some((b) => overlaps(s.startAt, s.endAt, b.startAt, b.endAt)))
          status = 'blocked';
        else if (held.some((a) => overlaps(s.startAt, s.endAt, a.startAt, a.endAt)))
          status = 'booked';
        return {
          startAt: s.startAt,
          endAt: s.endAt,
          startTime: s.startTime,
          endTime: s.endTime,
          status,
        };
      });
      days.push({ date, slots });
    }
    return days;
  }

  async function bookingWindowEnd(place, today) {
    const days = await settings.resolve(
      place.organizationId,
      'appointment.booking_window_days',
      place.facility._id,
    );
    return { days, end: addDays(today, days) };
  }

  async function availability(access, { facilityId, departmentId, providerId, from, to }) {
    const place = await placement.resolve(access, 'schedule.read', { facilityId, departmentId });
    const toDate = to ?? from;
    if (daysBetween(from, toDate) + 1 > MAX_AVAILABILITY_DAYS)
      throw validationError([
        {
          path: 'to',
          message: `Ask for at most ${MAX_AVAILABILITY_DAYS} days at a time`,
          code: 'range_too_long',
        },
      ]);
    const now = new Date();
    const today = localDateOf(now, place.timezone);
    const window = await bookingWindowEnd(place, today);
    const schedules = await DoctorSchedule.find({
      organizationId: place.organizationId,
      facilityId: place.facility._id,
      departmentId: place.department._id,
      status: 'active',
      ...(providerId ? { providerId } : {}),
    }).limit(50);
    if (!schedules.length) return { timezone: place.timezone, today, providers: [] };
    const winStart = zonedToUtc(from, '00:00', place.timezone);
    const winEnd = zonedToUtc(addDays(toDate, 1), '00:00', place.timezone);
    const ids = schedules.map((s) => String(s.providerId));
    const [blocks, held, names] = await Promise.all([
      ScheduleBlock.find({
        providerId: inList(ids),
        facilityId: place.facility._id,
        status: 'active',
        startAt: lt(winEnd),
        endAt: gte(winStart),
      }).lean(),
      Appointment.find(
        {
          providerId: inList(ids),
          holdsSlot: true,
          status: inList(SLOT_HOLDING_STATUSES),
          startAt: lt(winEnd),
          endAt: gte(winStart),
        },
        { providerId: 1, startAt: 1, endAt: 1 },
      ).lean(),
      providers.names(ids),
    ]);
    const out = [];
    for (const s of schedules) {
      const pid = String(s.providerId);
      const days = await slotsFor(s, {
        fromDate: from,
        toDate,
        timezone: place.timezone,
        now,
        windowEnd: window.end,
        blocks: blocks.filter((b) => String(b.providerId) === pid),
        held: held.filter((a) => String(a.providerId) === pid),
      });
      out.push({
        provider: names.get(pid) ?? { id: pid, displayName: 'Unknown provider', designation: null },
        scheduleId: String(s._id),
        slotMinutes: s.slotMinutes,
        days,
      });
    }
    out.sort((a, b) => a.provider.displayName.localeCompare(b.provider.displayName));
    return { timezone: place.timezone, today, bookingWindowDays: window.days, providers: out };
  }

  return { availability, slotsFor, bookingWindowEnd };
}
