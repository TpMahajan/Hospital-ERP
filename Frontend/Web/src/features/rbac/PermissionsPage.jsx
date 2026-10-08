import { useMemo, useState } from 'react';
import { PERMISSIONS } from '@hospital-erp/shared';
import { Link } from 'react-router';
import {
  Badge,
  DataTable,
  ErrorState,
  Modal,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
} from '../../design-system/components/index.js';
import { useApiGet, toSortParam } from '../../lib/useApiGet.js';
import { useDebounced } from '../../lib/useDebounced.js';

/** "Who holds this permission?" — only roles visible to the caller are listed. */
function PermissionHolders({ code, onClose }) {
  const { data, loading, error, reload } = useApiGet(`/api/v1/permissions/${code}`, undefined, {
    enabled: Boolean(code),
  });
  return (
    <Modal open={Boolean(code)} onClose={onClose} title={code ?? 'Permission'}>
      {loading && <Skeleton height="5rem" />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && (
        <div className="stack">
          <p>{data.description}</p>
          <h3>Roles holding this permission ({data.roles.length})</h3>
          {data.roles.length === 0 ? (
            <p className="field__hint">No visible role holds this permission.</p>
          ) : (
            <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {data.roles.map((r) => (
                <li key={r.id}>
                  <Link to={`/admin/roles/${r.id}`} onClick={onClose}>
                    {r.name}
                  </Link>{' '}
                  <Badge tone={r.isSystem ? 'info' : 'neutral'}>
                    {r.isSystem ? 'System' : 'Custom'}
                  </Badge>
                  {r.status === 'inactive' && <Badge tone="warning">inactive</Badge>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

export function PermissionsPage() {
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState({ field: 'code', direction: 'asc' });
  const [q, setQ] = useState('');
  const [domain, setDomain] = useState('');
  const [status, setStatus] = useState('');
  const search = useDebounced(q, 300);
  const domains = useMemo(() => [...new Set(PERMISSIONS.map((p) => p.domain))].sort(), []);

  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/permissions',
    {
      page,
      limit: 15,
      sort: toSortParam(sort),
      q: search || undefined,
      domain: domain || undefined,
      status: status || undefined,
    },
    { keepPrevious: true },
  );

  const columns = [
    {
      key: 'code',
      header: 'Permission',
      sortable: true,
      render: (p) => <span className="mono">{p.code}</span>,
    },
    { key: 'domain', header: 'Domain', sortable: true },
    { key: 'description', header: 'Description' },
    { key: 'phase', header: 'Phase', sortable: true },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <Badge
          tone={
            p.status === 'active' ? 'success' : p.status === 'deprecated' ? 'danger' : 'neutral'
          }
        >
          {p.status === 'planned' ? 'Reserved' : p.status}
        </Badge>
      ),
    },
  ];

  const reset = (setter) => (e) => {
    setter(e.target.value);
    setPage(1);
  };

  return (
    <div className="stack">
      <PageHeader
        title="Permissions"
        description="The permission catalog. Reserved permissions are defined for roles now and enforced when their module ships."
      />
      <div className="toolbar">
        <TextField label="Code starts with" type="search" value={q} onChange={reset(setQ)} />
        <SelectField
          label="Domain"
          value={domain}
          onChange={reset(setDomain)}
          placeholder="All domains"
          options={domains.map((d) => ({ value: d, label: d }))}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={reset(setStatus)}
          placeholder="Any status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'planned', label: 'Reserved' },
          ]}
        />
      </div>
      <DataTable
        replacing={placeholder}
        caption="Permissions"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={sort}
        onSortChange={(s) => {
          setSort(s);
          setPage(1);
        }}
        pagination={meta?.pagination}
        onPageChange={setPage}
        onRowClick={(p) => setSelected(p.code)}
        emptyTitle="No permissions match these filters"
      />
      <PermissionHolders code={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
