import { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  DataTable,
  ErrorState,
  FormError,
  Modal,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { Can } from '../auth/guards.jsx';
import {
  ActionDialog,
  FilterBar,
  StatusBadge,
  orNull,
  orgOptions,
  useListQuery,
  useOrganizations,
} from './common.jsx';

export const FACILITY_TYPES = [
  { value: 'hospital', label: 'Hospital' },
  { value: 'clinic', label: 'Clinic' },
  { value: 'diagnostic_center', label: 'Diagnostic centre' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'other', label: 'Other' },
];
const typeLabel = (t) => FACILITY_TYPES.find((x) => x.value === t)?.label ?? t;

function FacilityForm({ facility, onDone, onCancel }) {
  const creating = !facility;
  const { platform, organizations } = useOrganizations();
  const form = useFormState({
    organizationId: '',
    name: facility?.name ?? '',
    code: facility?.code ?? '',
    type: facility?.type ?? 'hospital',
    line1: facility?.address?.line1 ?? '',
    city: facility?.address?.city ?? '',
    state: facility?.address?.state ?? '',
    postalCode: facility?.address?.postalCode ?? '',
    phone: facility?.contact?.phone ?? '',
    email: facility?.contact?.email ?? '',
  });
  const f = form.field;

  const submit = form.handleSubmit(
    (v) => ({
      organizationId:
        creating && platform && !v.organizationId ? 'Choose the organization' : undefined,
      name: v.name.trim().length >= 2 ? undefined : 'Enter the facility name (2+ characters)',
      code:
        creating && !/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/.test(v.code.trim())
          ? '2–20 letters, digits, "-" or "_"'
          : undefined,
    }),
    async (v) => {
      const payload = {
        name: v.name.trim(),
        type: v.type,
        address: {
          line1: orNull(v.line1),
          city: orNull(v.city),
          state: orNull(v.state),
          postalCode: orNull(v.postalCode),
        },
        contact: { phone: orNull(v.phone), email: orNull(v.email) },
      };
      const { data } = creating
        ? await api.post('/api/v1/facilities', {
            ...payload,
            code: v.code.trim(),
            ...(platform ? { organizationId: v.organizationId } : {}),
          })
        : await api.patch(`/api/v1/facilities/${facility.id}`, payload);
      onDone(data);
    },
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      {creating && platform && (
        <SelectField
          label="Organization"
          required
          placeholder="Choose…"
          options={orgOptions(organizations)}
          {...f('organizationId')}
        />
      )}
      <div className="form-grid">
        <TextField label="Facility name" required {...f('name')} />
        {creating ? (
          <TextField
            label="Code"
            required
            hint="Permanent, unique in the organization"
            {...f('code')}
          />
        ) : (
          <TextField
            label="Code"
            value={facility.code}
            disabled
            readOnly
            hint="Cannot be changed"
          />
        )}
        <SelectField label="Type" options={FACILITY_TYPES} {...f('type')} />
      </div>
      <fieldset className="fieldset">
        <legend>Address &amp; contact</legend>
        <div className="form-grid">
          <TextField label="Address line" {...f('line1')} />
          <TextField label="City" {...f('city')} />
          <TextField label="State" {...f('state')} />
          <TextField label="Postal code" {...f('postalCode')} />
          <TextField label="Phone" {...f('phone')} />
          <TextField label="Email" type="email" {...f('email')} />
        </div>
      </fieldset>
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          {creating ? 'Create facility' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function FacilityDetails({ id, onChanged, onClose }) {
  const toast = useToast();
  const { data, loading, error, reload } = useApiGet(`/api/v1/facilities/${id}`);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState(null);

  const changeStatus = async (reason) => {
    await api.post(`/api/v1/facilities/${id}/${status}`, reason ? { reason } : {});
    toast.show({
      tone: 'success',
      title: status === 'deactivate' ? 'Facility deactivated' : 'Facility activated',
    });
    setStatus(null);
    reload();
    onChanged();
  };

  if (loading) return <Skeleton height="10rem" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const fac = data;
  const addr = [fac.address?.line1, fac.address?.city, fac.address?.state, fac.address?.postalCode]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="stack">
      <dl className="kv">
        <dt>Status</dt>
        <dd>
          <StatusBadge status={fac.status} />
          {fac.status === 'inactive' && fac.statusReason ? ` — ${fac.statusReason}` : ''}
        </dd>
        <dt>Code</dt>
        <dd className="mono">{fac.code}</dd>
        <dt>Type</dt>
        <dd>{typeLabel(fac.type)}</dd>
        <dt>Organization</dt>
        <dd>{fac.organization?.name ?? '—'}</dd>
        <dt>Address</dt>
        <dd>{addr || '—'}</dd>
        <dt>Phone</dt>
        <dd>{fac.contact?.phone ?? '—'}</dd>
        <dt>Email</dt>
        <dd>{fac.contact?.email ?? '—'}</dd>
        <dt>Departments</dt>
        <dd>
          {fac.counts.activeDepartments} active of {fac.counts.departments} ·{' '}
          <Link to={`/admin/departments?facilityId=${fac.id}`} onClick={onClose}>
            View departments
          </Link>
        </dd>
        <dt>Last updated</dt>
        <dd>{formatDateTime(fac.updatedAt)}</dd>
      </dl>
      <div className="modal__actions">
        <Can permission="facility.update">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
        </Can>
        <Can permission="facility.deactivate">
          {fac.status === 'active' ? (
            <Button variant="danger" onClick={() => setStatus('deactivate')}>
              Deactivate
            </Button>
          ) : (
            <Button onClick={() => setStatus('activate')}>Activate</Button>
          )}
        </Can>
      </div>
      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${fac.name}`}>
        <FacilityForm
          facility={fac}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast.show({ tone: 'success', title: 'Facility updated' });
            reload();
            onChanged();
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(status)}
        title={status === 'deactivate' ? 'Deactivate facility?' : 'Activate facility?'}
        message={
          status === 'deactivate'
            ? 'No new departments, staff placements or assignments can be made at an inactive facility. All of its departments must already be inactive.'
            : 'The facility becomes available again.'
        }
        confirmLabel={status === 'deactivate' ? 'Deactivate' : 'Activate'}
        tone={status === 'deactivate' ? 'danger' : 'primary'}
        askReason
        onConfirm={changeStatus}
        onClose={() => setStatus(null)}
      />
    </div>
  );
}

/** /admin/facilities */
export function FacilitiesPage() {
  const toast = useToast();
  const list = useListQuery({ filters: { status: '', type: '' } });
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/facilities',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState(null);

  const columns = [
    { key: 'name', header: 'Facility', sortable: true, render: (r) => <strong>{r.name}</strong> },
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      render: (r) => <span className="mono">{r.code}</span>,
    },
    { key: 'type', header: 'Type', sortable: true, render: (r) => typeLabel(r.type) },
    { key: 'city', header: 'City', render: (r) => r.address?.city ?? '—' },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Facilities"
        description="Branches and sites that belong to the organization."
        actions={
          <Can permission="facility.create">
            <Button onClick={() => setCreating(true)}>New facility</Button>
          </Can>
        }
      />
      <FilterBar
        list={list}
        searchLabel="Search facilities"
        searchHint="Name or code"
        filters={[
          {
            key: 'status',
            label: 'Status',
            placeholder: 'Any status',
            options: [
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ],
          },
          { key: 'type', label: 'Type', placeholder: 'Any type', options: FACILITY_TYPES },
        ]}
      />
      <DataTable
        replacing={placeholder}
        caption="Facilities"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={list.sort}
        onSortChange={list.setSort}
        pagination={meta?.pagination}
        onPageChange={list.setPage}
        onRowClick={(row) => setSelected(row)}
        emptyTitle="No facilities found"
        emptyDescription="Create the first facility, or change the filters."
      />
      <Modal open={creating} onClose={() => setCreating(false)} title="New facility">
        <FacilityForm
          onCancel={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            toast.show({ tone: 'success', title: 'Facility created' });
            reload();
          }}
        />
      </Modal>
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name ?? 'Facility'}
      >
        {selected && (
          <FacilityDetails id={selected.id} onChanged={reload} onClose={() => setSelected(null)} />
        )}
      </Modal>
    </div>
  );
}
