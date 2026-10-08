import { useMemo, useState } from 'react';
import { useApiGet } from '../../lib/useApiGet.js';
import { addDays, dateInZone, formatLongDay } from '../../lib/time.js';
import { Button, ErrorState, Skeleton } from '../../design-system/components/index.js';
import { DateStrip, SlotPicker } from '../../design-system/clinical/index.js';

const WINDOW = 14;

/**
 * Pick a day and a time for one provider. Availability comes from the server (GET /schedules/availability, ≤ 14 days per
 * request): the strip shows how many slots each day has, days with none are disabled, and slots that are taken or blocked
 * stay visible but unselectable. This is advice — the booking transaction re-checks the slot, and `refreshKey` lets the
 * caller reload availability after a "slot was just taken" refusal.
 *
 * `value` is the chosen slot's `startAt` ISO string (or ''). `onChange(slot, date)`.
 */
export function SlotFinder({
  facilityId,
  departmentId,
  providerId,
  value,
  onChange,
  refreshKey = 0,
}) {
  const [anchor, setAnchor] = useState(null);
  const [picked, setPicked] = useState('');
  const from = anchor ?? dateInZone(new Date());
  const { data, loading, error, reload } = useApiGet(
    '/api/v1/schedules/availability',
    {
      facilityId,
      departmentId,
      providerId,
      from,
      to: addDays(from, WINDOW - 1),
      k: refreshKey || undefined,
    },
    { enabled: Boolean(facilityId && departmentId && providerId) },
  );
  const entry = data?.providers?.[0];
  const byDate = useMemo(
    () => Object.fromEntries((entry?.days ?? []).map((d) => [d.date, d.slots])),
    [entry],
  );
  const counts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(byDate).map(([d, s]) => [
          d,
          s.filter((x) => x.status === 'available').length,
        ]),
      ),
    [byDate],
  );
  const days = Object.keys(byDate);
  const firstOpen = days.find((d) => counts[d] > 0);
  const activeDate = picked && byDate[picked] ? picked : (firstOpen ?? days[0]);
  const slots = byDate[activeDate] ?? [];

  if (loading && !data) return <Skeleton height="9rem" />;
  if (error)
    return <ErrorState title="Could not load availability" error={error} onRetry={reload} />;
  if (!entry)
    return (
      <p className="banner" role="status">
        This provider has no working schedule here, so there is nothing to book. An administrator
        can set one up under Schedules.
      </p>
    );

  const shift = (n) => {
    setAnchor(addDays(from, n));
    setPicked('');
  };
  return (
    <div className="stack">
      <div className="row row--between">
        <span className="muted">
          Times are in the hospital’s time zone ({data.timezone}). Booking opens up to{' '}
          {data.bookingWindowDays} days ahead.
        </span>
        <span className="row">
          <Button
            variant="secondary"
            size="sm"
            disabled={from <= data.today}
            onClick={() => shift(-WINDOW)}
          >
            ← Earlier
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={addDays(from, WINDOW) > addDays(data.today, data.bookingWindowDays)}
            onClick={() => shift(WINDOW)}
          >
            Later →
          </Button>
        </span>
      </div>
      <DateStrip
        from={from}
        days={WINDOW}
        availability={counts}
        value={activeDate}
        onChange={setPicked}
      />
      {firstOpen === undefined && (
        <p className="banner" role="status">
          No free slots between {formatLongDay(from)} and {formatLongDay(addDays(from, WINDOW - 1))}
          . Try later dates.
        </p>
      )}
      <div>
        <h3 className="field__label">{activeDate ? formatLongDay(activeDate) : 'Pick a day'}</h3>
        {slots.length === 0 ? (
          <p className="muted">This provider does not work on this day.</p>
        ) : (
          <SlotPicker slots={slots} value={value} onChange={(s) => onChange(s, activeDate)} />
        )}
      </div>
    </div>
  );
}
