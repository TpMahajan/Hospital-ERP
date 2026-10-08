/**
 * Calendar/clock arithmetic in an IANA time zone, without a date library.
 *
 * Scheduling is a LOCAL-time problem ("Dr. Rao sees patients 09:00–13:00 on weekdays at this hospital"), but storage and
 * comparison must be UTC. Everything here converts at the edge: a local calendar date `YYYY-MM-DD` plus a local clock
 * time `HH:MM` in the organization's zone ⇄ a UTC instant. Daylight-saving transitions are handled by resolving the
 * zone offset at the candidate instant (twice, to settle across a transition); a local time that does not exist (spring
 * forward gap) resolves to the instant just after the gap, and an ambiguous one (fall back) to its first occurrence.
 */
import { WEEKDAYS } from '@hospital-erp/shared';

const formatters = new Map();
function formatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Wall-clock parts of an instant in `timeZone`. */
export function zonedParts(date, timeZone) {
  const out = {};
  for (const { type, value } of formatter(timeZone).formatToParts(date)) {
    if (type !== 'literal') out[type] = Number(value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour, minute: out.minute };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `YYYY-MM-DD` of an instant as seen in `timeZone`. */
export function localDateOf(date, timeZone) {
  const p = zonedParts(date, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** `HH:MM` of an instant as seen in `timeZone`. */
export function localTimeOf(date, timeZone) {
  const p = zonedParts(date, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Milliseconds the zone is ahead of UTC at instant `ms`. */
function offsetAt(ms, timeZone) {
  const p = zonedParts(new Date(ms), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
  // `ms` may carry seconds; compare at minute resolution
  return asUtc - Math.floor(ms / 60000) * 60000;
}

/**
 * The UTC instant at which the wall clock in `timeZone` reads `dateStr` `timeStr`.
 *
 * Both offsets that could apply around that day are tried (the one in force a day before and the one a day after) and only
 * candidates that really display the requested wall time are kept. Ambiguous (clocks fall back: the time occurs twice) →
 * the FIRST occurrence. Nonexistent (clocks spring forward: the time is skipped) → the instant the same wall-clock
 * reading would have had under the old offset, i.e. just AFTER the gap ("compatible" resolution).
 */
export function zonedToUtc(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, 0);
  const before = offsetAt(wall - 86_400_000, timeZone);
  const after = offsetAt(wall + 86_400_000, timeZone);
  const valid = [...new Set([before, after])]
    .map((offset) => wall - offset)
    .filter((t) => t + offsetAt(t, timeZone) === wall);
  return new Date(valid.length ? Math.min(...valid) : wall - before);
}

/** Add whole days to a `YYYY-MM-DD` calendar date (pure calendar arithmetic, no zone involved). */
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** `mon`…`sun` for a calendar date. */
export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return WEEKDAYS[(js + 6) % 7];
}

/** Whole days from `a` to `b` (calendar dates). */
export function daysBetween(a, b) {
  const t = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86_400_000);
}

export const minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const hhmm = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

export const isDateString = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
