import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  DataTable,
  FormError,
  Modal,
  PageHeader,
  SelectField,
  TextField,
  useFormState,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { formatDateTime } from '../../lib/format.js';
import { useAuth } from '../auth/auth-context.js';
import { Can } from '../auth/guards.jsx';
import { ScopePicker, buildScope, emptyScope } from './ScopePicker.jsx';
import {
  FilterBar,
  StatusBadge,
  TemporaryPasswordDialog,
  orNull,
  orgOptions,
  useListQuery,
  useOrganizations,
} from './common.jsx';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function CreateUserForm({ onCreated, onCancel }) {
  const { user: me, can } = useAuth();
  const { platform, organizations } = useOrganizations();
  const form = useFormState({
    organizationId: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    userType: 'staff',
    employeeId: '',
    designation: '',
    facilityId: '',
    departmentId: '',
    roleId: '',
  });
  const [scope, setScope] = useState(emptyScope('facility'));
  const [scopeError, setScopeError] = useState(null);
  const v = form.values;
  const organizationId = platform ? v.organizationId : me.organizationId;

  const facilities = useApiGet(
    '/api/v1/facilities',
    { organizationId, status: 'active', limit: 100, sort: 'name' },
    { enabled: Boolean(organizationId) && can('facility.read'), staleTime: REFERENCE_TTL },
  );
  const departments = useApiGet(
    '/api/v1/departments',
    { facilityId: v.facilityId, status: 'active', limit: 100, sort: 'name' },
    { enabled: Boolean(v.facilityId) && can('department.read'), staleTime: REFERENCE_TTL },
  );
  const roles = useApiGet(
    '/api/v1/roles',
    { status: 'active', limit: 100, sort: 'name' },
    { enabled: can('role.assign') && can('role.read'), staleTime: REFERENCE_TTL },
  );
  const assignable = (roles.data ?? []).filter(
    (r) =>
      r.defaultScope !== 'platform' && (!r.organizationId || r.organizationId === organizationId),
  );

  const f = form.field;
  const submit = form.handleSubmit(
    (x) => ({
      organizationId: platform && !x.organizationId ? 'Choose the organization' : undefined,
      firstName: x.firstName.trim() ? undefined : 'Enter the first name',
      email: EMAIL.test(x.email.trim()) ? undefined : 'Enter a valid email address',
    }),
    async (x) => {
      setScopeError(null);
      const body = {
        email: x.email.trim(),
        name: { first: x.firstName.trim(), last: orNull(x.lastName) },
        userType: x.userType,
        roleAssignments: [],
      };
      if (orNull(x.phone)) body.phone = x.phone.trim();
      if (platform) body.organizationId = x.organizationId;
      if (x.userType === 'staff' && (x.employeeId || x.designation || x.facilityId)) {
        body.staffProfile = {};
        if (orNull(x.employeeId)) body.staffProfile.employeeId = x.employeeId.trim();
        if (orNull(x.designation)) body.staffProfile.designation = x.designation.trim();
        if (x.facilityId) body.staffProfile.facilityId = x.facilityId;
        if (x.departmentId) body.staffProfile.departmentId = x.departmentId;
      }
      if (x.roleId) {
        const { scope: s, error } = buildScope(scope, organizationId);
        if (error) {
          setScopeError(error);
          return;
        }
        body.roleAssignments = [{ roleId: x.roleId, scope: s }];
      }
      const { data } = await api.post('/api/v1/users', body);
      onCreated(data);
    },
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      {platform && (
        <SelectField
          label="Organization"
          required
          placeholder="Choose…"
          options={orgOptions(organizations)}
          {...f('organizationId')}
        />
      )}
      <div className="form-grid">
        <TextField label="First name" required {...f('firstName')} />
        <TextField label="Last name" {...f('lastName')} />
        <TextField label="Email" type="email" required autoComplete="off" {...f('email')} />
        <TextField label="Phone" {...f('phone')} />
        <SelectField
          label="Account type"
          options={[
            { value: 'staff', label: 'Hospital staff' },
            { value: 'external', label: 'External user' },
          ]}
          {...f('userType')}
        />
      </div>
      {v.userType === 'staff' && (
        <fieldset className="fieldset">
          <legend>Staff profile</legend>
          <div className="form-grid">
            <TextField label="Employee ID" {...f('employeeId')} />
            <TextField label="Designation" {...f('designation')} />
            <SelectField
              label="Facility"
              placeholder="None"
              options={(facilities.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
              {...f('facilityId')}
              onChange={(e) => {
                f('facilityId').onChange(e);
                form.field('departmentId').onChange({ target: { value: '' } });
              }}
            />
            <SelectField
              label="Department"
              placeholder="None"
              options={(departments.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
              disabled={!v.facilityId}
              {...f('departmentId')}
            />
          </div>
        </fieldset>
      )}
      {can('role.assign') && (
        <fieldset className="fieldset">
          <legend>Initial role (optional)</legend>
          <div className="stack">
            <SelectField
              label="Role"
              placeholder="No role yet"
              options={assignable.map((r) => ({
                value: r.id,
                label: `${r.name}${r.isSystem ? '' : ' (custom)'}`,
              }))}
              {...f('roleId')}
              onChange={(e) => {
                f('roleId').onChange(e);
                const role = assignable.find((r) => r.id === e.target.value);
                if (role?.defaultScope) setScope(emptyScope(role.defaultScope));
              }}
            />
            {v.roleId && (
              <ScopePicker
                organizationId={organizationId || undefined}
                value={scope}
                onChange={setScope}
                error={scopeError}
              />
            )}
          </div>
        </fieldset>
      )}
      <p className="field__hint">
        A one-time temporary password is generated. The person must change it at first sign-in.
      </p>
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          Create user
        </Button>
      </div>
    </form>
  );
}

/** /admin/users */
export function UsersPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const list = useListQuery({ filters: { status: '', roleId: '', facilityId: '' } });
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/users',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const roles = useApiGet(
    '/api/v1/roles',
    { limit: 100, sort: 'name' },
    { enabled: can('role.read'), staleTime: REFERENCE_TTL },
  );
  const facilities = useApiGet(
    '/api/v1/facilities',
    { limit: 100, sort: 'name' },
    { enabled: can('facility.read'), staleTime: REFERENCE_TTL },
  );
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState(null); // { user, temporaryPassword }

  const columns = [
    {
      key: 'name',
      header: 'Name',
      sortable: true,
      render: (u) => (
        <div>
          <Link to={`/admin/users/${u.id}`} onClick={(e) => e.stopPropagation()}>
            <strong>
              {u.name.first} {u.name.last ?? ''}
            </strong>
          </Link>
          <div className="field__hint">{u.email}</div>
        </div>
      ),
    },
    { key: 'userType', header: 'Type', sortable: true, render: (u) => u.userType },
    {
      key: 'roles',
      header: 'Roles',
      render: (u) =>
        u.roles.length ? (
          <span className="chips">
            {u.roles.map((r) => (
              <span key={r.id} className="chip">
                {r.name}
              </span>
            ))}
          </span>
        ) : (
          <span className="field__hint">None</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (u) => <StatusBadge status={u.status} />,
    },
    {
      key: 'lastLoginAt',
      header: 'Last sign-in',
      sortable: true,
      render: (u) => formatDateTime(u.lastLoginAt),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Users"
        description="People who can sign in, the roles they hold and where those roles apply."
        actions={
          <Can permission="user.create">
            <Button onClick={() => setCreating(true)}>New user</Button>
          </Can>
        }
      />
      <FilterBar
        list={list}
        searchLabel="Search users"
        searchHint="Name, email or employee ID"
        filters={[
          {
            key: 'status',
            label: 'Status',
            placeholder: 'Any status',
            options: [
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
              { value: 'pending', label: 'Pending' },
            ],
          },
          {
            key: 'roleId',
            label: 'Role',
            placeholder: 'Any role',
            options: (roles.data ?? []).map((r) => ({ value: r.id, label: r.name })),
          },
          {
            key: 'facilityId',
            label: 'Facility',
            placeholder: 'Any facility',
            options: (facilities.data ?? []).map((x) => ({ value: x.id, label: x.name })),
          },
        ]}
      />
      <DataTable
        replacing={placeholder}
        caption="Users"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={list.sort}
        onSortChange={list.setSort}
        pagination={meta?.pagination}
        onPageChange={list.setPage}
        onRowClick={(u) => navigate(`/admin/users/${u.id}`)}
        emptyTitle="No users found"
        emptyDescription="Create a user, or change the filters."
      />
      <Modal open={creating} onClose={() => setCreating(false)} title="New user">
        <CreateUserForm
          onCancel={() => setCreating(false)}
          onCreated={(result) => {
            setCreating(false);
            setIssued(result);
            reload();
          }}
        />
      </Modal>
      <TemporaryPasswordDialog
        open={Boolean(issued)}
        title="User created"
        subject={issued ? `${issued.user.name.first} ${issued.user.name.last ?? ''}`.trim() : ''}
        password={issued?.temporaryPassword ?? ''}
        onClose={() => {
          const id = issued?.user.id;
          setIssued(null);
          if (id) navigate(`/admin/users/${id}`);
        }}
      />
    </div>
  );
}
