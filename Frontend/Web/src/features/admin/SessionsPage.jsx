import { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  DataTable,
  PageHeader,
  SelectField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { Can } from '../auth/guards.jsx';
import { ActionDialog, StatusBadge, useListQuery } from './common.jsx';

/** /admin/sessions — sessions of the users the administrator may see. Secrets never reach the browser. */
export function SessionsPage() {
  const toast = useToast();
  const list = useListQuery({
    sort: { field: 'lastUsedAt', direction: 'desc' },
    filters: { status: 'active' },
  });
  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/sessions',
    list.params,
    {
      keepPrevious: true,
    },
  );
  const [revoking, setRevoking] = useState(null);

  const columns = [
    {
      key: 'user',
      header: 'User',
      render: (s) =>
        s.user ? (
          <div>
            <Link to={`/admin/users/${s.user.id}`}>
              {s.user.name.first} {s.user.name.last ?? ''}
            </Link>
            <div className="field__hint">{s.user.email}</div>
          </div>
        ) : (
          '—'
        ),
    },
    {
      key: 'device',
      header: 'Device',
      render: (s) => s.device?.name ?? s.device?.platform ?? s.device?.clientType ?? 'Unknown',
    },
    { key: 'ip', header: 'IP address', render: (s) => s.ip ?? '—' },
    {
      key: 'lastUsedAt',
      header: 'Last used',
      sortable: true,
      render: (s) => formatDateTime(s.lastUsedAt),
    },
    {
      key: 'createdAt',
      header: 'Signed in',
      sortable: true,
      render: (s) => formatDateTime(s.createdAt),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => <StatusBadge status={s.status === 'active' ? 'active' : s.status} />,
    },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (s) =>
        s.status === 'active' && (
          <Can permission="session.revoke">
            <Button size="sm" variant="danger" onClick={() => setRevoking(s)}>
              Revoke
            </Button>
          </Can>
        ),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Sessions"
        description="Where people are signed in right now. Revoking a session signs that device out immediately."
      />
      <div className="toolbar">
        <SelectField
          label="Show"
          value={list.filters.status}
          onChange={(e) => list.setFilter('status', e.target.value)}
          options={[
            { value: 'active', label: 'Active sessions' },
            { value: 'revoked', label: 'Revoked sessions' },
          ]}
        />
      </div>
      <DataTable
        replacing={placeholder}
        caption="Sessions"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={list.sort}
        onSortChange={list.setSort}
        pagination={meta?.pagination}
        onPageChange={list.setPage}
        emptyTitle={list.filters.status === 'active' ? 'No active sessions' : 'No revoked sessions'}
      />
      <ActionDialog
        open={Boolean(revoking)}
        title="Revoke this session?"
        message={
          revoking
            ? `${revoking.user?.email ?? 'The user'} is signed out of this device immediately.`
            : ''
        }
        confirmLabel="Revoke session"
        onConfirm={async () => {
          await api.del(`/api/v1/sessions/${revoking.id}`);
          toast.show({ tone: 'success', title: 'Session revoked' });
          setRevoking(null);
          reload();
        }}
        onClose={() => setRevoking(null)}
      />
    </div>
  );
}
