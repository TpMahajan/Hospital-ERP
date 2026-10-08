import { formatClock } from '../../lib/time.js';

const STATUS_HELP = {
  booked: 'Already booked',
  blocked: 'Provider unavailable',
  past: 'Time has passed',
  closed: 'Outside the booking window',
};

/**
 * The time slots of one provider on one day. Only `available` slots can be chosen; the others stay visible and
 * labelled, so reception can tell a patient "that time is taken" instead of the slot silently vanishing.
 * Slots are advice — the server re-validates the choice when the appointment is booked.
 */
export function SlotPicker({ slots, value, onChange, showUnavailable = true }) {
  const shown = showUnavailable ? slots : slots.filter((s) => s.status === 'available');
  if (shown.length === 0) return null;
  return (
    <div className="slots" role="group" aria-label="Available times">
      {shown.map((s) => {
        const available = s.status === 'available';
        return (
          <button
            key={s.startAt}
            type="button"
            className={`slot slot--${s.status}`}
            aria-pressed={value === s.startAt}
            disabled={!available}
            title={available ? undefined : STATUS_HELP[s.status]}
            onClick={() => onChange(s)}
          >
            {formatClock(s.startTime)}
            {!available && <span className="visually-hidden"> — {STATUS_HELP[s.status]}</span>}
          </button>
        );
      })}
    </div>
  );
}
