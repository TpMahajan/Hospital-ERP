import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import {
  Button,
  DataTable,
  PageHeader,
  SelectField,
  TextField,
} from '../../design-system/components/index.js';
import {
  ENCOUNTER_SOURCE,
  EncounterStatusBadge,
  PriorityBadge,
  Segmented,
  usePlaces,
  useProviders,
} from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { dateInZone, formatDay } from '../../lib/time.js';
import { formatDateTime } from '../../lib/format.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { useUrlFilters } from '../clinical/useUrlFilters.js';

const DEFAULTS = {
  q: '',
  status: '',
  facilityId: '',
  departmentId: '',
  providerId: '',
  day: 'today',
  from: '',
  to: '',
  page: '1',
};

/** /encounters — visits, newest first. Operational data only; open a visit for the clinical content you are permitted to see. */
export function EncountersPage() {
  const navigate = useNavigate();
  const filters = useUrlFilters(DEFAULTS);
  const f = filters.values;
  const [text, setText] = useState(f.q);
  const today = dateInZone(new Date());
  const { facilities } = usePlaces('encounter.read');
  const facility = facilities.find((x) => x.id === f.facilityId);
  const { providers } = useProviders({ facilityId: f.facilityId, departmentId: f.departmentId });
  const range =
    f.day === 'today'
      ? { from: today, to: today }
      : f.day === 'custom'
        ? { from: f.from || undefined, to: f.to || undefined }
        : {};
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/encounters',
    {
      page: f.page,
      limit: 20,
      q: f.q || undefined,
      status: f.status || undefined,
      facilityId: f.facilityId || undefined,
      departmentId: f.departmentId || undefined,
      providerId: f.providerId || undefined,
      ...range,
    },
    { keepPrevious: true },
  );
  useRealtimeEvent('encounter.status.changed', reload);

  const columns = [
    {
      key: 'visit',
      header: 'Visit',
      render: (e) => (
        <div>
          <strong className="mono">{e.number}</strong>
          <div className="field__hint">{formatDay(e.localDate)}</div>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (e) => (
        <div className="wrap-anywhere">
          <Link to={`/encounters/${e.id}`} onClick={(ev) => ev.stopPropagation()}>
            <strong>{e.patient.displayName ?? 'Unknown patient'}</strong>
          </Link>
          <div className="field__hint">
            <span className="mono">{e.patient.mrn}</span>
            {e.patient.age?.display ? ` · ${e.patient.age.display}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'doctor',
      header: 'Doctor',
      render: (e) => (
        <div>
          {e.provider?.displayName ?? <span className="muted">Not yet assigned</span>}
          <div className="field__hint">{e.department.name}</div>
        </div>
      ),
    },
    { key: 'source', header: 'Source', render: (e) => ENCOUNTER_SOURCE[e.source] ?? e.source },
    {
      key: 'status',
      header: 'Status',
      render: (e) => (
        <span className="row">
          <EncounterStatusBadge status={e.status} />
          <PriorityBadge priority={e.priority} />
        </span>
      ),
    },
    { key: 'arrived', header: 'Arrived', render: (e) => formatDateTime(e.registeredAt) },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Visits"
        description="Outpatient visits (encounters). Open one to document the consultation or review what happened."
      />
      <form
        className="toolbar"
        role="search"
        onSubmit={(ev) => {
          ev.preventDefault();
          filters.set({ q: text.trim() });
        }}
      >
        <TextField
          label="Search patient"
          type="search"
          value={text}
          placeholder="Name or MRN"
          onChange={(ev) => setText(ev.target.value)}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        <div className="field">
          <span className="field__label">Date</span>
          <Segmented
            label="Date range"
            value={f.day}
            onChange={(day) => filters.set({ day })}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'all', label: 'Any' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
        </div>
        {f.day === 'custom' && (
          <>
            <TextField
              label="From"
              type="date"
              value={f.from}
              onChange={(ev) => filters.set({ from: ev.target.value })}
            />
            <TextField
              label="To"
              type="date"
              value={f.to}
              min={f.from || undefined}
              onChange={(ev) => filters.set({ to: ev.target.value })}
            />
          </>
        )}
      </form>
      <div className="toolbar">
        <SelectField
          label="Status"
          value={f.status}
          onChange={(ev) => filters.set({ status: ev.target.value })}
          placeholder="Any status"
          options={[
            { value: 'waiting', label: 'Waiting' },
            { value: 'in_consultation', label: 'In consultation' },
            { value: 'completed', label: 'Completed' },
            { value: 'cancelled', label: 'Cancelled' },
          ]}
        />
        <SelectField
          label="Facility"
          value={f.facilityId}
          onChange={(ev) =>
            filters.set({ facilityId: ev.target.value, departmentId: '', providerId: '' })
          }
          placeholder="All my facilities"
          options={facilities.map((x) => ({ value: x.id, label: x.name }))}
        />
        <SelectField
          label="Department"
          value={f.departmentId}
          disabled={!facility}
          onChange={(ev) => filters.set({ departmentId: ev.target.value, providerId: '' })}
          placeholder="All departments"
          options={(facility?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
        />
        <SelectField
          label="Doctor"
          value={f.providerId}
          disabled={!f.departmentId}
          onChange={(ev) => filters.set({ providerId: ev.target.value })}
          placeholder={f.departmentId ? 'All doctors' : 'Choose a department'}
          options={providers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        {filters.activeCount > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              setText('');
              filters.clear();
            }}
          >
            Clear filters ({filters.activeCount})
          </Button>
        )}
      </div>
      <DataTable
        replacing={placeholder}
        caption="Visits"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        pagination={meta?.pagination}
        onPageChange={(page) => filters.set({ page: String(page) })}
        onRowClick={(e) => navigate(`/encounters/${e.id}`)}
        emptyTitle="No visits found"
        emptyDescription={
          f.day === 'today'
            ? 'No visits today yet. Choose “Any” to look further back.'
            : 'Try a different search or clear a filter.'
        }
      />
    </div>
  );
}
