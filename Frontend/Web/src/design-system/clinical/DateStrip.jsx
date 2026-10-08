import { addDays, dayNumber, monthShort, weekdayShort } from '../../lib/time.js';

/**
 * A scrollable strip of days (14 by default) starting at `from`, plus a native date input to jump anywhere in the booking
 * window. Days with no availability are disabled so an invalid pick cannot be made.
 */
export function DateStrip({
  value,
  onChange,
  from,
  days = 14,
  availability = {},
  min,
  max,
  label = 'Choose a day',
}) {
  const list = Array.from({ length: days }, (_, i) => addDays(from, i));
  return (
    <div className="datestrip">
      <div className="datestrip__row" role="group" aria-label={label}>
        {list.map((d) => {
          const state = availability[d];
          const disabled = state === 0 || (min && d < min) || (max && d > max);
          return (
            <button
              key={d}
              type="button"
              className="datestrip__day"
              aria-pressed={value === d}
              disabled={disabled}
              onClick={() => onChange(d)}
              aria-label={`${weekdayShort(d)} ${dayNumber(d)} ${monthShort(d)}${state === 0 ? ', no slots' : state ? `, ${state} slots` : ''}`}
            >
              <span className="datestrip__wd">{weekdayShort(d)}</span>
              <span className="datestrip__num">{dayNumber(d)}</span>
              <span className="datestrip__mon">{monthShort(d)}</span>
              {typeof state === 'number' && state > 0 && (
                <span className="datestrip__count">{state}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
