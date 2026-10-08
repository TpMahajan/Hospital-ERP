import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  ErrorState,
  FormError,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  Drawer,
  PatientIdentityHeader,
  PriorityBadge,
  QueuePatientCard,
  QueueStatusBadge,
  QueueToken,
  PRIORITY,
  ProviderSelect,
  StatTile,
  usePlaces,
  useProviders,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { useMediaQuery } from '../../lib/useMediaQuery.js';
import { usePolling } from '../../lib/usePolling.js';
import { formatClock, minutesSince, waitText } from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { Can } from '../auth/guards.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';
import { useUrlFilters } from '../clinical/useUrlFilters.js';

const VIEWS = {
  active: { label: 'Active queue', status: 'waiting,called,in_consultation' },
  done: { label: 'Completed today', status: 'completed' },
  closed: { label: 'Skipped & cancelled', status: 'skipped,cancelled' },
};

/** A small purpose-built dialog (priority needs a select AND a reason, which the generic ActionDialog does not offer). */
function PriorityDrawer({ entry, onClose, onDone }) {
  const [priority, setPriority] = useState(entry.priority === 'routine' ? 'urgent' : 'routine');
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (priority === entry.priority) return setError('Choose a different priority.');
    if (reason.trim().length < 3)
      return setError('Say why the priority changes (at least 3 characters).');
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/v1/opd/queue/${entry.id}/priority`, { priority, reason: reason.trim() });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`Change priority — ${entry.tokenLabel}`}
      width="26rem"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Change priority
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error}</FormError>
        <p className="muted">
          {entry.patient?.displayName} is currently{' '}
          <strong>{PRIORITY[entry.priority]?.label.toLowerCase()}</strong>. Higher priority patients
          are served first; the server recalculates the order.
        </p>
        <SelectField
          label="New priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          options={Object.entries(PRIORITY).map(([value, d]) => ({ value, label: d.label }))}
        />
        <TextField
          label="Reason"
          required
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
          hint="Recorded in the audit log."
        />
      </div>
    </Drawer>
  );
}

function ReassignDrawer({ entry, onClose, onDone }) {
  const [providerId, setProviderId] = useState(entry.providerId ?? '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/v1/opd/queue/${entry.id}/reassign`, { providerId: providerId || null });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={`Reassign — ${entry.tokenLabel}`}
      width="26rem"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Reassign
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error}</FormError>
        <p className="muted">
          Move {entry.patient?.displayName} to another doctor of this department, or back to the
          shared pool.
        </p>
        <ProviderSelect
          facilityId={entry.facilityId}
          departmentId={entry.departmentId}
          value={providerId}
          onChange={setProviderId}
          allowPool
          label="Doctor"
        />
      </div>
    </Drawer>
  );
}

