import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Button,
  ErrorState,
  FormError,
  PageHeader,
  SelectField,
  Skeleton,
  TextAreaField,
  useToast,
} from '../../design-system/components/index.js';
import {
  APPOINTMENT_SOURCE,
  APPOINTMENT_TYPE,
  AppointmentStatusBadge,
  Drawer,
  EncounterStatusBadge,
  PatientIdentityHeader,
  TimelineEvent,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatLongDay, formatClock } from '../../lib/time.js';
import { useRealtimeEvent } from '../../layout/realtime.jsx';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';
import { CheckInDialog } from '../opd/CheckInDialog.jsx';
import { SlotFinder } from './SlotFinder.jsx';
import { ProviderSelect } from '../../design-system/clinical/index.js';

function RescheduleDrawer({ appointment, open, onClose, onDone }) {
  const [providerId, setProviderId] = useState(appointment.provider.id);
  const [slot, setSlot] = useState(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const submit = async () => {
    if (!slot) return setError('Choose the new date and time.');
    if (reason.trim().length < 3) return setError('Say why the appointment is being moved.');
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/v1/appointments/${appointment.id}/reschedule`, {
        startAt: slot.startAt,
        ...(providerId !== appointment.provider.id ? { providerId } : {}),
        reason: reason.trim(),
      });
      onDone(data);
    } catch (err) {
      if (['slot_taken', 'slot_blocked', 'patient_busy'].includes(err.details?.[0]?.code)) {
        setSlot(null);
        setRefresh((n) => n + 1);
      }
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Reschedule appointment"
      width="42rem"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Move appointment
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error}</FormError>
        <p className="muted">
          Currently {formatLongDay(appointment.localDate)} at {formatClock(appointment.startTime)}.
          The old slot is released only when the new one is secured.
        </p>
        <ProviderSelect
          facilityId={appointment.facility.id}
          departmentId={appointment.department.id}
          scheduledOnly
          value={providerId}
          onChange={(id) => {
            setProviderId(id);
            setSlot(null);
          }}
        />
        <SlotFinder
          facilityId={appointment.facility.id}
          departmentId={appointment.department.id}
          providerId={providerId}
          value={slot?.startAt ?? ''}
          refreshKey={refresh}
          onChange={(s) => setSlot(s)}
        />
        <TextAreaField
          label="Reason for moving"
          required
          hint="Recorded in the audit log."
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Drawer>
  );
}

function EditDrawer({ appointment, open, onClose, onDone }) {
  const [type, setType] = useState(appointment.type);
  const [reason, setReason] = useState(appointment.reason ?? '');
  const [notes, setNotes] = useState(appointment.notes ?? '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.patch(`/api/v1/appointments/${appointment.id}`, {
        type,
        reason: reason.trim() || null,
        notes: notes.trim() || null,
      });
      onDone(data);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Edit appointment details"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error}</FormError>
        <p className="muted">
          Time and provider are changed with “Reschedule”, so the slot is never double-held.
        </p>
        <SelectField
          label="Appointment type"
          value={type}
          onChange={(e) => setType(e.target.value)}
          options={Object.entries(APPOINTMENT_TYPE).map(([value, label]) => ({ value, label }))}
        />
        <TextAreaField
          label="Reason for visit"
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <TextAreaField
          label="Internal notes (staff only)"
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </Drawer>
  );
}

/** /appointments/:id — everything about one booking and the actions the caller may take on it. */
export function AppointmentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const { data: a, loading, error, reload } = useApiGet(`/api/v1/appointments/${id}`);
  const [override, setOverride] = useState(null);
  const [panel, setPanel] = useState(null); // 'reschedule' | 'edit' | 'cancel' | 'checkin' | 'noshow'
  useRealtimeEvent(
    'appointment.status.changed',
    (p) => p?.id === id && (setOverride(null), reload()),
  );
  const appt = override?.id === a?.id ? override : a;

  if (loading && !appt) return <Skeleton height="16rem" />;
  if (error)
    return (
      <div className="stack">
        <ErrorState
          title={error.status === 404 ? 'Appointment not found' : 'Could not load the appointment'}
          error={error}
          onRetry={reload}
        />
        <Link to="/appointments">Back to appointments</Link>
      </div>
    );
  if (!appt) return null;

  const run = async (path, success, body) => {
    try {
      const { data } = await api.post(`/api/v1/appointments/${appt.id}/${path}`, body);
      setOverride(data);
      toast.show({ tone: 'success', title: success });
      return data;
    } catch (err) {
      toast.show({ tone: 'error', title: 'Action failed', message: err.message });
      throw err;
    }
  };
  const has = (x) => appt.actions.includes(x);

  return (
    <div className="stack">
      <ol className="breadcrumbs">
        <li>
          <Link to="/appointments">Appointments</Link>
        </li>
        <li aria-current="page" className="mono">
          {appt.number}
        </li>
      </ol>
      <PageHeader
        title={`${formatLongDay(appt.localDate)} · ${formatClock(appt.startTime)}`}
        description={`${appt.type in APPOINTMENT_TYPE ? APPOINTMENT_TYPE[appt.type] : appt.type} with ${appt.provider.displayName} · ${appt.department.name} · ${appt.facility.name}`}
        actions={
          <>
            {has('check_in') && <Button onClick={() => setPanel('checkin')}>Check in</Button>}
            {has('confirm') && (
              <Button variant="secondary" onClick={() => run('confirm', 'Appointment confirmed')}>
                Confirm
              </Button>
            )}
            {has('reschedule') && (
              <Button variant="secondary" onClick={() => setPanel('reschedule')}>
                Reschedule
              </Button>
            )}
            {has('edit') && (
              <Button variant="secondary" onClick={() => setPanel('edit')}>
                Edit details
              </Button>
            )}
            {has('no_show') && (
              <Button variant="secondary" onClick={() => setPanel('noshow')}>
                Mark no-show
              </Button>
            )}
            {has('cancel') && (
              <Button variant="danger" onClick={() => setPanel('cancel')}>
                Cancel appointment
              </Button>
            )}
          </>
        }
      />
      <PatientIdentityHeader
        patient={appt.patient}
        actions={
          can('patient.read') && (
            <Link className="btn btn--secondary btn--sm" to={`/patients/${appt.patient.id}`}>
              Patient record
            </Link>
          )
        }
      />
      <div className="detail-grid">
        <section className="panel stack">
          <h2>Appointment</h2>
          <dl className="kv">
            <dt>Status</dt>
            <dd>
              <AppointmentStatusBadge status={appt.status} />
            </dd>
            <dt>When</dt>
            <dd>
              {formatLongDay(appt.localDate)}, {formatClock(appt.startTime)}
            </dd>
            <dt>Provider</dt>
            <dd>
              {appt.provider.displayName}
              {appt.provider.designation ? ` — ${appt.provider.designation}` : ''}
            </dd>
            <dt>Place</dt>
            <dd>
              {appt.department.name}, {appt.facility.name}
            </dd>
            <dt>Booked via</dt>
            <dd>{APPOINTMENT_SOURCE[appt.source] ?? appt.source}</dd>
            <dt>Reason</dt>
            <dd className="wrap-anywhere">
              {appt.reason ?? <span className="muted">Not given</span>}
            </dd>
            {appt.notes && (
              <>
                <dt>Internal notes</dt>
                <dd className="wrap-anywhere">{appt.notes}</dd>
              </>
            )}
            {appt.cancellation && (
              <>
                <dt>Cancelled</dt>
                <dd className="wrap-anywhere">
                  {appt.cancellation.reason ?? 'No reason recorded'}
                </dd>
              </>
            )}
            {appt.rescheduledToId && (
              <>
                <dt>Moved to</dt>
                <dd>
                  <Link to={`/appointments/${appt.rescheduledToId}`}>the new appointment</Link>
                </dd>
              </>
            )}
            {appt.rescheduledFromId && (
              <>
                <dt>Moved from</dt>
                <dd>
                  <Link to={`/appointments/${appt.rescheduledFromId}`}>
                    the earlier appointment
                  </Link>
                </dd>
              </>
            )}
          </dl>
          {appt.encounter && (
            <div className="banner row row--between">
              <span>
                Visit <span className="mono">{appt.encounter.number}</span>{' '}
                <EncounterStatusBadge status={appt.encounter.status} />
              </span>
              {can('encounter.read') && (
                <Link
                  className="btn btn--secondary btn--sm"
                  to={`/encounters/${appt.encounter.id}`}
                >
                  Open visit
                </Link>
              )}
            </div>
          )}
        </section>
        <section className="panel stack">
          <h2>History</h2>
          <ol className="tline">
            {[...appt.history].reverse().map((h, i) => (
              <TimelineEvent
                key={`${h.at}-${i}`}
                label={
                  h.from
                    ? `${h.from.replace(/_/g, ' ')} → ${h.to.replace(/_/g, ' ')}`
                    : `Booked (${h.to.replace(/_/g, ' ')})`
                }
                summary={h.reason}
                at={h.at}
                tone={['cancelled', 'no_show'].includes(h.to) ? 'danger' : 'neutral'}
              />
            ))}
          </ol>
        </section>
      </div>

      <CheckInDialog
        appointment={panel === 'checkin' ? appt : null}
        onClose={() => setPanel(null)}
        onDone={(result) => {
          setPanel(null);
          toast.show({ tone: 'success', title: `Checked in — token ${result.queue.tokenLabel}` });
          setOverride(null);
          reload();
        }}
      />
      {panel === 'reschedule' && (
        <RescheduleDrawer
          appointment={appt}
          open
          onClose={() => setPanel(null)}
          onDone={(next) => {
            toast.show({ tone: 'success', title: 'Appointment rescheduled' });
            navigate(`/appointments/${next.id}`);
            setPanel(null);
          }}
        />
      )}
      {panel === 'edit' && (
        <EditDrawer
          appointment={appt}
          open
          onClose={() => setPanel(null)}
          onDone={(next) => {
            setOverride(next);
            setPanel(null);
            toast.show({ tone: 'success', title: 'Details saved' });
          }}
        />
      )}
      <ActionDialog
        open={panel === 'cancel'}
        title="Cancel this appointment?"
        message="The slot is released and the patient is notified. This cannot be undone — book a new appointment if needed."
        confirmLabel="Cancel appointment"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setPanel(null)}
        onConfirm={async (reason) => {
          await run('cancel', 'Appointment cancelled', { reason });
          setPanel(null);
        }}
      />
      <ActionDialog
        open={panel === 'noshow'}
        title="Mark as no-show?"
        message="Use this when the patient did not arrive for the appointment. The slot stays used."
        confirmLabel="Mark no-show"
        tone="danger"
        onClose={() => setPanel(null)}
        onConfirm={async () => {
          await run('no-show', 'Marked as no-show');
          setPanel(null);
        }}
      />
    </div>
  );
}
