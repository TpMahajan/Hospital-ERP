import { Link } from 'react-router';
import { formatClock, minutesOf } from '../../lib/time.js';

/** Greedy lane assignment so overlapping blocks in one column sit side by side instead of hiding each other. */
export function layoutLanes(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const lanesEnd = [];
  const placed = sorted.map((item) => {
    let lane = lanesEnd.findIndex((end) => end <= item.start);
    if (lane === -1) lane = lanesEnd.length;
    lanesEnd[lane] = item.end;
    return { ...item, lane };
  });
  // lane count per overlapping cluster is approximated by the column's maximum — simple and stable
  return { placed, lanes: Math.max(1, lanesEnd.length) };
}

/**
 * A day or week time grid. Columns are providers (day view) or days (week view); blocks are positioned by start time and
 * duration. The visible hours stretch to include every block. Blocks are real links, so the grid is fully keyboard
 * operable, and each has an accessible name with time, patient and status.
 *
 * columns: [{ key, label, sublabel? }]
 * items:   [{ id, columnKey, startTime 'HH:MM', minutes, title, subtitle, tone, status, to }]
 */
export function TimeGrid({ columns, items, startHour = 8, endHour = 18, label = 'Schedule' }) {
  // Show the hours that matter: wrap the bookings (with an hour of context either side, at least six hours tall), or the
  // default working day when there are none — so an evening clinic is never scrolled off-screen.
  const starts = items.map((i) => minutesOf(i.startTime));
  const ends = items.map((i) => minutesOf(i.startTime) + i.minutes);
  let from = startHour;
  let to = endHour;
  if (items.length) {
    from = Math.max(0, Math.floor(Math.min(...starts) / 60) - 1);
    to = Math.min(24, Math.ceil(Math.max(...ends) / 60) + 1);
    if (to - from < 6) {
      const grow = 6 - (to - from);
      from = Math.max(0, from - Math.floor(grow / 2));
      to = Math.min(24, from + 6);
    }
  }
  // The shortest booking must stay readable on one line (~28px), so the hour height follows the slot length.
  const shortest = items.length ? Math.min(...items.map((i) => i.minutes)) : 60;
  const hourHeight = Math.min(160, Math.max(56, Math.ceil((28 * 60) / Math.max(5, shortest))));
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const px = (min) => ((min - from * 60) / 60) * hourHeight;

  return (
    <div
      className="tgrid"
      role="group"
      aria-label={label}
      style={{ '--tgrid-cols': columns.length, '--tgrid-hour': `${hourHeight}px` }}
    >
      <div className="tgrid__head">
        <div className="tgrid__corner" aria-hidden="true" />
        {columns.map((c) => (
          <div key={c.key} className="tgrid__colhead">
            <strong className="truncate">{c.label}</strong>
            {c.sublabel && <span className="muted truncate">{c.sublabel}</span>}
          </div>
        ))}
      </div>
      <div className="tgrid__body" style={{ height: hours.length * hourHeight }}>
        <div className="tgrid__hours" aria-hidden="true">
          {hours.map((h) => (
            <div key={h} className="tgrid__hour" style={{ height: hourHeight }}>
              {formatClock(`${String(h).padStart(2, '0')}:00`)}
            </div>
          ))}
        </div>
        {columns.map((c) => {
          const colItems = items
            .filter((i) => i.columnKey === c.key)
            .map((i) => ({
              ...i,
              start: minutesOf(i.startTime),
              end: minutesOf(i.startTime) + i.minutes,
            }));
          const { placed, lanes } = layoutLanes(colItems);
          return (
            <div key={c.key} className="tgrid__col">
              {placed.map((b) => (
                <Link
                  key={b.id}
                  to={b.to}
                  className={`tblock tblock--${b.tone ?? 'neutral'}`}
                  style={{
                    top: px(b.start),
                    height: Math.max(22, px(b.end) - px(b.start) - 2),
                    left: `calc(${(b.lane / lanes) * 100}% + 2px)`,
                    width: `calc(${100 / lanes}% - 4px)`,
                  }}
                  aria-label={`${formatClock(b.startTime)}, ${b.title}, ${b.statusLabel ?? ''}`}
                >
                  <span className="tblock__time">{formatClock(b.startTime)}</span>
                  <span className="tblock__title truncate">{b.title}</span>
                  {b.subtitle && <span className="tblock__sub truncate">{b.subtitle}</span>}
                </Link>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
