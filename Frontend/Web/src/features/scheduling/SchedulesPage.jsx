import { useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  PageHeader,
  SelectField,
  useToast,
} from '../../design-system/components/index.js';
import { Segmented, usePlaces, useProviders } from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatClock } from '../../lib/time.js';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';
import { useUrlFilters } from '../clinical/useUrlFilters.js';
import { ScheduleDrawer } from './ScheduleDrawer.jsx';
import { BlocksPanel } from './BlocksPanel.jsx';

const DAY_LABEL = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/** "Mon–Sat: 9:00 AM–1:00 PM, 2:00 PM–5:00 PM" — days sharing the same sessions are grouped, runs of days become ranges. */
export function summarizeWeek(weekly) {
  const ORDER = Object.keys(DAY_LABEL);
  const groups = new Map();
  for (const d of weekly) {
    const key = d.ranges.map((r) => `${formatClock(r.start)}–${formatClock(r.end)}`).join(', ');
    groups.set(key, [...(groups.get(key) ?? []), d.day]);
  }
  const compress = (days) => {
    const idx = days.map((d) => ORDER.indexOf(d)).sort((a, b) => a - b);
    const runs = [];
    for (const i of idx) {
      const last = runs.at(-1);
      if (last && i === last[1] + 1) last[1] = i;
      else runs.push([i, i]);
    }
    return runs
      .map(([from, to]) =>
        to - from >= 2
          ? `${DAY_LABEL[ORDER[from]]}–${DAY_LABEL[ORDER[to]]}`
          : ORDER.slice(from, to + 1)
              .map((k) => DAY_LABEL[k])
              .join(', '),
      )
      .join(', ');
  };
  return [...groups].map(([ranges, days]) => `${compress(days)}: ${ranges}`);
}

