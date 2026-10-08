import { Link } from 'react-router';
import {
  Button,
  ErrorState,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
} from '../../design-system/components/index.js';
import {
  APPOINTMENT_STATUS,
  Segmented,
  TimeGrid,
  usePlaces,
  useProviders,
} from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import {
  addDays,
  dateInZone,
  formatDay,
  formatLongDay,
  startOfWeek,
  weekdayShort,
} from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { Can } from '../auth/guards.jsx';
import { useUrlFilters } from '../clinical/useUrlFilters.js';

const DEFAULTS = { view: 'day', date: '', facilityId: '', departmentId: '', providerId: '' };
const MINUTES = 20; // fallback block length when the schedule length is unknown
const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

/** /appointments/calendar — day (provider columns) and week (day columns) views over the compact calendar endpoint. */
export function CalendarPage() {
  const filters = useUrlFilters(DEFAULTS);
  const f = filters.values;
  const today = dateInZone(new Date());
  const date = f.date || today;
  const week = f.view === 'week';
  const from = week ? startOfWeek(date) : date;
  const to = week ? addDays(from, 6) : date;
  const { facilities } = usePlaces('appointment.read');
  const facility = facilities.find((x) => x.id === f.facilityId);
  const { providers } = useProviders({ facilityId: f.facilityId, departmentId: f.departmentId });

  const { data, meta, loading, error, reload } = useApiGet('/api/v1/appointments/calendar', {
    from,
    to,
    facilityId: f.facilityId || undefined,
    departmentId: f.departmentId || undefined,
    providerId: f.providerId || undefined,
    status: 'scheduled,confirmed,checked_in,in_progress,completed,no_show',
  });
  useRealtimeEvent('appointment.status.changed', reload);

  const rows = data ?? [];
  const columns = week
    ? Array.from({ length: 7 }, (_, i) => {
        const d = addDays(from, i);
        return { key: d, label: formatDay(d), sublabel: d === today ? 'Today' : undefined };
      })
    : [...new Map(rows.map((a) => [a.provider.id, a.provider])).values()]
        .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
        .map((p) => ({
          key: p.id,
          label: p.displayName ?? 'Provider',
          sublabel: p.designation ?? undefined,
        }));
  const items = rows.map((a) => ({
    id: a.id,
    columnKey: week ? a.localDate : a.provider.id,
    startTime: a.startTime,
    minutes: Math.max(10, Math.round((new Date(a.endAt) - new Date(a.startAt)) / 60000)) || MINUTES,
    title: a.patient.displayName ?? 'Patient',
    subtitle: week ? initials(a.provider.displayName) : a.patient.mrn,
    tone: APPOINTMENT_STATUS[a.status]?.tone ?? 'neutral',
    statusLabel: APPOINTMENT_STATUS[a.status]?.label,
    to: `/appointments/${a.id}`,
  }));

  const move = (n) => filters.set({ date: addDays(date, week ? 7 * n : n) });
  const title = week ? `${formatDay(from)} – ${formatDay(to)}` : formatLongDay(date);

  return (
    <div className="stack">
      <PageHeader
        title="Appointment calendar"
        description="See who is booked with whom. Select an appointment to open it."
        actions={
          <>
            <Link className="btn btn--secondary" to="/appointments">
              List view
            </Link>
            <Can permission="appointment.create">
              <Link className="btn btn--primary" to="/appointments/new">
                Book appointment
              </Link>
            </Can>
          </>
        }
      />
      <div className="toolbar">
        <Segmented
          label="Calendar view"
          value={f.view}
          onChange={(view) => filters.set({ view })}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ]}
        />
        <span className="row" role="group" aria-label="Change date">
          <Button
            variant="secondary"
            onClick={() => move(-1)}
            aria-label={week ? 'Previous week' : 'Previous day'}
          >
            ←
          </Button>
          <Button
            variant="secondary"
            onClick={() => filters.set({ date: '' })}
            disabled={!f.date || f.date === today}
          >
            Today
          </Button>
          <Button
            variant="secondary"
            onClick={() => move(1)}
            aria-label={week ? 'Next week' : 'Next day'}
          >
            →
          </Button>
        </span>
        <TextField
          label="Go to date"
          type="date"
          value={date}
          onChange={(e) => e.target.value && filters.set({ date: e.target.value })}
        />
        <SelectField
          label="Facility"
          value={f.facilityId}
          onChange={(e) =>
            filters.set({ facilityId: e.target.value, departmentId: '', providerId: '' })
          }
          placeholder="All my facilities"
          options={facilities.map((x) => ({ value: x.id, label: x.name }))}
        />
        <SelectField
          label="Department"
          value={f.departmentId}
          disabled={!facility}
          onChange={(e) => filters.set({ departmentId: e.target.value, providerId: '' })}
          placeholder="All departments"
          options={(facility?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
        />
        <SelectField
          label="Provider"
          value={f.providerId}
          disabled={!f.departmentId}
          onChange={(e) => filters.set({ providerId: e.target.value })}
          placeholder={f.departmentId ? 'All providers' : 'Choose a department'}
          options={providers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
      </div>
      <div className="row row--between">
        <h2 aria-live="polite">{title}</h2>
        <ul
          className="legend list-plain"
          style={{ display: 'flex', flexWrap: 'wrap' }}
          aria-label="Colour key"
        >
          {['scheduled', 'confirmed', 'checked_in', 'completed', 'no_show'].map((s) => (
            <li key={s}>
              <span
                className={`tblock tblock--${APPOINTMENT_STATUS[s].tone}`}
                style={{
                  position: 'static',
                  display: 'inline-block',
                  width: '0.8rem',
                  height: '0.8rem',
                  padding: 0,
                }}
                aria-hidden="true"
              />{' '}
              {APPOINTMENT_STATUS[s].label}
            </li>
          ))}
        </ul>
      </div>
      {error ? (
        <ErrorState title="Could not load the calendar" error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton height="24rem" />
      ) : columns.length === 0 ? (
        <div className="panel state" role="status">
          <p className="state__title">No appointments on {formatLongDay(date)}</p>
          <p>Nothing is booked for this selection. Try another day or clear a filter.</p>
        </div>
      ) : (
        <>
          <TimeGrid columns={columns} items={items} label={`Appointments, ${title}`} />
          {meta?.truncated && (
            <p className="banner banner--warning" role="note">
              Showing the first 1000 appointments — narrow the filters to see the rest.
            </p>
          )}
          <p className="muted">
            {rows.length} appointment{rows.length === 1 ? '' : 's'}
            {week ? ` · week of ${weekdayShort(from)} ${formatDay(from)}` : ''}
          </p>
        </>
      )}
    </div>
  );
}
