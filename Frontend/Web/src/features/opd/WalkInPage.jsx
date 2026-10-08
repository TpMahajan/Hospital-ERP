import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Button,
  FormError,
  PageHeader,
  SelectField,
  TextAreaField,
} from '../../design-system/components/index.js';
import {
  PRIORITY,
  PatientIdentityHeader,
  PatientSelector,
  PlaceFields,
  PriorityBadge,
  ProviderSelect,
  QueueToken,
  Stepper,
  usePlaces,
  useProviders,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useAuth } from '../auth/auth-context.js';
import { PAYER_KINDS } from './CheckInDialog.jsx';

const STEPS = [
  { key: 'patient', label: 'Patient' },
  { key: 'where', label: 'Department & doctor' },
  { key: 'visit', label: 'Reason & priority' },
  { key: 'confirm', label: 'Register' },
];
const PRIORITY_HELP = {
  routine: 'Served in order of arrival.',
  priority: 'Served before routine patients (elderly, pregnant, referred…).',
  urgent: 'Needs to be seen soon — served ahead of routine and priority.',
  emergency: 'Immediate attention — served first. Alert the doctor as well.',
};

/**
 * /opd/walk-in — registers an EXISTING patient who arrived without an appointment: Patient → Department & doctor →
 * Reason & priority → Register. The patient record is never recreated; the visit and queue token are created together by the
 * server, which also refuses a second open visit for the same patient in the same department.
 */
