import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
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
import { REFERENCE_TTL } from '../../lib/queryClient.js';
import { formatDateTime } from '../../lib/format.js';
import { useAuth } from '../auth/auth-context.js';
import { AssignmentForm } from './ScopePicker.jsx';
import {
  ActionDialog,
  StatusBadge,
  TemporaryPasswordDialog,
  describeAssignmentScope,
  orNull,
} from './common.jsx';

function EditProfileForm({ user, onDone, onCancel }) {
  const { can } = useAuth();
  const sp = user.staffProfile;
  const form = useFormState({
    firstName: user.name.first ?? '',
    lastName: user.name.last ?? '',
    phone: user.phone ?? '',
    employeeId: sp?.employeeId ?? '',
    designation: sp?.designation ?? '',
    facilityId: sp?.facilityId ?? '',
    departmentId: sp?.departmentId ?? '',
  });
  const v = form.values;
  const facilities = useApiGet(
    '/api/v1/facilities',
    { organizationId: user.organizationId, status: 'active', limit: 100, sort: 'name' },
    { enabled: user.userType === 'staff' && can('facility.read'), staleTime: REFERENCE_TTL },
  );
  const departments = useApiGet(
    '/api/v1/departments',
    { facilityId: v.facilityId, status: 'active', limit: 100, sort: 'name' },
    { enabled: Boolean(v.facilityId) && can('department.read'), staleTime: REFERENCE_TTL },
  );
  const f = form.field;

  const submit = form.handleSubmit(
    (x) => ({ firstName: x.firstName.trim() ? undefined : 'Enter the first name' }),
    async (x) => {
      const body = {
        name: { first: x.firstName.trim(), last: orNull(x.lastName) },
        phone: orNull(x.phone),
      };
      if (user.userType === 'staff') {
        body.staffProfile = {
          employeeId: orNull(x.employeeId),
          designation: orNull(x.designation),
          facilityId: x.facilityId || null,
          departmentId: x.facilityId ? x.departmentId || null : null,
        };
      }
      await api.patch(`/api/v1/users/${user.id}`, body);
      onDone();
    },
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      <div className="form-grid">
        <TextField label="First name" required {...f('firstName')} />
        <TextField label="Last name" {...f('lastName')} />
        <TextField label="Phone" {...f('phone')} />
      </div>
      {user.userType === 'staff' && (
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
                f('departmentId').onChange({ target: { value: '' } });
              }}
            />
            <SelectField
              label="Department"
              placeholder="None"
              disabled={!v.facilityId}
              options={(departments.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
              {...f('departmentId')}
            />
          </div>
        </fieldset>
      )}
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

function SessionsCard({ user, canRevoke }) {
  const toast = useToast();
  const sessions = useApiGet(`/api/v1/users/${user.id}/sessions`);
  const [revoking, setRevoking] = useState(null); // session | 'all'

  const confirm = async () => {
    if (revoking === 'all') {
      const { data } = await api.post(`/api/v1/users/${user.id}/sessions/revoke`);
      toast.show({ tone: 'success', title: `${data.revoked} session(s) ended` });
    } else {
      await api.del(`/api/v1/sessions/${revoking.id}`);
      toast.show({ tone: 'success', title: 'Session ended' });
    }
    setRevoking(null);
    sessions.reload();
  };

  const columns = [
    {
      key: 'device',
      header: 'Device',
      render: (s) => `${s.device?.name ?? s.device?.platform ?? s.device?.clientType ?? 'Unknown'}`,
    },
    { key: 'ip', header: 'IP address', render: (s) => s.ip ?? '—' },
    { key: 'lastUsedAt', header: 'Last used', render: (s) => formatDateTime(s.lastUsedAt) },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (s) =>
        canRevoke && (
          <Button size="sm" variant="secondary" onClick={() => setRevoking(s)}>
            Revoke
          </Button>
        ),
    },
  ];

  return (
    <Card title="Active sessions">
      <div className="stack">
        <DataTable
          caption="Active sessions"
          columns={columns}
          rows={sessions.data ?? []}
          loading={sessions.loading}
          error={sessions.error}
          onRetry={sessions.reload}
          emptyTitle="No active sessions"
        />
        {canRevoke && (sessions.data?.length ?? 0) > 0 && (
          <div>
            <Button variant="danger" onClick={() => setRevoking('all')}>
              Sign out everywhere
            </Button>
          </div>
        )}
      </div>
      <ActionDialog
        open={Boolean(revoking)}
        title={revoking === 'all' ? 'Sign this user out everywhere?' : 'End this session?'}
        message="The device is signed out immediately."
        confirmLabel={revoking === 'all' ? 'Sign out everywhere' : 'Revoke session'}
        onConfirm={confirm}
        onClose={() => setRevoking(null)}
      />
    </Card>
  );
}

/** /admin/users/:id */
export function UserDetailPage() {
  const { id } = useParams();
  const toast = useToast();
  const { can } = useAuth();
  const { data: u, loading, error, reload } = useApiGet(`/api/v1/users/${id}`);
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [changing, setChanging] = useState(null); // assignment
  const [removing, setRemoving] = useState(null); // assignment
  const [action, setAction] = useState(null); // 'deactivate' | 'activate' | 'lock' | 'unlock' | 'reset'
  const [issued, setIssued] = useState(null);

  if (loading) return <Skeleton height="16rem" />;
  if (error)
    return (
      <div className="stack">
        <PageHeader title="User" />
        <ErrorState
          title={error.status === 404 ? 'User not found' : 'Could not load the user'}
          error={error}
          onRetry={reload}
        />
        <Link to="/admin/users">Back to users</Link>
      </div>
    );

  const cap = u.capabilities;
  const done = (title) => {
    toast.show({ tone: 'success', title });
    reload();
  };

  const run = async (reason) => {
    if (action === 'reset') {
      const { data } = await api.post(`/api/v1/users/${u.id}/reset-password`);
      setIssued(data.temporaryPassword);
      setAction(null);
      reload();
      return;
    }
    await api.post(`/api/v1/users/${u.id}/${action}`, reason ? { reason } : {});
    const titles = {
      deactivate: 'User deactivated',
      activate: 'User activated',
      lock: 'Account locked',
      unlock: 'Account unlocked',
    };
    setAction(null);
    done(titles[action]);
  };

  const ACTIONS = {
    deactivate: {
      title: 'Deactivate this user?',
      message: 'They are signed out everywhere immediately and cannot sign in until reactivated.',
      confirmLabel: 'Deactivate',
      tone: 'danger',
      askReason: true,
    },
    activate: {
      title: 'Activate this user?',
      message: 'They will be able to sign in again.',
      confirmLabel: 'Activate',
      tone: 'primary',
      askReason: true,
    },
    lock: {
      title: 'Lock this account?',
      message:
        'Signs them out and blocks sign-in until an administrator unlocks it. The automatic lockout timer does not release this lock.',
      confirmLabel: 'Lock account',
      tone: 'danger',
      askReason: true,
    },
    unlock: {
      title: 'Unlock this account?',
      message: 'They will be able to sign in again.',
      confirmLabel: 'Unlock',
      tone: 'primary',
      askReason: true,
    },
    reset: {
      title: 'Reset password?',
      message:
        'A new one-time password is generated and every session of this user is ended. The old password stops working immediately.',
      confirmLabel: 'Reset password',
      tone: 'danger',
      askReason: false,
    },
  };
  const spec = ACTIONS[action] ?? ACTIONS.deactivate;
  const sp = u.staffProfile;

  const assignmentColumns = [
    {
      key: 'role',
      header: 'Role',
      render: (a) => (
        <span>
          <strong>{a.role.name}</strong> {a.role.isSystem && <Badge tone="info">System</Badge>}
          {a.role.status === 'inactive' && <Badge tone="warning">Inactive role</Badge>}
        </span>
      ),
    },
    { key: 'scope', header: 'Applies to', render: (a) => describeAssignmentScope(a.scope) },
    { key: 'assignedAt', header: 'Assigned', render: (a) => formatDateTime(a.assignedAt) },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (a) =>
        cap.canAssignRoles && can('role.assign') ? (
          <span style={{ display: 'inline-flex', gap: 'var(--space-2)' }}>
            <Button size="sm" variant="secondary" onClick={() => setChanging(a)}>
              Change scope
            </Button>
            <Button size="sm" variant="danger" onClick={() => setRemoving(a)}>
              Remove
            </Button>
          </span>
        ) : null,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title={`${u.name.first} ${u.name.last ?? ''}`.trim()}
        description={u.email}
        actions={
          <>
            {cap.canUpdate && can('user.update') && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit profile
              </Button>
            )}
            {cap.canResetPassword && can('user.reset_password') && (
              <Button variant="secondary" onClick={() => setAction('reset')}>
                Reset password
              </Button>
            )}
            {cap.canDeactivate && can('user.deactivate') && (
              <>
                {u.lockedByAdministrator ? (
                  <Button variant="secondary" onClick={() => setAction('unlock')}>
                    Unlock
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => setAction('lock')}>
                    Lock
                  </Button>
                )}
                {u.status === 'active' ? (
                  <Button variant="danger" onClick={() => setAction('deactivate')}>
                    Deactivate
                  </Button>
                ) : (
                  <Button onClick={() => setAction('activate')}>Activate</Button>
                )}
              </>
            )}
          </>
        }
      />
      <p>
        <Link to="/admin/users">← All users</Link>
      </p>

      {cap.isSelf && (
        <p className="banner" role="note">
          This is your own account. Changes to your status, lock, roles and scope must be made by
          another administrator.
        </p>
      )}
      {!cap.isSelf && !cap.canUpdate && !cap.canAssignRoles && (
        <p className="banner" role="note">
          This person also works outside the area you administer, so you can view but not change
          them.
        </p>
      )}

      <div className="grid-cards">
        <Card title="Profile">
          <dl className="kv">
            <dt>Status</dt>
            <dd>
              <StatusBadge status={u.status} />{' '}
              {u.locked && (
                <Badge tone="danger">
                  {u.lockedByAdministrator ? 'Locked by administrator' : 'Temporarily locked'}
                </Badge>
              )}
              {u.mustChangePassword && <Badge tone="warning">Password change pending</Badge>}
            </dd>
            <dt>Account type</dt>
            <dd>{u.userType}</dd>
            <dt>Phone</dt>
            <dd>{u.phone ?? '—'}</dd>
            <dt>Last sign-in</dt>
            <dd>{formatDateTime(u.lastLoginAt)}</dd>
            <dt>Created</dt>
            <dd>{formatDateTime(u.createdAt)}</dd>
          </dl>
        </Card>
        <Card title="Staff profile">
          {sp ? (
            <dl className="kv">
              <dt>Employee ID</dt>
              <dd>{sp.employeeId ?? '—'}</dd>
              <dt>Designation</dt>
              <dd>{sp.designation ?? '—'}</dd>
              <dt>Facility</dt>
              <dd>{sp.facility?.name ?? '—'}</dd>
              <dt>Department</dt>
              <dd>{sp.department?.name ?? '—'}</dd>
              <dt>Joined</dt>
              <dd>{sp.joinedOn ?? '—'}</dd>
            </dl>
          ) : (
            <p className="field__hint">
              {u.userType === 'staff'
                ? 'No staff profile recorded.'
                : 'Not hospital staff — no staff profile.'}
            </p>
          )}
        </Card>
      </div>

      <Card title="Roles & scope">
        <div className="stack">
          <DataTable
            caption="Role assignments"
            columns={assignmentColumns}
            rows={u.roleAssignments}
            emptyTitle="No roles assigned"
            emptyDescription="Without a role this person can sign in but cannot do anything."
          />
          {cap.canAssignRoles && can('role.assign') && (
            <div>
              <Button onClick={() => setAssigning(true)}>Assign role</Button>
            </div>
          )}
        </div>
      </Card>

      {can('session.read') && (
        <SessionsCard user={u} canRevoke={cap.canRevokeSessions && can('session.revoke')} />
      )}
      {!can('session.read') && (
        <EmptyState
          title="Sessions are not visible to your role"
          description="Ask an administrator with session access."
        />
      )}

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit profile">
        <EditProfileForm
          user={u}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            done('Profile updated');
          }}
        />
      </Modal>
      <Modal open={assigning} onClose={() => setAssigning(false)} title="Assign role">
        <AssignmentForm
          user={u}
          onCancel={() => setAssigning(false)}
          onDone={() => {
            setAssigning(false);
            done('Role assigned');
          }}
        />
      </Modal>
      <Modal open={Boolean(changing)} onClose={() => setChanging(null)} title="Change scope">
        {changing && (
          <AssignmentForm
            user={u}
            assignment={changing}
            onCancel={() => setChanging(null)}
            onDone={() => {
              setChanging(null);
              done('Scope updated');
            }}
          />
        )}
      </Modal>
      <ActionDialog
        open={Boolean(removing)}
        title="Remove this role?"
        message={`Remove “${removing?.role.name}” (${removing ? describeAssignmentScope(removing.scope) : ''}). Access ends immediately.`}
        confirmLabel="Remove role"
        onConfirm={async () => {
          await api.del(`/api/v1/users/${u.id}/role-assignments/${removing.id}`);
          setRemoving(null);
          done('Role removed');
        }}
        onClose={() => setRemoving(null)}
      />
      <ActionDialog
        open={Boolean(action)}
        title={spec.title}
        message={spec.message}
        confirmLabel={spec.confirmLabel}
        tone={spec.tone}
        askReason={spec.askReason}
        onConfirm={run}
        onClose={() => setAction(null)}
      />
      <TemporaryPasswordDialog
        open={Boolean(issued)}
        title="Password reset"
        subject={`${u.name.first} ${u.name.last ?? ''}`.trim()}
        password={issued ?? ''}
        onClose={() => setIssued(null)}
      />
    </div>
  );
}