/** /schedules — provider working patterns, and leave / blocked periods. Reading needs schedule.read; changing needs schedule.manage. */
export function SchedulesPage() {
  const toast = useToast();
  const { can } = useAuth();
  const filters = useUrlFilters({
    tab: 'schedules',
    facilityId: '',
    departmentId: '',
    providerId: '',
    status: 'active',
    page: '1',
  });
  const f = filters.values;
  const { facilities } = usePlaces('schedule.read');
  const facility = facilities.find((x) => x.id === f.facilityId);
  const { providers } = useProviders({ facilityId: f.facilityId, departmentId: f.departmentId });
  const [editing, setEditing] = useState(null); // null | 'new' | schedule
  const [toggle, setToggle] = useState(null);

  const { data, meta, loading, error, reload } = useApiGet(
    '/api/v1/schedules',
    {
      page: f.page,
      limit: 15,
      sort: '-createdAt',
      facilityId: f.facilityId || undefined,
      departmentId: f.departmentId || undefined,
      providerId: f.providerId || undefined,
      status: f.status || undefined,
    },
    { enabled: f.tab === 'schedules' },
  );
  const manage = can('schedule.manage');

  const columns = [
    {
      key: 'provider',
      header: 'Provider',
      render: (s) => (
        <div>
          <strong>{s.provider?.displayName ?? 'Unknown provider'}</strong>
          <div className="field__hint">{s.provider?.designation ?? ''}</div>
        </div>
      ),
    },
    {
      key: 'place',
      header: 'Where',
      render: (s) => (
        <div>
          {s.departmentName}
          <div className="field__hint">{s.facilityName}</div>
        </div>
      ),
    },
    {
      key: 'week',
      header: 'Working pattern',
      render: (s) => (
        <ul className="list-plain">
          {summarizeWeek(s.weekly).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ),
    },
    { key: 'slot', header: 'Slot', render: (s) => `${s.slotMinutes} min` },
    {
      key: 'valid',
      header: 'Valid',
      render: (s) =>
        s.validFrom || s.validTo ? `${s.validFrom ?? 'always'} → ${s.validTo ?? 'open'}` : 'Always',
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <Badge tone={s.status === 'active' ? 'success' : 'neutral'}>
          {s.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (s) =>
        manage && (
          <span className="row">
            <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setToggle(s)}>
              {s.status === 'active' ? 'Deactivate' : 'Activate'}
            </Button>
          </span>
        ),
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Provider schedules"
        description="When each doctor sees patients. Appointment slots are generated from these patterns — changing a pattern never moves existing bookings."
        actions={
          <Can permission="schedule.manage">
            <Button onClick={() => setEditing('new')}>New schedule</Button>
          </Can>
        }
      />
      <Segmented
        label="Schedule section"
        value={f.tab}
        onChange={(tab) => filters.set({ tab })}
        options={[
          { value: 'schedules', label: 'Working schedules' },
          { value: 'blocks', label: 'Leave & blocked time' },
        ]}
      />
      {f.tab === 'blocks' ? (
        <BlocksPanel />
      ) : (
        <>
          <div className="toolbar">
            <SelectField
              label="Facility"
              value={f.facilityId}
              onChange={(e) =>
                filters.set({ facilityId: e.target.value, departmentId: '', providerId: '' })
              }
              placeholder="All my facilities"
              options={facilities.map((x) => ({ value: x.id, label: x.name }))}
            />
            <SelectField
              label="Department"
              value={f.departmentId}
              disabled={!facility}
              onChange={(e) => filters.set({ departmentId: e.target.value, providerId: '' })}
              placeholder="All departments"
              options={(facility?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
            />
            <SelectField
              label="Provider"
              value={f.providerId}
              disabled={!f.departmentId}
              onChange={(e) => filters.set({ providerId: e.target.value })}
              placeholder={f.departmentId ? 'All providers' : 'Choose a department'}
              options={providers.map((p) => ({ value: p.id, label: p.displayName }))}
            />
            <SelectField
              label="Status"
              value={f.status}
              onChange={(e) => filters.set({ status: e.target.value })}
              placeholder="Any"
              options={[
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Inactive' },
              ]}
            />
          </div>
          <DataTable
            caption="Provider schedules"
            columns={columns}
            rows={data ?? []}
            loading={loading}
            error={error}
            onRetry={reload}
            pagination={meta?.pagination}
            onPageChange={(page) => filters.set({ page: String(page) })}
            emptyTitle="No schedules yet"
            emptyDescription={
              manage
                ? 'Create a schedule so the front desk can book appointments with a doctor.'
                : 'An administrator needs to set up provider schedules.'
            }
          />
        </>
      )}
      {editing && (
        <ScheduleDrawer
          schedule={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            const outside = saved?.warnings?.appointmentsOutsidePattern;
            toast.show({
              tone: outside ? 'warning' : 'success',
              title: 'Schedule saved',
              message: outside
                ? `${outside} existing booking${outside === 1 ? ' falls' : 's fall'} outside the new pattern — review them.`
                : undefined,
            });
            reload();
          }}
        />
      )}
      <ActionDialog
        open={Boolean(toggle)}
        title={
          toggle?.status === 'active' ? 'Deactivate this schedule?' : 'Activate this schedule?'
        }
        message={
          toggle?.status === 'active'
            ? 'No new appointments can be booked from this pattern. Existing appointments stay as they are.'
            : 'Appointments can be booked again from this pattern.'
        }
        confirmLabel={toggle?.status === 'active' ? 'Deactivate' : 'Activate'}
        tone={toggle?.status === 'active' ? 'danger' : 'primary'}
        askReason
        onClose={() => setToggle(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/schedules/${toggle.id}/status`, {
            status: toggle.status === 'active' ? 'inactive' : 'active',
            ...(reason ? { reason } : {}),
          });
          toast.show({
            tone: 'success',
            title: toggle.status === 'active' ? 'Schedule deactivated' : 'Schedule activated',
          });
          setToggle(null);
          reload();
        }}
      />
    </div>
  );
}