export function WalkInPage() {
  const { can } = useAuth();
  const [search] = useSearchParams();
  const [step, setStep] = useState(0);
  const [patient, setPatient] = useState(null);
  const [place, setPlace] = useState({ facilityId: '', departmentId: '' });
  const [providerId, setProviderId] = useState('');
  const [reason, setReason] = useState('');
  const [priority, setPriority] = useState('routine');
  const [payer, setPayer] = useState('self');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [existing, setExisting] = useState(null); // { appointmentId } when the patient already has an appointment today
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const { providers } = useProviders({
    facilityId: place.facilityId,
    departmentId: place.departmentId,
  });
  const provider = providers.find((p) => p.id === providerId);
  const { facilities } = usePlaces('opd.register');
  const facility = facilities.find((f) => f.id === place.facilityId);
  const department = facility?.departments.find((d) => d.id === place.departmentId);

  const preselect = search.get('patientId');
  useEffect(() => {
    if (!preselect || patient) return;
    let live = true;
    api
      .get(`/api/v1/patients/${preselect}`)
      .then(
        ({ data }) =>
          live &&
          data.status === 'active' &&
          setPatient({
            id: data.id,
            displayName: data.displayName,
            mrn: data.mrn,
            gender: data.gender,
            age: data.age,
            mobile: data.contact?.mobileMasked,
            status: data.status,
          }),
      )
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [preselect, patient]);

  const validate = (i) => {
    const e = {};
    if (i === 0 && !patient) e.patient = 'Choose the patient first.';
    if (i === 1) {
      if (!place.facilityId) e.facilityId = 'Choose a facility.';
      if (!place.departmentId) e.departmentId = 'Choose a department.';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async () => {
    setBusy(true);
    setFormError(null);
    setExisting(null);
    try {
      const { data } = await api.post('/api/v1/opd/walk-in', {
        patientId: patient.id,
        facilityId: place.facilityId,
        departmentId: place.departmentId,
        ...(providerId ? { providerId } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        priority,
        payer: { kind: payer },
      });
      setDone(data);
    } catch (err) {
      const d = err.details?.[0];
      if (d?.code === 'has_appointment')
        setExisting({ appointmentId: d.appointmentId, message: err.message });
      else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <div className="stack">
        <PageHeader title="Walk-in registered" description="The patient is in the queue." />
        <section className="panel stack" style={{ textAlign: 'center' }} aria-live="polite">
          <div>
            <QueueToken size="lg" tone="success" label={done.queue.tokenLabel} />
          </div>
          <p>
            <strong>{done.encounter.patient.displayName}</strong> ·{' '}
            <span className="mono">{done.encounter.patient.mrn}</span>
          </p>
          <p className="muted">
            {done.encounter.department.name} ·{' '}
            {done.queue.provider?.displayName ?? 'any available doctor'}{' '}
            <PriorityBadge priority={done.queue.priority} />
          </p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <Link className="btn btn--primary" to="/opd/queue">
              Open the queue
            </Link>
            <Button
              variant="secondary"
              onClick={() => {
                setDone(null);
                setStep(0);
                setPatient(null);
                setReason('');
                setPriority('routine');
                setProviderId('');
              }}
            >
              Register another
            </Button>
          </div>
        </section>
      </div>
    );

  return (
    <div className="stack">
      <PageHeader
        title="Register a walk-in"
        description="For a patient who arrived without an appointment. The patient must already be registered."
        actions={
          <Link className="btn btn--ghost" to="/opd">
            Cancel
          </Link>
        }
      />
      <Stepper steps={STEPS} current={step} onStepClick={setStep} />
      <section className="panel stack" aria-labelledby="walkin-step">
        <h2 id="walkin-step">{STEPS[step].label}</h2>
        <FormError>{formError}</FormError>
        {existing && (
          <div className="banner banner--warning" role="alert">
            {existing.message}{' '}
            {can('appointment.read') && (
              <Link to={`/appointments/${existing.appointmentId}`}>Open that appointment</Link>
            )}
          </div>
        )}
        {step === 0 && (
          <div className="stack">
            <PatientSelector
              value={patient}
              onChange={(p) => {
                setPatient(p);
                setErrors({});
              }}
              error={errors.patient}
              autoFocus
            />
            {!patient && can('patient.create') && (
              <p className="muted">
                New to the hospital? <Link to="/patients/new">Register the patient</Link> first.
              </p>
            )}
          </div>
        )}
        {step === 1 && (
          <div className="form-grid">
            <PlaceFields
              permission="opd.register"
              value={place}
              onChange={(p) => {
                setPlace(p);
                setProviderId('');
              }}
              errors={errors}
            />
            <ProviderSelect
              facilityId={place.facilityId}
              departmentId={place.departmentId}
              value={providerId}
              onChange={setProviderId}
              allowPool
              label="Doctor (optional)"
              poolLabel="Any available doctor"
            />
          </div>
        )}
        {step === 2 && (
          <div className="stack">
            <TextAreaField
              label="Reason for visit"
              hint="A few words are enough — shown to the doctor."
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="form-grid">
              <SelectField
                label="Priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                hint={PRIORITY_HELP[priority]}
                options={Object.entries(PRIORITY).map(([value, d]) => ({ value, label: d.label }))}
              />
              <SelectField
                label="Payer"
                value={payer}
                onChange={(e) => setPayer(e.target.value)}
                options={PAYER_KINDS}
              />
            </div>
          </div>
        )}
        {step === 3 && patient && (
          <div className="stack">
            <PatientIdentityHeader patient={patient} compact />
            <dl className="kv">
              <dt>Department</dt>
              <dd>{department ? `${department.name}, ${facility.name}` : '—'}</dd>
              <dt>Doctor</dt>
              <dd>{provider?.displayName ?? 'Any available doctor'}</dd>
              <dt>Reason</dt>
              <dd className="wrap-anywhere">
                {reason.trim() || <span className="muted">Not given</span>}
              </dd>
              <dt>Priority</dt>
              <dd>
                <PriorityBadge priority={priority} showRoutine />
              </dd>
            </dl>
            <p className="banner">
              Registering issues a queue token and opens a visit for this patient.
            </p>
          </div>
        )}
      </section>
      <div className="sticky-bar">
        <span className="muted">
          Step {step + 1} of {STEPS.length}
        </span>
        <span className="row">
          <Button
            variant="secondary"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0 || busy}
          >
            Back
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => validate(step) && setStep((s) => s + 1)}>Continue</Button>
          ) : (
            <Button onClick={submit} loading={busy}>
              Register &amp; issue token
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}
