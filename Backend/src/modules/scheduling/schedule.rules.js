import {
  addDays,
  daysBetween,
  hhmm,
  localDateOf,
  localTimeOf,
  minutesOf,
  weekdayOf,
  zonedToUtc,
} from '../../core/time/zoned.js';

/**
 * Pure scheduling rules (no I/O) — unit tested. A schedule pattern + a calendar date → the slots of that day.
 */

/** Validate a weekly pattern; returns an array of `{path, message}` problems (empty = valid). */
export function patternProblems(weekly) {
  const problems = [];
  weekly.forEach((d, i) => {
    const sorted = [...d.ranges].sort((a, b) => a.start.localeCompare(b.start));
    sorted.forEach((r, j) => {
      if (r.start >= r.end)
        problems.push({
          path: `weekly.${i}.ranges`,
          message: `${d.day}: ${r.start}–${r.end} must start before it ends`,
        });
      if (j > 0 && sorted[j - 1].end > r.start)
        problems.push({
          path: `weekly.${i}.ranges`,
          message: `${d.day}: sessions ${sorted[j - 1].start}–${sorted[j - 1].end} and ${r.start}–${r.end} overlap`,
        });
    });
  });
  return problems;
}

/** Does the schedule apply on this local date (validity window + weekday has sessions)? */
export function appliesOn(schedule, dateStr) {
  if (schedule.status !== 'active') return false;
  if (schedule.validFrom && dateStr < schedule.validFrom) return false;
  if (schedule.validTo && dateStr > schedule.validTo) return false;
  return true;
}

/** Slot grid of one local date: `[{ startTime, endTime, startAt, endAt }]` in start order. */
export function slotsForDate(schedule, dateStr, timeZone) {
  if (!appliesOn(schedule, dateStr)) return [];
  const day = schedule.weekly.find((d) => d.day === weekdayOf(dateStr));
  if (!day) return [];
  const step = schedule.slotMinutes;
  const slots = [];
  for (const r of [...day.ranges].sort((a, b) => a.start.localeCompare(b.start))) {
    for (let t = minutesOf(r.start); t + step <= minutesOf(r.end); t += step) {
      const startAt = zonedToUtc(dateStr, hhmm(t), timeZone);
      // A wall-clock time skipped by a daylight-saving change does not exist: no slot is offered there.
      if (localTimeOf(startAt, timeZone) !== hhmm(t)) continue;
      slots.push({
        startTime: hhmm(t),
        endTime: hhmm(t + step),
        startAt,
        endAt: zonedToUtc(dateStr, hhmm(t + step), timeZone),
      });
    }
  }
  return slots;
}

/** Do two half-open instants overlap? */
export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/**
 * Weekly working minutes by weekday for one schedule, as `[{day, from, to}]` — used to detect a provider being
 * scheduled in two places at the same time (their validity windows must also overlap for it to matter).
 */
export function weeklyIntervals(schedule) {
  return schedule.weekly.flatMap((d) =>
    d.ranges.map((r) => ({ day: d.day, from: minutesOf(r.start), to: minutesOf(r.end) })),
  );
}

export function windowsOverlap(a, b) {
  const aFrom = a.validFrom ?? '0000-01-01';
  const aTo = a.validTo ?? '9999-12-31';
  const bFrom = b.validFrom ?? '0000-01-01';
  const bTo = b.validTo ?? '9999-12-31';
  return aFrom <= bTo && bFrom <= aTo;
}

/** First clash between two schedules of the same provider (different places), or null. */
export function clash(a, b) {
  if (!windowsOverlap(a, b)) return null;
  const bi = weeklyIntervals(b);
  for (const x of weeklyIntervals(a)) {
    const hit = bi.find((y) => y.day === x.day && x.from < y.to && y.from < x.to);
    if (hit)
      return {
        day: x.day,
        from: hhmm(Math.max(x.from, hit.from)),
        to: hhmm(Math.min(x.to, hit.to)),
      };
  }
  return null;
}

/** The local dates `from…to` inclusive (bounded by the caller). */
export function dateRange(from, to) {
  const n = daysBetween(from, to);
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

export { localDateOf };
