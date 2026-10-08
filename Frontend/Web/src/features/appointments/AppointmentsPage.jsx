import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import {
  Button,
  DataTable,
  PageHeader,
  SelectField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  APPOINTMENT_TYPE,
  AppointmentStatusBadge,
  Segmented,
  usePlaces,
  useProviders,
} from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { api } from '../../lib/apiClient.js';
import { dateInZone } from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { useUrlFilters } from '../clinical/useUrlFilters.js';
import { DATE_PRESETS, STATUS_FILTERS, whenText } from './common.jsx';
import { CheckInDialog } from '../opd/CheckInDialog.jsx';

const DEFAULTS = {
  q: '',
  from: '',
  to: '',
  status: '',
  type: '',
  facilityId: '',
  departmentId: '',
  providerId: '',
  page: '1',
};

/** /appointments — the booking list: server-side search and filters that live in the URL. */
export function AppointmentsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const filters = useUrlFilters(DEFAULTS);
  const f = filters.values;
  const [searchText, setSearchText] = useState(f.q);
  const today = dateInZone(new Date());
  const { facilities } = usePlaces('appointment.read');
  const facility = facilities.find((x) => x.id === f.facilityId);
  const { providers } = useProviders({ facilityId: f.facilityId, departmentId: f.departmentId });
  const [checkIn, setCheckIn] = useState(null);

  const params = {
    page: f.page,
    limit: 20,
    sort: 'startAt',
    q: f.q || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    status: f.status || undefined,
    type: f.type || undefined,
    facilityId: f.facilityId || undefined,
    departmentId: f.departmentId || undefined,
    providerId: f.providerId || undefined,
  };
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/appointments',
    params,
    {
      keepPrevious: true,
    },
  );
  useRealtimeEvent('appointment.status.changed', reload);

  const preset =
    DATE_PRESETS(today).find((p) => p.from === f.from && p.to === f.to)?.key ??
    (f.from || f.to ? 'custom' : 'all');
  const act = async (a, path, success, body) => {
    try {
      await api.post(`/api/v1/appointments/${a.id}/${path}`, body);
      toast.show({ tone: 'success', title: success });
      reload();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Action failed', message: err.message });
    }
  };

  const columns = [
    {
      key: 'when',
      header: 'When',
      width: '11rem',
      render: (a) => (
        <div>
          <strong>{whenText(a)}</strong>
          <div className="field__hint mono">{a.number}</div>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => (
        <div className="wrap-anywhere">
          <Link to={`/appointments/${a.id}`} onClick={(e) => e.stopPropagation()}>
            <strong>{a.patient.displayName ?? 'Unknown patient'}</strong>
          </Link>
          <div className="field__hint">
            <span className="mono">{a.patient.mrn}</span>
            {a.patient.age?.display ? ` · ${a.patient.age.display}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      render: (a) => (
        <div>
          {a.provider.displayName}
          <div className="field__hint">{a.department.name}</div>
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (a) => APPOINTMENT_TYPE[a.type] ?? a.type },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <AppointmentStatusBadge status={a.status} />,
    },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (a) => (
        <span className="row" onClick={(e) => e.stopPropagation()}>
          {a.actions.includes('check_in') && (
            <Button size="sm" onClick={() => setCheckIn(a)}>
              Check in
            </Button>
          )}
          {a.actions.includes('confirm') && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => act(a, 'confirm', 'Appointment confirmed')}
            >
              Confirm
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Appointments"
        description="Find, confirm and check in patients. Filters are kept in the address, so you can bookmark or share a view."
        actions={
          <>
            <Link className="btn btn--secondary" to="/appointments/calendar">
              Calendar view
            </Link>
            <Can permission="appointment.create">
              <Link className="btn btn--primary" to="/appointments/new">
                Book appointment
              </Link>
            </Can>
          </>
        }
      />
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          filters.set({ q: searchText.trim() });
        }}
        role="search"
      >
        <TextField
          label="Search patient"
          type="search"
          value={searchText}
          placeholder="Name or MRN"
          onChange={(e) => setSearchText(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        <div className="field">
          <span className="field__label" id="date-range-label">
            Date
          </span>
          <Segmented
            label="Date range"
            value={preset}
            onChange={(key) => {
              if (key === 'all') filters.set({ from: '', to: '' });
              else {
                const p = DATE_PRESETS(today).find((x) => x.key === key);
                if (p) filters.set({ from: p.from, to: p.to });
              }
            }}
            options={[
              { value: 'all', label: 'Any' },
              ...DATE_PRESETS(today).map((p) => ({ value: p.key, label: p.label })),
              ...(preset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : []),
            ]}
          />
        </div>
        <TextField
          label="From"
          type="date"
          value={f.from}
          onChange={(e) => filters.set({ from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          value={f.to}
          min={f.from || undefined}
          onChange={(e) => filters.set({ to: e.target.value })}
        />
      </form>
      <div className="toolbar">
        <SelectField
          label="Status"
          value={f.status}
          onChange={(e) => filters.set({ status: e.target.value })}
          placeholder="Any status"
          options={STATUS_FILTERS}
        />
        <SelectField
          label="Type"
          value={f.type}
          onChange={(e) => filters.set({ type: e.target.value })}
          placeholder="Any type"
          options={Object.entries(APPOINTMENT_TYPE).map(([value, label]) => ({ value, label }))}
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
          placeholder={f.departmentId ? 'All providers' : 'Choose a department first'}
          options={providers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        {filters.activeCount > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              setSearchText('');
              filters.clear();
            }}
          >
            Clear filters ({filters.activeCount})
          </Button>
        )}
      </div>
      <DataTable
        replacing={placeholder}
        caption="Appointments"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        pagination={meta?.pagination}
        onPageChange={(page) => filters.set({ page: String(page) })}
        onRowClick={(a) => navigate(`/appointments/${a.id}`)}
        emptyTitle={
          filters.activeCount ? 'No appointments match these filters' : 'No appointments yet'
        }
        emptyDescription={
          filters.activeCount
            ? 'Clear a filter or widen the date range.'
            : can('appointment.create')
              ? 'Book the first appointment from the button above.'
              : undefined
        }
      />
      <CheckInDialog
        appointment={checkIn}
        onClose={() => setCheckIn(null)}
        onDone={(result) => {
          setCheckIn(null);
          toast.show({ tone: 'success', title: `Checked in — token ${result.queue.tokenLabel}` });
          reload();
        }}
      />
    </div>
  );
}