function DetailPane({ entry, can, onAction, busy }) {
  const p = entry.patient;
  const has = (a) => entry.actions.includes(a);
  return (
    <div className="queue-detail">
      <div className="panel stack">
        <div className="row row--between">
          <QueueToken
            size="lg"
            label={entry.tokenLabel}
            tone={
              entry.status === 'in_consultation'
                ? 'success'
                : entry.status === 'called'
                  ? 'warning'
                  : 'neutral'
            }
          />
          <span className="stack" style={{ gap: 'var(--space-1)', justifyItems: 'end' }}>
            <QueueStatusBadge status={entry.status} />
            <PriorityBadge priority={entry.priority} showRoutine />
          </span>
        </div>
        <PatientIdentityHeader patient={p} compact />
        <dl className="kv">
          <dt>Reason</dt>
          <dd className="wrap-anywhere">
            {entry.reason ?? <span className="muted">Not given</span>}
          </dd>
          <dt>Doctor</dt>
          <dd>{entry.provider?.displayName ?? <span className="muted">Any doctor (pool)</span>}</dd>
          <dt>Source</dt>
          <dd>
            {entry.appointment
              ? `Appointment ${formatClock(entry.appointment.startTime)}`
              : 'Walk-in'}
          </dd>
          <dt>Arrived</dt>
          <dd>
            {new Date(entry.checkedInAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </dd>
          {entry.waitMinutes !== null && (
            <>
              <dt>Waiting</dt>
              <dd>
                {waitText(entry.waitMinutes)}
                {entry.delayed ? ' — delayed' : ''}
              </dd>
            </>
          )}
          {entry.priorityReason && (
            <>
              <dt>Priority reason</dt>
              <dd className="wrap-anywhere">{entry.priorityReason}</dd>
            </>
          )}
        </dl>
        <div className="stack" style={{ gap: 'var(--space-2)' }}>
          {has('start') && (
            <Button onClick={() => onAction('start', entry)} loading={busy === 'start'}>
              Start consultation
            </Button>
          )}
          {entry.status === 'in_consultation' && can('encounter.read') && (
            <Link className="btn btn--primary" to={`/encounters/${entry.encounter.id}`}>
              Open consultation
            </Link>
          )}
          <div className="row">
            {has('call') && (
              <Button
                variant="secondary"
                onClick={() => onAction('call', entry)}
                loading={busy === 'call'}
              >
                {entry.status === 'called' ? 'Call again' : 'Call patient'}
              </Button>
            )}
            {has('skip') && (
              <Button
                variant="secondary"
                onClick={() => onAction('skip', entry)}
                loading={busy === 'skip'}
              >
                Skip
              </Button>
            )}
            {has('requeue') && (
              <Button
                variant="secondary"
                onClick={() => onAction('requeue', entry)}
                loading={busy === 'requeue'}
              >
                Put back in queue
              </Button>
            )}
          </div>
          <div className="row">
            {has('priority') && (
              <Button variant="ghost" size="sm" onClick={() => onAction('priority', entry)}>
                Change priority
              </Button>
            )}
            {has('reassign') && (
              <Button variant="ghost" size="sm" onClick={() => onAction('reassign', entry)}>
                Reassign doctor
              </Button>
            )}
            {has('cancel') && (
              <Button variant="ghost" size="sm" onClick={() => onAction('cancel', entry)}>
                Cancel visit
              </Button>
            )}
          </div>
          {can('patient.read') && (
            <Link to={`/patients/${p.id}`} className="btn btn--ghost btn--sm">
              Open patient record
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * /opd/queue — the live OPD board. Left: where (facility, department, doctor) and what to show. Centre: who is being seen,
 * called and waiting, in the order the SERVER computes (priority, then arrival). Right: the selected patient and what you
 * can do. Updates arrive over the permission-gated socket; the board refetches on each signal (and every 30 s as a safety net).
 */
export function QueuePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const wide = useMediaQuery('(min-width: 70rem)');
  const filters = useUrlFilters({
    facilityId: '',
    departmentId: '',
    providerId: '',
    view: 'active',
    selected: '',
  });
  const f = filters.values;
  const { facilities, loading: placesLoading, error: placesError } = usePlaces('queue.read');
  const facility =
    facilities.find((x) => x.id === f.facilityId) ??
    (facilities.length === 1 ? facilities[0] : undefined);
  const facilityId = facility?.id ?? '';
  const { providers } = useProviders({ facilityId, departmentId: f.departmentId });
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind, entry }
  const [callFor, setCallFor] = useState('');

  const view = VIEWS[f.view] ?? VIEWS.active;
  const { data, loading, error, reload } = useApiGet(
    '/api/v1/opd/queue',
    {
      facilityId,
      departmentId: f.departmentId || undefined,
      providerId: f.providerId || undefined,
      includePool: f.providerId ? 'true' : undefined,
      status: view.status,
    },
    { enabled: Boolean(facilityId) },
  );
  // Each signal triggers a refetch; a newer request cancels the older one, so a burst of signals costs one response.
  const status = useRealtimeEvent('queue.entry.changed', reload);
  usePolling(() => {
    setNow(Date.now());
    reload();
  }, 30000);

  const items = useMemo(() => data?.items ?? [], [data]);
  const counts = data?.counts ?? {};
  const serving = items.filter((i) => ['in_consultation', 'called'].includes(i.status));
  const waiting = items.filter((i) => i.status === 'waiting');
  const others = items.filter((i) => !['in_consultation', 'called', 'waiting'].includes(i.status));
  const delayed = waiting.filter((i) => i.delayed).length;
  const selected = items.find((i) => i.id === f.selected) ?? null;
  // wait minutes are recomputed on the client between refetches so the numbers never look frozen
  const aged = (e) =>
    e.waitMinutes === null
      ? e
      : { ...e, waitMinutes: Math.max(e.waitMinutes, minutesSince(e.checkedInAt, now) ?? 0) };

  const act = async (kind, entry) => {
    if (['priority', 'reassign', 'cancel'].includes(kind)) return setDialog({ kind, entry });
    setBusy(kind);
    try {
      if (kind === 'start') {
        await api.post(`/api/v1/encounters/${entry.encounter.id}/start`);
        navigate(`/encounters/${entry.encounter.id}`);
        return;
      }
      await api.post(`/api/v1/opd/queue/${entry.id}/${kind}`, kind === 'skip' ? {} : undefined);
      toast.show({
        tone: 'success',
        title: { call: 'Patient called', skip: 'Patient skipped', requeue: 'Back in the queue' }[
          kind
        ],
      });
      reload();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not do that', message: err.message });
      reload();
    } finally {
      setBusy(null);
    }
  };

  const callNext = async () => {
    setBusy('next');
    try {
      const body = { facilityId, departmentId: f.departmentId };
      const provider = f.providerId || callFor;
      if (provider) body.providerId = provider;
      const { data: res } = await api.post('/api/v1/opd/queue/call-next', body);
      if (!res.entry) toast.show({ tone: 'info', title: 'Nobody is waiting' });
      else {
        toast.show({
          tone: 'success',
          title: `Called ${res.entry.tokenLabel} — ${res.entry.patient.displayName}`,
        });
        filters.set({ selected: res.entry.id });
      }
      reload();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not call the next patient', message: err.message });
    } finally {
      setBusy(null);
    }
  };

  const detail = selected && (
    <DetailPane entry={aged(selected)} can={can} onAction={act} busy={busy} />
  );

  if (placesLoading) return <Skeleton height="20rem" />;
  if (placesError) return <ErrorState title="Could not load your facilities" error={placesError} />;
  if (!facilities.length)
    return (
      <div className="stack">
        <PageHeader title="OPD queue" />
        <p className="banner" role="status">
          Your access does not include a facility with a queue.
        </p>
      </div>
    );

  const needsDepartment = !f.departmentId;
  return (
    <div className="stack">
      <PageHeader
        title="OPD queue"
        description="Who is being seen, who is called and who is waiting — updated live."
        actions={
          <>
            <span className="live" data-status={status} role="status">
              <span className="live__dot" aria-hidden="true" />
              {status === 'connected'
                ? 'Live'
                : status === 'connecting'
                  ? 'Connecting…'
                  : 'Offline — refreshing every 30 s'}
            </span>
            <Can permission="opd.register">
              <Link className="btn btn--secondary" to="/opd/walk-in">
                Register walk-in
              </Link>
            </Can>
            <Can permission="queue.manage">
              {!can('clinical.write') && !f.providerId && f.departmentId && (
                <span style={{ minWidth: '12rem' }}>
                  <ProviderSelect
                    facilityId={facilityId}
                    departmentId={f.departmentId}
                    value={callFor}
                    onChange={setCallFor}
                    label="Call for"
                    placeholder="Choose a doctor"
                    required={false}
                  />
                </span>
              )}
              <Button
                onClick={callNext}
                loading={busy === 'next'}
                disabled={needsDepartment || (!can('clinical.write') && !f.providerId && !callFor)}
                title={needsDepartment ? 'Choose a department first' : undefined}
              >
                Call next patient
              </Button>
            </Can>
          </>
        }
      />
      <div className={`queue-layout ${selected && wide ? '' : 'queue-layout--no-detail'}`}>
        <aside className="queue-side" aria-label="Queue filters">
          <div className="panel stack">
            {facilities.length > 1 && (
              <SelectField
                label="Facility"
                value={facilityId}
                onChange={(e) =>
                  filters.set({
                    facilityId: e.target.value,
                    departmentId: '',
                    providerId: '',
                    selected: '',
                  })
                }
                options={facilities.map((x) => ({ value: x.id, label: x.name }))}
              />
            )}
            {wide ? (
              <div>
                <h2 className="field__label" id="dept-label">
                  Department
                </h2>
                <ul className="deptlist" aria-labelledby="dept-label">
                  <li>
                    <button
                      type="button"
                      aria-pressed={!f.departmentId}
                      onClick={() =>
                        filters.set({ departmentId: '', providerId: '', selected: '' })
                      }
                    >
                      All my departments
                    </button>
                  </li>
                  {(facility?.departments ?? []).map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        aria-pressed={f.departmentId === d.id}
                        onClick={() =>
                          filters.set({ departmentId: d.id, providerId: '', selected: '' })
                        }
                      >
                        {d.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              // Narrow screens: a compact select instead of a list as long as the department catalogue
              <SelectField
                label="Department"
                value={f.departmentId}
                onChange={(e) =>
                  filters.set({ departmentId: e.target.value, providerId: '', selected: '' })
                }
                placeholder="All my departments"
                options={(facility?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))}
              />
            )}
            <SelectField
              label="Doctor"
              value={f.providerId}
              disabled={!f.departmentId}
              onChange={(e) => filters.set({ providerId: e.target.value })}
              placeholder={f.departmentId ? 'Everyone' : 'Choose a department'}
              options={providers.map((p) => ({ value: p.id, label: p.displayName }))}
              hint={f.providerId ? 'Their patients plus the shared pool.' : undefined}
            />
            <SelectField
              label="Show"
              value={f.view}
              onChange={(e) => filters.set({ view: e.target.value, selected: '' })}
              options={Object.entries(VIEWS).map(([value, v]) => ({ value, label: v.label }))}
            />
          </div>
        </aside>

        <div className="queue-col">
          <div className="stile-row" aria-label="Queue summary">
            <StatTile label="Waiting" value={counts.waiting} tone="info" />
            <StatTile label="Called" value={counts.called} tone="warning" />
            <StatTile label="In consultation" value={counts.in_consultation} tone="success" />
            <StatTile label="Completed today" value={counts.completed} />
            <StatTile
              label="Delayed"
              value={delayed}
              tone={delayed ? 'danger' : 'neutral'}
              hint={data ? `after ${data.delayMinutes} min` : undefined}
            />
          </div>
          {error ? (
            <ErrorState title="Could not load the queue" error={error} onRetry={reload} />
          ) : loading && !data ? (
            <div className="stack">
              <Skeleton height="5rem" />
              <Skeleton height="5rem" />
              <Skeleton height="5rem" />
            </div>
          ) : items.length === 0 ? (
            <div className="panel state" role="status">
              <p className="state__title">
                {f.view === 'active' ? 'The queue is clear' : 'Nothing to show'}
              </p>
              <p>
                {f.view === 'active'
                  ? 'Nobody is waiting right now. New patients appear here the moment they check in or register.'
                  : 'No patients match this view for today.'}
              </p>
            </div>
          ) : (
            <>
              {serving.length > 0 && (
                <section className="queue-group" aria-labelledby="serving-h">
                  <h2 id="serving-h">
                    Now serving <span className="queue-group__count">{serving.length}</span>
                  </h2>
                  <div className="nowserving">
                    {serving.map((e) => (
                      <QueuePatientCard
                        key={e.id}
                        entry={aged(e)}
                        selected={e.id === f.selected}
                        onSelect={(x) => filters.set({ selected: x.id })}
                      />
                    ))}
                  </div>
                </section>
              )}
              {f.view === 'active' && (
                <section className="queue-group" aria-labelledby="waiting-h">
                  <h2 id="waiting-h">
                    Waiting <span className="queue-group__count">{waiting.length}</span>
                  </h2>
                  {waiting.length === 0 ? (
                    <p className="muted">Nobody is waiting.</p>
                  ) : (
                    <ul className="list-plain" aria-label="Waiting patients, in service order">
                      {waiting.map((e) => (
                        <li key={e.id}>
                          <QueuePatientCard
                            entry={aged(e)}
                            selected={e.id === f.selected}
                            onSelect={(x) => filters.set({ selected: x.id })}
                          >
                            {e.actions.includes('call') && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => act('call', e)}
                                loading={busy === 'call' && f.selected === e.id}
                              >
                                Call
                              </Button>
                            )}
                          </QueuePatientCard>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
              {others.length > 0 && (
                <section className="queue-group" aria-labelledby="others-h">
                  <h2 id="others-h">
                    {VIEWS[f.view]?.label}{' '}
                    <span className="queue-group__count">{others.length}</span>
                  </h2>
                  <ul className="list-plain">
                    {others.map((e) => (
                      <li key={e.id}>
                        <QueuePatientCard
                          entry={aged(e)}
                          selected={e.id === f.selected}
                          onSelect={(x) => filters.set({ selected: x.id })}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        {selected && wide && detail}
      </div>
      {selected && !wide && (
        <Drawer open onClose={() => filters.set({ selected: '' })} title="Patient" width="26rem">
          {detail}
        </Drawer>
      )}
      {dialog?.kind === 'priority' && (
        <PriorityDrawer
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast.show({ tone: 'success', title: 'Priority changed' });
            reload();
          }}
        />
      )}
      {dialog?.kind === 'reassign' && (
        <ReassignDrawer
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            toast.show({ tone: 'success', title: 'Doctor reassigned' });
            reload();
          }}
        />
      )}
      <ActionDialog
        open={dialog?.kind === 'cancel'}
        title={`Cancel visit — ${dialog?.entry?.tokenLabel ?? ''}`}
        message="The patient leaves the queue and the visit is cancelled. Their appointment (if any) is cancelled too."
        confirmLabel="Cancel visit"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/opd/queue/${dialog.entry.id}/cancel`, { reason });
          toast.show({ tone: 'success', title: 'Visit cancelled' });
          setDialog(null);
          filters.set({ selected: '' });
          reload();
        }}
      />
      <p className="visually-hidden" aria-live="polite" role="status">
        {data
          ? `${counts.waiting ?? 0} waiting, ${counts.in_consultation ?? 0} in consultation`
          : ''}
      </p>
    </div>
  );
}
