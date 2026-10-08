/**
 * Calendar/clock helpers for scheduling screens. The API speaks LOCAL calendar dates (`YYYY-MM-DD`) and clock times (`HH:MM`)
 * in the organization's time zone plus UTC instants; the UI never converts a clinic's wall clock through the browser's zone.
 */
const pad = (n) => String(n).padStart(2, '0');

export const isDateString = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** `YYYY-MM-DD` of an instant as seen in `timeZone` (falls back to the browser zone). */
export function dateInZone(date = new Date(), timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Monday of the week containing `dateStr`. */
export function startOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(dateStr, -dow);
}

const dateFmt = (opts) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...opts });
const asUtc = (dateStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export const formatDay = (dateStr) =>
  isDateString(dateStr)
    ? dateFmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(asUtc(dateStr))
    : '—';
export const formatLongDay = (dateStr) =>
  isDateString(dateStr)
    ? dateFmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
        asUtc(dateStr),
      )
    : '—';
export const weekdayShort = (dateStr) => dateFmt({ weekday: 'short' }).format(asUtc(dateStr));
export const dayNumber = (dateStr) => Number(dateStr.slice(8, 10));
export const monthShort = (dateStr) => dateFmt({ month: 'short' }).format(asUtc(dateStr));

/** `HH:MM` (24 h) → "9:30 AM". */
export function formatClock(hhmm) {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '—';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${suffix}`;
}

/** Wall-clock `HH:MM` of an instant in `timeZone`. */
export function clockInZone(iso, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso));
  } catch {
    return '—';
  }
}

export const minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** "12 min", "1 h 5 min" — waiting time for the queue. */
export function waitText(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function minutesSince(iso, now = Date.now()) {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

/** Milliseconds `timeZone` is ahead of UTC at instant `ms` (minute resolution). */
function offsetAt(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const p = Object.fromEntries(
    f
      .formatToParts(new Date(ms))
      .filter((x) => x.type !== 'literal')
      .map((x) => [x.type, Number(x.value)]),
  );
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000;
}

/**
 * The UTC instant at which the wall clock in `timeZone` reads `dateStr` `timeStr` (same rule as the API: the first occurrence of
 * an ambiguous time; a skipped time resolves just after the gap). Used for leave/blocks, which the API stores as instants.
 */
export function zonedToUtcIso(dateStr, timeStr, timeZone = 'UTC') {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const before = offsetAt(wall - 86_400_000, timeZone);
  const after = offsetAt(wall + 86_400_000, timeZone);
  const valid = [...new Set([before, after])]
    .map((o) => wall - o)
    .filter((t) => t + offsetAt(t, timeZone) === wall);
  return new Date(valid.length ? Math.min(...valid) : wall - before).toISOString();
}
