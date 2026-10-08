import { useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Badge,
  Button,
  DataTable,
  Modal,
  PageHeader,
  useToast,
} from '../../design-system/components/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { Can } from '../auth/guards.jsx';
import { FilterBar, StatusBadge, useListQuery } from '../admin/common.jsx';
import { RoleForm } from './RoleForm.jsx';

/** /admin/roles — system templates plus the organization's custom roles. */
export function RolesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const list = useListQuery({ filters: { isSystem: '', status: '' } });
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/roles',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const [creating, setCreating] = useState(false);

  const columns = [
    { key: 'name', header: 'Role', sortable: true, render: (r) => <strong>{r.name}</strong> },
    {
      key: 'key',
      header: 'Key',
      sortable: true,
      render: (r) => <span className="mono">{r.key}</span>,
    },
    {
      key: 'isSystem',
      header: 'Type',
      render: (r) => (
        <Badge tone={r.isSystem ? 'info' : 'neutral'}>{r.isSystem ? 'System' : 'Custom'}</Badge>
      ),
    },
    { key: 'permissions', header: 'Permissions', render: (r) => r.permissions.length },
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
        title="Roles"
        description="Roles bundle permissions. System roles are templates; hospitals build custom roles from them."
        actions={
          <Can permission="role.create">
            <Button onClick={() => setCreating(true)}>New custom role</Button>
          </Can>
        }
      />
      <FilterBar
        list={list}
        searchLabel="Search roles"
        searchHint="Name starts with…"
        filters={[
          {
            key: 'isSystem',
            label: 'Type',
            placeholder: 'All roles',
            options: [
              { value: 'true', label: 'System' },
              { value: 'false', label: 'Custom' },
            ],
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
        ]}
      />
      <DataTable
        replacing={placeholder}
        caption="Roles"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={list.sort}
        onSortChange={list.setSort}
        pagination={meta?.pagination}
        onPageChange={list.setPage}
        onRowClick={(row) => navigate(`/admin/roles/${row.id}`)}
        emptyTitle="No roles match"
        emptyDescription="Try a different search or filter."
      />
      <Modal open={creating} onClose={() => setCreating(false)} title="New custom role">
        <RoleForm
          onCancel={() => setCreating(false)}
          onDone={(role) => {
            setCreating(false);
            toast.show({ tone: 'success', title: 'Role created' });
            navigate(`/admin/roles/${role.id}`);
          }}
        />
      </Modal>
    </div>
  );
}
