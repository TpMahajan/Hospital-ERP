import { useState } from 'react';
import { AUDIT_CATEGORIES, AUDIT_EVENT_NAMES } from '@hospital-erp/shared';
import {
  Badge,
  DataTable,
  PageHeader,
  SelectField,
  TextField,
} from '../../design-system/components/index.js';
import { useApiGet, toSortParam } from '../../lib/useApiGet.js';
import { dayBoundary, formatDateTime, shortId } from '../../lib/format.js';

const OUTCOME_TONE = { success: 'success', failure: 'danger', denied: 'warning' };

export function AuditLogPage() {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState({ field: 'createdAt', direction: 'desc' });
  const [filters, setFilters] = useState({
    category: '',
    event: '',
    outcome: '',
    from: '',
    to: '',
  });
  const set = (name) => (e) => {
    setFilters((f) => ({ ...f, [name]: e.target.value }));
    setPage(1);
  };

  const { data, meta, loading, placeholder, error, reload } = useApiGet(
    '/api/v1/audit/logs',
    {
      page,
      limit: 20,
      sort: toSortParam(sort),
      category: filters.category || undefined,
      event: filters.event || undefined,
      outcome: filters.outcome || undefined,
      from: dayBoundary(filters.from, 'start'),
      to: dayBoundary(filters.to, 'end'),
    },
    { keepPrevious: true },
  );

  const columns = [
    {
      key: 'createdAt',
      header: 'When',
      sortable: true,
      render: (e) => formatDateTime(e.createdAt),
    },
    {
      key: 'event',
      header: 'Event',
      sortable: true,
      render: (e) => <span className="mono">{e.event}</span>,
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (e) => <Badge tone={OUTCOME_TONE[e.outcome] ?? 'neutral'}>{e.outcome}</Badge>,
    },
    {
      key: 'actor',
      header: 'Actor',
      render: (e) => <span className="mono">{shortId(e.actor?.userId)}</span>,
    },
    {
      key: 'target',
      header: 'Target',
      render: (e) => (e.target?.type ? `${e.target.type} ${shortId(e.target.id)}` : '—'),
    },
    {
      key: 'requestId',
      header: 'Request',
      render: (e) => <span className="mono">{shortId(e.context?.requestId)}</span>,
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Audit log"
        description="Security, administration and data events within your scope."
      />
      <div className="toolbar">
        <SelectField
          label="Category"
          value={filters.category}
          onChange={set('category')}
          placeholder="All categories"
          options={Object.keys(AUDIT_CATEGORIES).map((c) => ({ value: c, label: c }))}
        />
        <SelectField
          label="Event"
          value={filters.event}
          onChange={set('event')}
          placeholder="All events"
          options={AUDIT_EVENT_NAMES.map((e) => ({ value: e, label: e }))}
        />
        <SelectField
          label="Outcome"
          value={filters.outcome}
          onChange={set('outcome')}
          placeholder="Any outcome"
          options={['success', 'failure', 'denied'].map((o) => ({ value: o, label: o }))}
        />
        <TextField label="From (UTC)" type="date" value={filters.from} onChange={set('from')} />
        <TextField label="To (UTC)" type="date" value={filters.to} onChange={set('to')} />
      </div>
      <DataTable
        replacing={placeholder}
        caption="Audit events"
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
        emptyTitle="No audit events"
        emptyDescription="Nothing matches these filters in your scope."
      />
    </div>
  );
}
