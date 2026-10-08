import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  ErrorState,
  PageHeader,
  SelectField,
  Skeleton,
  useToast,
} from '../../design-system/components/index.js';
import { QueuePatientCard, StatTile, usePlaces } from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { usePolling } from '../../lib/usePolling.js';
import { formatLongDay, minutesSince } from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { useAuth } from '../auth/auth-context.js';
import { useUrlFilters } from '../clinical/useUrlFilters.js';

/**
 * /workspace — the doctor's day. Today's numbers, the consultation in progress, and MY patients in the order the server
 * serves them (my own patients plus the department's shared pool). Starting a consultation moves the patient, the visit and the
 * appointment together and opens the consultation workspace.
 */
export function DoctorWorkspacePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const filters = useUrlFilters({ facilityId: '', departmentId: '' });
  const f = filters.values;
  const { facilities, loading: placesLoading } = usePlaces('queue.read');
  const facility = facilities.find((x) => x.id === f.facilityId) ?? facilities[0];
  const facilityId = facility?.id ?? '';
  const departmentId =
    f.departmentId || (facility?.departments.length === 1 ? facility.departments[0].id : '');
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(null);

  const board = useApiGet(
    '/api/v1/opd/queue',
    {
      facilityId,
      departmentId: departmentId || undefined,
      providerId: user?.id,
      includePool: 'true',
      status: 'waiting,called,in_consultation,completed',
    },
    { enabled: Boolean(facilityId && user?.id) },
  );
  const summary = useApiGet(
    '/api/v1/opd/summary',
    { facilityId, departmentId: departmentId || undefined, providerId: user?.id },
    { enabled: Boolean(facilityId && user?.id) },
  );
  const refresh = () => {
    board.reload();
    summary.reload();
  };
  const status = useRealtimeEvent('queue.entry.changed', refresh);
  useRealtimeEvent('appointment.status.changed', summary.reload);
  usePolling(() => {
    setNow(Date.now());
    refresh();
  }, 30000);

  const items = useMemo(() => board.data?.items ?? [], [board.data]);
  const mineActive = items.find((i) => i.status === 'in_consultation' && i.providerId === user?.id);
  const waiting = items.filter((i) => ['waiting', 'called'].includes(i.status));
  const done = items.filter((i) => i.status === 'completed');
  const aged = (e) =>
    e.waitMinutes === null
      ? e
      : { ...e, waitMinutes: Math.max(e.waitMinutes, minutesSince(e.checkedInAt, now) ?? 0) };
  const s = summary.data;
  const appts = s
    ? Object.entries(s.appointments)
        .filter(([k]) => !['cancelled', 'rescheduled'].includes(k))
        .reduce((n, [, v]) => n + v, 0)
    : null;

  const start = async (entry) => {
    setBusy(entry.id);
    try {
      await api.post(`/api/v1/encounters/${entry.encounter.id}/start`);
      navigate(`/encounters/${entry.encounter.id}`);
    } catch (err) {
      toast.show({
        tone: 'error',
        title: 'Could not start the consultation',
        message: err.message,
      });
      refresh();
    } finally {
      setBusy(null);
    }
  };
  const callNext = async () => {
    setBusy('next');
    try {
      const { data } = await api.post('/api/v1/opd/queue/call-next', { facilityId, departmentId });
      toast.show(
        data.entry
          ? {
              tone: 'success',
              title: `Called ${data.entry.tokenLabel} — ${data.entry.patient.displayName}`,
            }
          : { tone: 'info', title: 'Nobody is waiting' },
      );
      refresh();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not call the next patient', message: err.message });
    } finally {
      setBusy(null);
    }
  };

  if (placesLoading) return <Skeleton height="16rem" />;
  if (!facility)
    return (
      <p className="banner" role="status">
        Your access does not include a facility with a queue.
      </p>
    );
  return (
    <div className="stack">
      <PageHeader
        title="My workspace"
        description={`${formatLongDay(new Date().toISOString().slice(0, 10))} — your patients for today.`}
        actions={
          <>
            <span className="live" data-status={status} role="status">
              <span className="live__dot" aria-hidden="true" />
              {status === 'connected' ? 'Live' : 'Refreshing every 30 s'}
            </span>
            <Button
              onClick={callNext}
              loading={busy === 'next'}
              disabled={!departmentId || Boolean(mineActive)}
              title={
                !departmentId
                  ? 'Choose a department first'
                  : mineActive
                    ? 'Finish your current consultation first'
                    : undefined
              }
            >
              Call next patient
            </Button>
          </>
        }
      />
      {(facilities.length > 1 || facility.departments.length > 1) && (
        <div className="toolbar">
          {facilities.length > 1 && (
            <SelectField
              label="Facility"
              value={facilityId}
              onChange={(e) => filters.set({ facilityId: e.target.value, departmentId: '' })}
              options={facilities.map((x) => ({ value: x.id, label: x.name }))}
            />
          )}
          {facility.departments.length > 1 && (
            <SelectField
              label="Department"
              value={departmentId}
              onChange={(e) => filters.set({ departmentId: e.target.value })}
              placeholder="All my departments"
              options={facility.departments.map((d) => ({ value: d.id, label: d.name }))}
            />
          )}
        </div>
      )}
      <div className="stile-row" aria-label="Today">
        <StatTile label="My appointments" value={appts} />
        <StatTile label="Waiting" value={waiting.length} tone="info" />
        <StatTile label="In consultation" value={mineActive ? 1 : 0} tone="success" />
        <StatTile label="Completed" value={s?.queue.completed} />
        <StatTile
          label="No-shows"
          value={s?.appointments.no_show}
          tone={s?.appointments.no_show ? 'danger' : 'neutral'}
        />
      </div>
      {board.error ? (
        <ErrorState title="Could not load your queue" error={board.error} onRetry={refresh} />
      ) : board.loading && !board.data ? (
        <Skeleton height="10rem" />
      ) : (
        <>
          {mineActive && (
            <section className="panel stack" aria-labelledby="current-h">
              <h2 id="current-h">Consultation in progress</h2>
              <QueuePatientCard entry={aged(mineActive)} showProvider={false}>
                <Link className="btn btn--primary" to={`/encounters/${mineActive.encounter.id}`}>
                  Continue consultation
                </Link>
              </QueuePatientCard>
            </section>
          )}
          <section className="queue-group" aria-labelledby="mine-h">
            <h2 id="mine-h">
              My patients <span className="queue-group__count">{waiting.length}</span>
            </h2>
            {waiting.length === 0 ? (
              <div className="panel state" role="status">
                <p className="state__title">No one is waiting for you</p>
                <p>New patients appear here the moment they check in.</p>
              </div>
            ) : (
              <ul className="list-plain" aria-label="Waiting patients, in service order">
                {waiting.map((e) => (
                  <li key={e.id}>
                    <QueuePatientCard entry={aged(e)} showProvider={false} onSelect={() => {}}>
                      <Button
                        size="sm"
                        onClick={() => start(e)}
                        loading={busy === e.id}
                        disabled={Boolean(mineActive)}
                        title={mineActive ? 'Finish your current consultation first' : undefined}
                      >
                        Start consultation
                      </Button>
                    </QueuePatientCard>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {done.length > 0 && (
            <details className="panel">
              <summary>
                <strong>Completed today ({done.length})</strong>
              </summary>
              <ul className="list-plain" style={{ marginTop: 'var(--space-3)' }}>
                {done.map((e) => (
                  <li key={e.id}>
                    <QueuePatientCard entry={e} showProvider={false}>
                      <Link className="btn btn--ghost btn--sm" to={`/encounters/${e.encounter.id}`}>
                        Open visit
                      </Link>
                    </QueuePatientCard>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
