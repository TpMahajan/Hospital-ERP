import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Button,
  DataTable,
  ErrorState,
  FormError,
  Modal,
  PageHeader,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useFormState,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { formatDateTime } from '../../lib/format.js';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog, FilterBar, StatusBadge, orNull, useListQuery } from './common.jsx';

const DEPARTMENT_TYPES = [
  { value: 'clinical', label: 'Clinical' },
  { value: 'support', label: 'Support' },
  { value: 'administrative', label: 'Administrative' },
];
const typeLabel = (t) => DEPARTMENT_TYPES.find((x) => x.value === t)?.label ?? t;

/** Facilities the caller can see — small bounded list used for pickers and filters. */
function useFacilityOptions(status) {
  const { can } = useAuth();
  const { data, loading } = useApiGet(
    '/api/v1/facilities',
    { limit: 100, sort: 'name', status },
    { enabled: can('facility.read'), staleTime: REFERENCE_TTL },
  );
  return { facilities: data ?? [], loading };
}

function DepartmentForm({ department, defaultFacilityId, onDone, onCancel }) {
  const creating = !department;
  const { facilities } = useFacilityOptions('active');
  const form = useFormState({
    facilityId: defaultFacilityId ?? '',
    name: department?.name ?? '',
    code: department?.code ?? '',
    type: department?.type ?? 'clinical',
    description: department?.description ?? '',
  });
  const f = form.field;

  const submit = form.handleSubmit(
    (v) => ({
      facilityId: creating && !v.facilityId ? 'Choose the facility' : undefined,
      name: v.name.trim().length >= 2 ? undefined : 'Enter the department name (2+ characters)',
      code:
        creating && !/^[A-Za-z0-9][A-Za-z0-9_-]{1,19}$/.test(v.code.trim())
          ? '2–20 letters, digits, "-" or "_"'
          : undefined,
    }),
    async (v) => {
      const payload = { name: v.name.trim(), type: v.type, description: orNull(v.description) };
      const { data } = creating
        ? await api.post('/api/v1/departments', {
            ...payload,
            facilityId: v.facilityId,
            code: v.code.trim(),
          })
        : await api.patch(`/api/v1/departments/${department.id}`, payload);
      onDone(data);
    },
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      {creating ? (
        <SelectField
          label="Facility"
          required
          placeholder="Choose…"
          options={facilities.map((x) => ({ value: x.id, label: `${x.name} (${x.code})` }))}
          {...f('facilityId')}
        />
      ) : (
        <TextField label="Facility" value={department.facility?.name ?? ''} disabled readOnly />
      )}
      <div className="form-grid">
        <TextField label="Department name" required {...f('name')} />
        {creating ? (
          <TextField
            label="Code"
            required
            hint="Permanent, unique in the facility"
            {...f('code')}
          />
        ) : (
          <TextField
            label="Code"
            value={department.code}
            disabled
            readOnly
            hint="Cannot be changed"
          />
        )}
        <SelectField label="Type" options={DEPARTMENT_TYPES} {...f('type')} />
      </div>
      <TextAreaField label="Description" maxLength={500} {...f('description')} />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          {creating ? 'Create department' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function DepartmentDetails({ id, onChanged }) {
  const toast = useToast();
  const { data, loading, error, reload } = useApiGet(`/api/v1/departments/${id}`);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState(null);

  const changeStatus = async (reason) => {
    await api.post(`/api/v1/departments/${id}/${status}`, reason ? { reason } : {});
    toast.show({
      tone: 'success',
      title: status === 'deactivate' ? 'Department deactivated' : 'Department activated',
    });
    setStatus(null);
    reload();
    onChanged();
  };

  if (loading) return <Skeleton height="8rem" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const d = data;

  return (
    <div className="stack">
      <dl className="kv">
        <dt>Status</dt>
        <dd>
          <StatusBadge status={d.status} />
          {d.status === 'inactive' && d.statusReason ? ` — ${d.statusReason}` : ''}
        </dd>
        <dt>Code</dt>
        <dd className="mono">{d.code}</dd>
        <dt>Facility</dt>
        <dd>{d.facility?.name ?? '—'}</dd>
        <dt>Type</dt>
        <dd>{typeLabel(d.type)}</dd>
        <dt>Description</dt>
        <dd>{d.description ?? '—'}</dd>
        <dt>Last updated</dt>
        <dd>{formatDateTime(d.updatedAt)}</dd>
      </dl>
      <div className="modal__actions">
        <Can permission="department.update">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
        </Can>
        <Can permission="department.deactivate">
          {d.status === 'active' ? (
            <Button variant="danger" onClick={() => setStatus('deactivate')}>
              Deactivate
            </Button>
          ) : (
            <Button onClick={() => setStatus('activate')}>Activate</Button>
          )}
        </Can>
      </div>
      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${d.name}`}>
        <DepartmentForm
          department={d}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast.show({ tone: 'success', title: 'Department updated' });
            reload();
            onChanged();
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(status)}
        title={status === 'deactivate' ? 'Deactivate department?' : 'Activate department?'}
        message={
          status === 'deactivate'
            ? 'No new staff placements or assignments can be made to an inactive department.'
            : 'The department becomes available again.'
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

/** /admin/departments  (optionally `?facilityId=` to open pre-filtered) */
export function DepartmentsPage() {
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const list = useListQuery({
    filters: { status: '', type: '', facilityId: searchParams.get('facilityId') ?? '' },
  });
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/departments',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const { facilities } = useFacilityOptions(undefined);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState(null);

  const columns = [
    { key: 'name', header: 'Department', sortable: true, render: (r) => <strong>{r.name}</strong> },
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      render: (r) => <span className="mono">{r.code}</span>,
    },
    { key: 'facility', header: 'Facility', render: (r) => r.facility?.name ?? '—' },
    { key: 'type', header: 'Type', sortable: true, render: (r) => typeLabel(r.type) },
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
        title="Departments"
        description="Clinical, support and administrative departments within each facility."
        actions={
          <Can permission="department.create">
            <Button onClick={() => setCreating(true)}>New department</Button>
          </Can>
        }
      />
      <FilterBar
        list={list}
        searchLabel="Search departments"
        searchHint="Name or code"
        filters={[
          {
            key: 'facilityId',
            label: 'Facility',
            placeholder: 'All facilities',
            options: facilities.map((x) => ({ value: x.id, label: x.name })),
          },
          {
            key: 'status',
            label: 'Status',
            placeholder: 'Any status',
            options: [
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ],
          },
          { key: 'type', label: 'Type', placeholder: 'Any type', options: DEPARTMENT_TYPES },
        ]}
      />
      <DataTable
        replacing={placeholder}
        caption="Departments"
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
        emptyTitle="No departments found"
        emptyDescription="Create a department, or change the filters."
      />
      <Modal open={creating} onClose={() => setCreating(false)} title="New department">
        <DepartmentForm
          defaultFacilityId={list.filters.facilityId || undefined}
          onCancel={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            toast.show({ tone: 'success', title: 'Department created' });
            reload();
          }}
        />
      </Modal>
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name ?? 'Department'}
      >
        {selected && <DepartmentDetails id={selected.id} onChanged={reload} />}
      </Modal>
    </div>
  );
}
