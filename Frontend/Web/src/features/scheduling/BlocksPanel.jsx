import { useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  Drawer,
  PlaceFields,
  ProviderSelect,
  usePlaces,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { zonedToUtcIso } from '../../lib/time.js';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';

function BlockDrawer({ onClose, onSaved }) {
  const { facilities } = usePlaces('schedule.manage');
  const [place, setPlace] = useState({ facilityId: '', departmentId: '' });
  const [providerId, setProviderId] = useState('');
  const [kind, setKind] = useState('leave');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [allDay, setAllDay] = useState(true);
  const [fromTime, setFromTime] = useState('09:00');
  const [toTime, setToTime] = useState('17:00');
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const zone = facilities.find((f) => f.id === place.facilityId)?.timezone ?? 'UTC';

  const submit = async () => {
    if (!place.facilityId || !providerId)
      return setError('Choose the facility, department and provider.');
    if (!fromDate || !toDate) return setError('Choose the first and last day.');
    if (toDate < fromDate) return setError('The last day must not be before the first day.');
    // All-day periods cover whole days in the clinic's own time zone.
    const startAt = zonedToUtcIso(fromDate, allDay ? '00:00' : fromTime, zone);
    const endAt = allDay
      ? zonedToUtcIso(
          new Date(Date.parse(`${toDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10),
          '00:00',
          zone,
        )
      : zonedToUtcIso(toDate, toTime, zone);
    if (new Date(endAt) <= new Date(startAt)) return setError('The end must be after the start.');
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/v1/schedules/blocks', {
        providerId,
        facilityIds: [place.facilityId],
        kind,
        startAt,
        endAt,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="Block a provider’s time"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Block this time
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error}</FormError>
        <p className="muted">
          Blocked time removes slots from booking. If appointments are already booked in the period,
          move or cancel them first.
        </p>
        <div className="form-grid">
          <PlaceFields
            permission="schedule.manage"
            value={place}
            onChange={(p) => {
              setPlace(p);
              setProviderId('');
            }}
          />
          <ProviderSelect
            facilityId={place.facilityId}
            departmentId={place.departmentId}
            value={providerId}
            onChange={setProviderId}
          />
        </div>
        <SelectField
          label="Type"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={[
            { value: 'leave', label: 'Leave' },
            { value: 'blocked', label: 'Blocked session' },
          ]}
        />
        <div className="form-grid">
          <TextField
            label="First day"
            type="date"
            required
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <TextField
            label="Last day"
            type="date"
            required
            value={toDate}
            min={fromDate || undefined}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>
        <label className="field field--check">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          <span>All day (whole days)</span>
        </label>
        {!allDay && (
          <div className="form-grid">
            <TextField
              label="From time"
              type="time"
              value={fromTime}
              onChange={(e) => setFromTime(e.target.value)}
            />
            <TextField
              label="Until time"
              type="time"
              value={toTime}
              onChange={(e) => setToTime(e.target.value)}
            />
          </div>
        )}
        <p className="field__hint">Times use the hospital’s time zone ({zone}).</p>
        <TextAreaField
          label="Reason (optional)"
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Drawer>
  );
}

/** Leave and blocked periods of providers (active ones, newest first). */
export function BlocksPanel() {
  const toast = useToast();
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(null);
  const { data, meta, loading, error, reload } = useApiGet('/api/v1/schedules/blocks', {
    page,
    limit: 15,
  });
  const columns = [
    {
      key: 'provider',
      header: 'Provider',
      render: (b) => b.provider?.displayName ?? 'Unknown provider',
    },
    { key: 'facility', header: 'Facility', render: (b) => b.facilityName },
    {
      key: 'kind',
      header: 'Type',
      render: (b) => (
        <Badge tone={b.kind === 'leave' ? 'info' : 'warning'}>
          {b.kind === 'leave' ? 'Leave' : 'Blocked'}
        </Badge>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      render: (b) => `${formatDateTime(b.startAt)} → ${formatDateTime(b.endAt)}`,
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (b) => b.reason ?? <span className="muted">—</span>,
    },
    {
      key: 'actions',
      header: <span className="visually-hidden">Actions</span>,
      render: (b) =>
        can('schedule.manage') && (
          <Button size="sm" variant="ghost" onClick={() => setRemoving(b)}>
            Remove
          </Button>
        ),
    },
  ];
  return (
    <div className="stack">
      <div className="row row--between">
        <p className="muted">Leave and blocked sessions. Removing a block frees the slots again.</p>
        <Can permission="schedule.manage">
          <Button onClick={() => setOpen(true)}>Block time</Button>
        </Can>
      </div>
      <DataTable
        caption="Blocked periods"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        pagination={meta?.pagination}
        onPageChange={setPage}
        emptyTitle="No blocked time"
        emptyDescription="Nobody is on leave or has a blocked session."
      />
      {open && (
        <BlockDrawer
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            toast.show({ tone: 'success', title: 'Time blocked' });
            reload();
          }}
        />
      )}
      <ActionDialog
        open={Boolean(removing)}
        title="Remove this block?"
        message="The provider’s slots in this period become bookable again."
        confirmLabel="Remove block"
        tone="danger"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await api.del(`/api/v1/schedules/blocks/${removing.id}`);
          toast.show({ tone: 'success', title: 'Block removed' });
          setRemoving(null);
          reload();
        }}
      />
    </div>
  );
}
