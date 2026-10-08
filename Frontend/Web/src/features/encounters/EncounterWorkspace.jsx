import { useCallback, useEffect, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router';
import {
  Button,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from '../../design-system/components/index.js';
import {
  ClinicalSection,
  ENCOUNTER_SOURCE,
  EncounterStatusBadge,
  PatientIdentityHeader,
  PriorityBadge,
  QueueToken,
  TabList,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ConsultationTab, SaveIndicator } from './ConsultationTab.jsx';
import { DiagnosisTab } from './DiagnosisTab.jsx';
import { NotesTab } from './NotesTab.jsx';
import { OrdersTab } from './OrdersTab.jsx';
import { PrescriptionTab } from './PrescriptionTab.jsx';
import { VitalsPanel } from './VitalsPanel.jsx';
import { useConsultationDraft } from './useConsultationDraft.js';

function CompleteDialog({ encounter, open, onClose, onDone, draftRx }) {
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(
        `/api/v1/encounters/${encounter.id}/complete`,
        discard ? { discardDrafts: true } : {},
      );
      onDone();
    } catch (err) {
      setError(
        err.details?.[0]?.code === 'draft_prescription'
          ? 'There is a draft prescription with medications. Issue it, or tick “discard the draft” below.'
          : err.message,
      );
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Complete this visit?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Keep working
          </Button>
          <Button onClick={submit} loading={busy}>
            Complete visit
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p>
          Completing the visit for <strong>{encounter.patient.displayName}</strong> frees you for
          the next patient. The consultation, vitals, diagnoses and prescriptions are then{' '}
          <strong>frozen</strong>: you can still add an addendum note, or mark an entry as entered
          in error with a reason.
        </p>
        {draftRx && (
          <label className="field field--check">
            <input
              type="checkbox"
              checked={discard}
              onChange={(e) => setDiscard(e.target.checked)}
            />
            <span>There is an unissued draft prescription — discard the draft</span>
          </label>
        )}
      </div>
    </Modal>
  );
}

/**
 * /encounters/:id — the consultation workspace.
 *
 *  LEFT    who the patient is, this visit's facts and their recent visits
 *  CENTRE  clinical documentation in tabs: Consultation · Diagnosis · Prescription · Orders · Notes
 *  RIGHT   vitals and a glance at diagnoses, medications and orders
 *
 * Reception sees the operational header only: each clinical part loads behind its own permission and the API answers 404/403
 * for what the caller may not open. Unsaved work is protected: autosave runs quietly, and navigating away with unsaved
 * changes asks first.
 */
export function EncounterWorkspace() {
  const { id } = useParams();
  const toast = useToast();
  const { user, can } = useAuth();
  const [version, setVersion] = useState(0);
  const enc = useApiGet(`/api/v1/encounters/${id}`, { v: version });
  const e = enc.data;
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useRealtimeEvent('encounter.status.changed', (p) => p?.id === id && reload());

  if (enc.loading && !e) return <Skeleton height="30rem" />;
  if (enc.error)
    return (
      <div className="stack">
        <ErrorState
          title={enc.error.status === 404 ? 'Visit not found' : 'Could not load the visit'}
          error={enc.error}
          onRetry={enc.reload}
        />
        <Link to="/encounters">Back to visits</Link>
      </div>
    );
  if (!e) return null;
  void user;
  return (
    <Workspace
      key={`${e.id}`}
      encounter={e}
      reload={reload}
      toast={toast}
      can={can}
      userId={user?.id}
    />
  );
}

/**
 * Loads the consultation BEFORE the editor mounts: the draft state is initialised from it exactly once, so a reload (or a
 * second tab) always starts from what the server holds — never from an empty form that could overwrite it.
 */
function Workspace(props) {
  const e = props.encounter;
  const consult = useApiGet(`/api/v1/encounters/${e.id}/consultation`, undefined, {
    enabled: e.permissions.clinicalRead,
  });
  if (e.permissions.clinicalRead && consult.loading && !consult.data)
    return <Skeleton height="30rem" />;
  return <WorkspaceBody {...props} consult={consult} />;
}

function WorkspaceBody({ encounter: e, reload, toast, can, userId, consult }) {
  const mine = e.provider?.id === userId;
  const canClinical = e.permissions.clinicalRead;
  const summary = useApiGet(`/api/v1/clinical/patients/${e.patient.id}/summary`, undefined, {
    enabled: e.permissions.vitalsRead || can('encounter.read'),
  });
  const [tab, setTab] = useState(canClinical ? 'consultation' : 'diagnosis');
  const [completing, setCompleting] = useState(false);
  const [rxDirty, setRxDirty] = useState(false);
  const [rxDraft, setRxDraft] = useState(false);

  const editable = e.status === 'in_consultation' && mine && e.permissions.clinicalWrite;
  const consultation = consult.data;
  const draft = useConsultationDraft(e.id, consultation, {
    editable: editable && Boolean(consultation),
  });
  const blocking = draft.dirty || draft.state === 'saving' || rxDirty;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      blocking && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!blocking) return undefined;
    const warn = (ev) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [blocking]);

  const start = async () => {
    try {
      await api.post(`/api/v1/encounters/${e.id}/start`);
      toast.show({ tone: 'success', title: 'Consultation started' });
      reload();
      consult.reload();
    } catch (err) {
      toast.show({ tone: 'error', title: 'Could not start', message: err.message });
    }
  };

  const tryComplete = async () => {
    // Save what is on screen first; completion would otherwise freeze an older version.
    if (draft.dirty) {
      const ok = await draft.saveNow();
      if (!ok) {
        toast.show({
          tone: 'error',
          title: 'Fix the save problem first',
          message: 'Your latest changes are not saved yet.',
        });
        return;
      }
    }
    setRxDraft(rxDirty);
    setCompleting(true);
  };

  const tabs = [
    ...(canClinical ? [{ key: 'consultation', label: 'Consultation' }] : []),
    ...(e.permissions.diagnosisRead ? [{ key: 'diagnosis', label: 'Diagnosis' }] : []),
    ...(e.permissions.prescriptionRead ? [{ key: 'prescription', label: 'Prescription' }] : []),
    ...(e.permissions.orderRead ? [{ key: 'orders', label: 'Orders' }] : []),
    ...(canClinical ? [{ key: 'notes', label: 'Notes' }] : []),
  ];
  const active = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key;
  const previous = (summary.data?.encounters ?? []).filter((x) => x.id !== e.id).slice(0, 5);

  return (
    <div className="stack">
      <ol className="breadcrumbs">
        <li>
          <Link to="/encounters">Visits</Link>
        </li>
        <li aria-current="page" className="mono">
          {e.number}
        </li>
      </ol>
      <PageHeader
        title={
          e.status === 'completed'
            ? 'Visit — completed'
            : e.status === 'cancelled'
              ? 'Visit — cancelled'
              : 'Consultation'
        }
        description={`${e.department.name} · ${e.facility.name}${e.provider ? ` · ${e.provider.displayName}` : ''}`}
        actions={
          <>
            {e.queue?.tokenLabel && <QueueToken label={e.queue.tokenLabel} />}
            <EncounterStatusBadge status={e.status} />
            <PriorityBadge priority={e.priority} />
            {e.actions.includes('start') && <Button onClick={start}>Start consultation</Button>}
            {e.actions.includes('complete') && mine && (
              <Button onClick={tryComplete}>Complete visit</Button>
            )}
          </>
        }
      />
      {e.status === 'in_consultation' && !mine && (
        <p className="banner banner--warning" role="note">
          This consultation belongs to {e.provider?.displayName ?? 'another doctor'}. You can read
          it but not change it.
        </p>
      )}
      {e.status === 'completed' && (
        <p className="banner" role="note">
          Completed {formatDateTime(e.completedAt)}. The record is frozen — add an addendum note for
          anything new.
        </p>
      )}
      {e.status === 'cancelled' && (
        <p className="banner banner--warning" role="note">
          This visit was cancelled{e.cancelReason ? `: ${e.cancelReason}` : ''}.
        </p>
      )}

      <div className="workspace">
        <aside className="workspace__left" aria-label="Patient summary">
          <PatientIdentityHeader patient={e.patient} compact />
          <section className="panel stack">
            <h2>This visit</h2>
            <dl className="kv">
              <dt>Visit</dt>
              <dd className="mono">{e.number}</dd>
              <dt>Source</dt>
              <dd>{ENCOUNTER_SOURCE[e.source] ?? e.source}</dd>
              <dt>Reason</dt>
              <dd className="wrap-anywhere">
                {e.reason ?? <span className="muted">Not given</span>}
              </dd>
              <dt>Arrived</dt>
              <dd>{formatDateTime(e.registeredAt)}</dd>
              {e.startedAt && (
                <>
                  <dt>Started</dt>
                  <dd>{formatDateTime(e.startedAt)}</dd>
                </>
              )}
              {e.appointment && (
                <>
                  <dt>Appointment</dt>
                  <dd>
                    {can('appointment.read') ? (
                      <Link to={`/appointments/${e.appointment.id}`}>
                        {e.appointment.number ?? 'View'}
                      </Link>
                    ) : (
                      e.appointment.number
                    )}
                  </dd>
                </>
              )}
            </dl>
          </section>
          {previous.length > 0 && (
            <section className="panel stack">
              <h2>Recent visits</h2>
              <ul className="list-plain">
                {previous.map((p) => (
                  <li key={p.id}>
                    <Link to={`/encounters/${p.id}`}>
                      {p.localDate} · {p.department.name}
                    </Link>
                    <span className="muted"> {p.status.replace('_', ' ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {can('encounter.read') && (
            <Link className="btn btn--secondary btn--sm" to={`/clinical/patients/${e.patient.id}`}>
              Full clinical history
            </Link>
          )}
        </aside>

        <div className="workspace__center">
          {tabs.length === 0 ? (
            <section className="panel state" role="status">
              <p className="state__title">Clinical content is not available to your role</p>
              <p>You can see that this visit exists. Documentation is limited to clinical staff.</p>
            </section>
          ) : (
            <>
              <TabList label="Visit documentation" tabs={tabs} value={active} onChange={setTab}>
                {(key) => {
                  if (key === 'consultation')
                    return consult.loading && !consultation ? (
                      <Skeleton height="20rem" />
                    ) : consult.error ? (
                      <ErrorState
                        title="Could not load the consultation"
                        error={consult.error}
                        onRetry={consult.reload}
                      />
                    ) : (
                      <ConsultationTab draft={draft} editable={editable} />
                    );
                  if (key === 'diagnosis')
                    return (
                      <DiagnosisTab
                        encounter={e}
                        editable={editable}
                        onChanged={() => summary.reload()}
                      />
                    );
                  if (key === 'prescription')
                    return (
                      <PrescriptionTab
                        encounter={e}
                        editable={editable}
                        onDirtyChange={setRxDirty}
                        onChanged={() => summary.reload()}
                      />
                    );
                  if (key === 'orders') return <OrdersTab encounter={e} editable={editable} />;
                  return <NotesTab encounter={e} editable={editable} />;
                }}
              </TabList>
              {editable && (
                <div className="sticky-bar">
                  <SaveIndicator draft={draft} />
                  <span className="row">
                    <Button
                      variant="secondary"
                      onClick={draft.saveNow}
                      disabled={!draft.dirty || draft.state === 'conflict'}
                      loading={draft.state === 'saving'}
                    >
                      Save now
                    </Button>
                    <Button onClick={tryComplete}>Complete visit</Button>
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="workspace__right" aria-label="Vitals and clinical context">
          {e.permissions.vitalsRead && (
            <VitalsPanel
              encounter={e}
              patientId={e.patient.id}
              canWrite={e.permissions.vitalsWrite}
              open={['waiting', 'in_consultation'].includes(e.status)}
            />
          )}
          <Glance summary={summary.data} encounterId={e.id} />
        </aside>
      </div>

      <CompleteDialog
        key={completing ? 'open' : 'closed'}
        encounter={e}
        open={completing}
        draftRx={rxDraft}
        onClose={() => setCompleting(false)}
        onDone={() => {
          setCompleting(false);
          toast.show({ tone: 'success', title: 'Visit completed' });
          reload();
        }}
      />
      <Modal
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Leave without saving?"
        footer={
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>
              Stay on this page
            </Button>
            <Button
              onClick={async () => {
                const ok = await draft.saveNow();
                if (ok && !rxDirty) blocker.proceed?.();
                else blocker.reset?.();
              }}
            >
              Save and leave
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              Leave anyway
            </Button>
          </>
        }
      >
        <p>You have changes that are not saved yet. If you leave now they will be lost.</p>
      </Modal>
    </div>
  );
}

/** A compact read-only recap in the right rail: active diagnoses, latest prescription, open orders (from the clinical summary). */
function Glance({ summary, encounterId }) {
  if (!summary) return null;
  const dx = (summary.diagnoses ?? []).filter((d) => d.encounterId === encounterId);
  const rx = (summary.prescriptions ?? []).filter((r) => r.encounterId === encounterId);
  const orders = (summary.orders ?? []).filter(
    (o) => o.encounterId === encounterId && o.status === 'requested',
  );
  if (!dx.length && !rx.length && !orders.length) return null;
  return (
    <ClinicalSection title="At a glance" tone="muted">
      {dx.length > 0 && (
        <div>
          <h4 className="field__label">Diagnoses</h4>
          <ul className="list-plain">
            {dx.map((d) => (
              <li key={d.id} className="wrap-anywhere">
                {d.rank === 'primary' ? '★ ' : ''}
                {d.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rx.length > 0 && (
        <div>
          <h4 className="field__label">Medications</h4>
          <ul className="list-plain">
            {rx
              .flatMap((r) => r.items)
              .map((i) => (
                <li key={i.id} className="wrap-anywhere">
                  {i.medicationName}
                </li>
              ))}
          </ul>
        </div>
      )}
      {orders.length > 0 && (
        <div>
          <h4 className="field__label">Open orders</h4>
          <ul className="list-plain">
            {orders.map((o) => (
              <li key={o.id} className="wrap-anywhere">
                {o.description}
              </li>
            ))}
          </ul>
        </div>
      )}
    </ClinicalSection>
  );
}
