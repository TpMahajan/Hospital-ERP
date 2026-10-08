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
  APPOINTMENT_SOURCE,
  APPOINTMENT_TYPE,
  PatientIdentityHeader,
  PatientSelector,
  PlaceFields,
  ProviderSelect,
  Stepper,
  usePlaces,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { formatClock, formatLongDay } from '../../lib/time.js';
import { useAuth } from '../auth/auth-context.js';
import { useProviders } from '../../design-system/clinical/index.js';
import { SlotFinder } from './SlotFinder.jsx';

const STEPS = [
  { key: 'patient', label: 'Patient' },
  { key: 'provider', label: 'Provider' },
  { key: 'time', label: 'Date & time' },
  { key: 'details', label: 'Details' },
  { key: 'confirm', label: 'Confirm' },
];

/**
 * /appointments/new — a guided booking flow rather than one long form:
 * Patient → Provider → Date & time → Details → Confirm. Each step validates before moving on; the choices
 * that depend on earlier ones (department, provider, slots) are reset when an earlier choice changes, so an invalid
 * combination can never be submitted. The final booking is re-validated by the server.
 */
export function BookAppointmentPage() {
  const { can } = useAuth();
  const [search] = useSearchParams();
  const [step, setStep] = useState(0);
  const [patient, setPatient] = useState(null);
  const [place, setPlace] = useState({
    facilityId: search.get('facilityId') ?? '',
    departmentId: search.get('departmentId') ?? '',
  });
  const [providerId, setProviderId] = useState(search.get('providerId') ?? '');
  const [slot, setSlot] = useState(null); // { startAt, startTime, endTime, date }
  const [type, setType] = useState('consultation');
  const [source, setSource] = useState('reception');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const { providers } = useProviders({
    facilityId: place.facilityId,
    departmentId: place.departmentId,
    scheduledOnly: true,
  });
  const provider = providers.find((p) => p.id === providerId);
  const { facilities } = usePlaces('appointment.create');
  const facility = facilities.find((f) => f.id === place.facilityId);
  const department = facility?.departments.find((d) => d.id === place.departmentId);

  // A patient chosen elsewhere (patient workspace → "Book appointment") arrives as ?patientId=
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

  const validate = (index) => {
    const e = {};
    if (index === 0 && !patient) e.patient = 'Choose the patient first.';
    if (index === 1) {
      if (!place.facilityId) e.facilityId = 'Choose a facility.';
      if (!place.departmentId) e.departmentId = 'Choose a department.';
      if (!providerId) e.providerId = 'Choose a provider.';
    }
    if (index === 2 && !slot) e.slot = 'Choose a date and a time.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const next = () => validate(step) && setStep((s) => Math.min(STEPS.length - 1, s + 1));
  const back = () => setStep((s) => Math.max(0, s - 1));

  const submit = async () => {
    setBusy(true);
    setFormError(null);
    try {
      const { data } = await api.post('/api/v1/appointments', {
        patientId: patient.id,
        facilityId: place.facilityId,
        departmentId: place.departmentId,
        providerId,
        startAt: slot.startAt,
        type,
        source,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setBooked(data);
    } catch (err) {
      const code = err.details?.[0]?.code;
      if (
        [
          'slot_taken',
          'slot_blocked',
          'patient_busy',
          'invalid_slot',
          'past',
          'outside_window',
        ].includes(code)
      ) {
        // The slot is gone (someone else booked it, or it passed): go back and show fresh availability.
        setSlot(null);
        setRefresh((n) => n + 1);
        setStep(2);
        setErrors({ slot: err.message });
      } else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (booked)
    return (
      <div className="stack">
        <PageHeader
          title="Appointment booked"
          description="The patient has been notified if they use the app."
        />
        <section className="panel stack" aria-live="polite">
          <p>
            <strong className="mono">{booked.number}</strong> · {formatLongDay(booked.localDate)} at{' '}
            {formatClock(booked.startTime)}
          </p>
          <PatientIdentityHeader patient={booked.patient} compact />
          <p className="muted">
            With {booked.provider.displayName} · {booked.department.name} · {booked.facility.name}
          </p>
          <div className="row">
            <Link className="btn btn--primary" to={`/appointments/${booked.id}`}>
              View appointment
            </Link>
            <Button
              variant="secondary"
              onClick={() => {
                setBooked(null);
                setStep(0);
                setPatient(null);
                setSlot(null);
                setReason('');
                setNotes('');
              }}
            >
              Book another
            </Button>
            <Link className="btn btn--ghost" to="/appointments">
              All appointments
            </Link>
          </div>
        </section>
      </div>
    );

  return (
    <div className="stack">
      <PageHeader
        title="Book an appointment"
        description="Five short steps. Nothing is saved until you confirm at the end."
        actions={
          <Link className="btn btn--ghost" to="/appointments">
            Cancel
          </Link>
        }
      />
      <Stepper steps={STEPS} current={step} onStepClick={(i) => setStep(i)} />
      <section className="panel stack" aria-labelledby="step-title">
        <h2 id="step-title">{STEPS[step].label}</h2>
        <FormError>{formError}</FormError>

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
                Not registered yet? <Link to="/patients/new">Register the patient</Link> first, then
                come back.
              </p>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="stack">
            <div className="form-grid">
              <PlaceFields
                permission="appointment.create"
                value={place}
                onChange={(p) => {
                  setPlace(p);
                  setProviderId('');
                  setSlot(null);
                }}
                errors={errors}
              />
              <ProviderSelect
                facilityId={place.facilityId}
                departmentId={place.departmentId}
                scheduledOnly
                value={providerId}
                error={errors.providerId}
                onChange={(id) => {
                  setProviderId(id);
                  setSlot(null);
                }}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="stack">
            <SlotFinder
              facilityId={place.facilityId}
              departmentId={place.departmentId}
              providerId={providerId}
              value={slot?.startAt ?? ''}
              refreshKey={refresh}
              onChange={(s, date) => {
                setSlot({ ...s, date });
                setErrors({});
              }}
            />
            {errors.slot && (
              <p className="field__error" role="alert">
                {errors.slot}
              </p>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="stack">
            <div className="form-grid">
              <SelectField
                label="Appointment type"
                value={type}
                onChange={(e) => setType(e.target.value)}
                options={Object.entries(APPOINTMENT_TYPE).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <SelectField
                label="Booked via"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                options={Object.entries(APPOINTMENT_SOURCE).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </div>
            <TextAreaField
              label="Reason for visit"
              hint="Shown to the doctor and to the patient."
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <TextAreaField
              label="Internal notes (staff only)"
              hint="Never shown to the patient."
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        )}

        {step === 4 && patient && slot && (
          <div className="stack">
            <PatientIdentityHeader patient={patient} compact />
            <dl className="kv">
              <dt>When</dt>
              <dd>
                <strong>
                  {formatLongDay(slot.date)} · {formatClock(slot.startTime)}–
                  {formatClock(slot.endTime)}
                </strong>
              </dd>
              <dt>Provider</dt>
              <dd>
                {provider
                  ? `${provider.displayName}${provider.designation ? ` — ${provider.designation}` : ''}`
                  : '—'}
              </dd>
              <dt>Where</dt>
              <dd>{department ? `${department.name}, ${facility.name}` : '—'}</dd>
              <dt>Type</dt>
              <dd>{APPOINTMENT_TYPE[type]}</dd>
              <dt>Reason</dt>
              <dd>{reason.trim() || <span className="muted">Not given</span>}</dd>
              {notes.trim() && (
                <>
                  <dt>Internal notes</dt>
                  <dd className="wrap-anywhere">{notes}</dd>
                </>
              )}
            </dl>
            <p className="banner">Please check the patient, provider and time before booking.</p>
          </div>
        )}
      </section>

      <div className="sticky-bar">
        <span className="muted" aria-live="polite">
          Step {step + 1} of {STEPS.length}
        </span>
        <span className="row">
          <Button variant="secondary" onClick={back} disabled={step === 0 || busy}>
            Back
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={next}>Continue</Button>
          ) : (
            <Button onClick={submit} loading={busy}>
              Book appointment
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}
