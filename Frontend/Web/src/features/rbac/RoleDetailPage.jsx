import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Badge,
  Button,
  Card,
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
import { ActionDialog, StatusBadge, orgOptions, useOrganizations } from '../admin/common.jsx';
import { PermissionSummary } from './PermissionPicker.jsx';
import { RoleForm } from './RoleForm.jsx';

function CloneForm({ role, onDone, onCancel }) {
  const { platform, organizations } = useOrganizations();
  const form = useFormState({
    name: `${role.name} (copy)`,
    organizationId: role.organizationId ?? '',
  });
  const f = form.field;
  const submit = form.handleSubmit(
    (v) => ({
      name: v.name.trim().length >= 2 ? undefined : 'Enter a role name (2+ characters)',
      organizationId: platform && !v.organizationId ? 'Choose the organization' : undefined,
    }),
    async (v) => {
      const { data } = await api.post(`/api/v1/roles/${role.id}/clone`, {
        name: v.name.trim(),
        ...(platform ? { organizationId: v.organizationId } : {}),
      });
      onDone(data);
    },
  );
  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{form.formError}</FormError>
      <p>
        Creates an editable custom role with the same {role.permissions.length} permissions as{' '}
        <strong>{role.name}</strong>.
      </p>
      {platform && (
        <SelectField
          label="Organization"
          required
          placeholder="Choose…"
          options={orgOptions(organizations)}
          {...f('organizationId')}
        />
      )}
      <TextField label="New role name" required {...f('name')} />
      <div className="modal__actions">
        <Button variant="secondary" onClick={onCancel} disabled={form.submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={form.submitting}>
          Clone role
        </Button>
      </div>
    </form>
  );
}

/** /admin/roles/:id */
export function RoleDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: role, loading, error, reload } = useApiGet(`/api/v1/roles/${id}`);
  const [editing, setEditing] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [status, setStatus] = useState(null);
  const [deleting, setDeleting] = useState(false);

  if (loading) return <Skeleton height="14rem" />;
  if (error)
    return (
      <div className="stack">
        <PageHeader title="Role" />
        <ErrorState
          title={error.status === 404 ? 'Role not found' : 'Could not load the role'}
          error={error}
          onRetry={reload}
        />
        <Link to="/admin/roles">Back to roles</Link>
      </div>
    );

  const custom = !role.isSystem;
  return (
    <div className="stack">
      <PageHeader
        title={role.name}
        description={role.description ?? undefined}
        actions={
          <>
            <Can permission="role.create">
              <Button variant="secondary" onClick={() => setCloning(true)}>
                Clone
              </Button>
            </Can>
            {custom && (
              <>
                <Can permission="role.update">
                  <Button variant="secondary" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                  {role.status === 'active' ? (
                    <Button variant="secondary" onClick={() => setStatus('deactivate')}>
                      Deactivate
                    </Button>
                  ) : (
                    <Button onClick={() => setStatus('activate')}>Activate</Button>
                  )}
                </Can>
                <Can permission="role.delete">
                  <Button variant="danger" onClick={() => setDeleting(true)}>
                    Delete
                  </Button>
                </Can>
              </>
            )}
          </>
        }
      />
      <p>
        <Link to="/admin/roles">← All roles</Link>
      </p>
      {role.isSystem && (
        <p className="banner" role="note">
          <strong>Reserved system role.</strong> It is defined by the platform and cannot be edited,
          deactivated or deleted. Clone it to create a custom role you can adjust.
        </p>
      )}
      <div className="grid-cards">
        <Card title="Details">
          <dl className="kv">
            <dt>Type</dt>
            <dd>
              <Badge tone={role.isSystem ? 'info' : 'neutral'}>
                {role.isSystem ? 'System' : 'Custom'}
              </Badge>{' '}
              <StatusBadge status={role.status} />
            </dd>
            <dt>Key</dt>
            <dd className="mono">{role.key}</dd>
            <dt>Organization</dt>
            <dd>{role.organization?.name ?? 'Platform-wide template'}</dd>
            <dt>Usually assigned at</dt>
            <dd>{role.defaultScope ?? '—'}</dd>
            <dt>Assigned to</dt>
            <dd>
              {role.assignmentCount} assignment{role.assignmentCount === 1 ? '' : 's'}
            </dd>
            <dt>Last updated</dt>
            <dd>{formatDateTime(role.updatedAt)}</dd>
          </dl>
        </Card>
      </div>
      <Card title={`Permissions (${role.permissions.length})`}>
        <PermissionSummary permissions={role.permissions} />
      </Card>

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit role">
        <RoleForm
          role={role}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast.show({ tone: 'success', title: 'Role updated' });
            reload();
          }}
        />
      </Modal>
      <Modal open={cloning} onClose={() => setCloning(false)} title="Clone role">
        <CloneForm
          role={role}
          onCancel={() => setCloning(false)}
          onDone={(created) => {
            setCloning(false);
            toast.show({ tone: 'success', title: 'Role cloned' });
            navigate(`/admin/roles/${created.id}`);
          }}
        />
      </Modal>
      <ActionDialog
        open={Boolean(status)}
        title={status === 'deactivate' ? 'Deactivate this role?' : 'Activate this role?'}
        message={
          status === 'deactivate'
            ? 'Everyone assigned this role loses its permissions immediately. Assignments are kept and apply again if the role is reactivated.'
            : 'The role’s permissions apply to its assignees again.'
        }
        confirmLabel={status === 'deactivate' ? 'Deactivate' : 'Activate'}
        tone={status === 'deactivate' ? 'danger' : 'primary'}
        askReason
        onConfirm={async (reason) => {
          await api.post(`/api/v1/roles/${role.id}/${status}`, reason ? { reason } : {});
          setStatus(null);
          toast.show({
            tone: 'success',
            title: status === 'deactivate' ? 'Role deactivated' : 'Role activated',
          });
          reload();
        }}
        onClose={() => setStatus(null)}
      />
      <ActionDialog
        open={deleting}
        title="Delete this role?"
        message={
          role.assignmentCount > 0
            ? `This role is assigned ${role.assignmentCount} time(s); remove those assignments (or deactivate the role) first. The server will refuse to delete it while it is in use.`
            : 'The role is permanently deleted. This cannot be undone.'
        }
        confirmLabel="Delete role"
        onConfirm={async () => {
          await api.del(`/api/v1/roles/${role.id}`);
          toast.show({ tone: 'success', title: 'Role deleted' });
          navigate('/admin/roles');
        }}
        onClose={() => setDeleting(false)}
      />
    </div>
  );
}
