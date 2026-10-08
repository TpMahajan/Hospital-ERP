import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  DataTable,
  PageHeader,
  SelectField,
  TextField,
} from '../../design-system/components/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { formatDateTime } from '../../lib/format.js';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { useListQuery } from '../admin/common.jsx';
import { PatientStatusBadge, ageText, genderLabel } from './common.jsx';

const STATUSES = ['active', 'inactive', 'deceased', 'archived', 'merged'];

/** /patients — server-side search, filters, sorting and pagination, always inside the caller's authorization scope. */
export function PatientsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const list = useListQuery({
    sort: { field: 'createdAt', direction: 'desc' },
    filters: {
      status: '',
      gender: '',
      facilityId: '',
      dob: '',
      registeredFrom: '',
      registeredTo: '',
    },
  });
  const [showMore, setShowMore] = useState(false);
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/patients',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const facilities = useApiGet(
    '/api/v1/facilities',
    { limit: 100, sort: 'name' },
    { enabled: can('facility.read'), staleTime: REFERENCE_TTL },
  );
  const options = useApiGet('/api/v1/patients/form-options', undefined, {
    enabled: can('patient.create'),
    staleTime: REFERENCE_TTL,
  });
  const genders = options.data?.genders ?? [
    { code: 'male', label: 'Male' },
    { code: 'female', label: 'Female' },
    { code: 'other', label: 'Other' },
    { code: 'unknown', label: 'Unknown' },
  ];
  const facilityOptions = facilities.data ?? options.data?.facilities ?? [];

  const columns = [
    {
      key: 'mrn',
      header: 'MRN',
      sortable: true,
      render: (p) => <span className="mono">{p.mrn}</span>,
    },
    {
      key: 'name',
      header: 'Patient',
      sortable: true,
      render: (p) => (
        <div>
          <Link to={`/patients/${p.id}`} onClick={(e) => e.stopPropagation()}>
            <strong>{p.displayName}</strong>
          </Link>
          <div className="field__hint">
            {genderLabel(p.gender, genders)} · {ageText(p)}
            {p.dateOfBirth ? ` · DOB ${p.dateOfBirth}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'mobile',
      header: 'Mobile',
      render: (p) => <span className="mono">{p.mobileMasked ?? '—'}</span>,
    },
    {
      key: 'facilities',
      header: 'Facilities',
      render: (p) =>
        p.facilities.length ? (
          <span className="chips">
            {p.facilities.map((f) => (
              <span key={f.id} className="chip">
                {f.name ?? '—'}
              </span>
            ))}
          </span>
        ) : (
          <span className="field__hint">Organization-wide</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (p) => <PatientStatusBadge status={p.status} />,
    },
    {
      key: 'lastActivityAt',
      header: 'Last activity',
      sortable: true,
      render: (p) => formatDateTime(p.lastActivityAt),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Patients"
        description="Search by name, MRN, mobile number, e-mail or identifier. You only see patients within your own access."
        actions={
          <Can permission="patient.create">
            <Link className="btn btn--primary" to="/patients/new">
              Register patient
            </Link>
          </Can>
        }
      />
      <div className="toolbar">
        <TextField
          label="Search patients"
          type="search"
          value={list.q}
          onChange={(e) => list.setQ(e.target.value)}
          placeholder="Name, MRN, mobile or e-mail"
        />
        <SelectField
          label="Status"
          value={list.filters.status}
          onChange={(e) => list.setFilter('status', e.target.value)}
          placeholder="Any (excl. merged)"
          options={STATUSES.map((s) => ({
            value: s,
            label: s.charAt(0).toUpperCase() + s.slice(1),
          }))}
        />
        {facilityOptions.length > 1 && (
          <SelectField
            label="Facility"
            value={list.filters.facilityId}
            onChange={(e) => list.setFilter('facilityId', e.target.value)}
            placeholder="All my facilities"
            options={facilityOptions.map((f) => ({ value: f.id, label: f.name }))}
          />
        )}
        <Button variant="ghost" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
          {showMore ? 'Fewer filters' : 'More filters'}
        </Button>
      </div>
      {showMore && (
        <div className="toolbar">
          <SelectField
            label="Gender"
            value={list.filters.gender}
            onChange={(e) => list.setFilter('gender', e.target.value)}
            placeholder="Any"
            options={genders.map((g) => ({ value: g.code, label: g.label }))}
          />
          <TextField
            label="Date of birth"
            type="date"
            value={list.filters.dob}
            onChange={(e) => list.setFilter('dob', e.target.value)}
          />
          <TextField
            label="Registered from"
            type="date"
            value={list.filters.registeredFrom}
            onChange={(e) => list.setFilter('registeredFrom', e.target.value)}
          />
          <TextField
            label="Registered to"
            type="date"
            value={list.filters.registeredTo}
            onChange={(e) => list.setFilter('registeredTo', e.target.value)}
          />
        </div>
      )}
      <DataTable
        replacing={placeholder}
        caption="Patients"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={list.sort}
        onSortChange={list.setSort}
        pagination={meta?.pagination}
        onPageChange={list.setPage}
        onRowClick={(p) => navigate(`/patients/${p.id}`)}
        emptyTitle="No patients found"
        emptyDescription="Try a different search or filter — or register the patient."
      />
    </div>
  );
}
