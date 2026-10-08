import { useMemo, useState } from 'react';
import { VITAL_RANGES, computeBmi } from '@hospital-erp/shared';
import {
  Button,
  ErrorState,
  FormError,
  Skeleton,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  ClinicalSection,
  ClinicalStatusBadge,
  Drawer,
  Sparkline,
  VitalCard,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { ActionDialog } from '../admin/common.jsx';

const FIELDS = [
  'temperatureC',
  'heartRate',
  'respiratoryRate',
  'systolic',
  'diastolic',
  'spo2',
  'heightCm',
  'weightKg',
  'painScore',
];
const emptyForm = () => ({ ...Object.fromEntries(FIELDS.map((k) => [k, ''])), note: '' });

/** Validation that mirrors the API (plausibility ranges, decimal places, blood pressure rules) so mistakes are caught at the keyboard. */
export function validateVitals(form) {
  const errors = {};
  let any = false;
  for (const k of FIELDS) {
    const raw = String(form[k]).trim();
    if (raw === '') continue;
    any = true;
    const n = Number(raw);
    const r = VITAL_RANGES[k];
    if (!Number.isFinite(n)) errors[k] = 'Enter a number.';
    else if (n < r.min || n > r.max)
      errors[k] = `${r.label} should be between ${r.min} and ${r.max} ${r.unit}.`;
    else if (Math.abs(Math.round(n * 10 ** r.decimals) - n * 10 ** r.decimals) > 1e-6)
      errors[k] = r.decimals ? `At most ${r.decimals} decimal place.` : 'Whole numbers only.';
  }
  const sys = String(form.systolic).trim();
  const dia = String(form.diastolic).trim();
  if ((sys === '') !== (dia === ''))
    errors[sys === '' ? 'systolic' : 'diastolic'] = 'Blood pressure needs both numbers.';
  else if (sys && dia && !errors.systolic && !errors.diastolic && Number(sys) <= Number(dia))
    errors.systolic = 'Systolic must be higher than diastolic.';
  if (!any) errors._form = 'Record at least one measurement.';
  return errors;
}

export function VitalsDrawer({ encounterId, onClose, onSaved }) {
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const bmi = computeBmi(Number(form.heightCm) || undefined, Number(form.weightKg) || undefined);
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined, _form: undefined }));
  };
  const submit = async () => {
    const errs = validateVitals(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    const body = { ...(form.note.trim() ? { note: form.note.trim() } : {}) };
    for (const k of FIELDS) if (String(form[k]).trim() !== '') body[k] = Number(form[k]);
    try {
      await api.post(`/api/v1/encounters/${encounterId}/vitals`, body);
      onSaved();
    } catch (err) {
      const first = err.details?.find((d) => FIELDS.includes(d.path));
      if (first) setErrors({ [first.path]: first.message });
      else setError(err.message);
      setBusy(false);
    }
  };
  const field = (k) => (
    <TextField
      key={k}
      label={`${VITAL_RANGES[k].label} (${VITAL_RANGES[k].unit})`}
      inputMode="decimal"
      value={form[k]}
      error={errors[k]}
      onChange={set(k)}
      hint={`${VITAL_RANGES[k].min}–${VITAL_RANGES[k].max}`}
    />
  );
  return (
    <Drawer
      open
      onClose={onClose}
      title="Record vitals"
      width="34rem"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Save vitals
          </Button>
        </>
      }
    >
      <div className="stack">
        <FormError>{error ?? errors._form}</FormError>
        <p className="muted">
          Enter only what you measured. The system stores the numbers — it does not interpret them.
        </p>
        <div className="form-grid">
          {field('temperatureC')}
          {field('heartRate')}
          {field('respiratoryRate')}
          {field('spo2')}
        </div>
        <fieldset className="fieldset">
          <legend>Blood pressure</legend>
          <div className="form-grid">
            {field('systolic')}
            {field('diastolic')}
          </div>
        </fieldset>
        <div className="form-grid">
          {field('heightCm')}
          {field('weightKg')}
          {field('painScore')}
        </div>
        {bmi && (
          <p className="banner" role="status">
            BMI (calculated): <strong>{bmi}</strong>
          </p>
        )}
        <TextField
          label="Note (optional)"
          maxLength={300}
          value={form.note}
          onChange={set('note')}
        />
      </div>
    </Drawer>
  );
}

const display = (v, key) => (v ? v[key] : null);
const TILES = [
  ['temperatureC', 'Temperature'],
  ['heartRate', 'Heart rate'],
  ['respiratoryRate', 'Resp. rate'],
  ['spo2', 'SpO₂'],
  ['weightKg', 'Weight'],
  ['painScore', 'Pain'],
];

/**
 * Right-rail vitals: the latest active set as tiles (with a small trend across this patient's recent visits), a "record" action
 * for people who may write vitals, and a history list where a wrong entry is voided (never edited) with a reason.
 */
export function VitalsPanel({ encounter, canWrite, open, patientId }) {
  const toast = useToast();
  const [drawer, setDrawer] = useState(false);
  const [voiding, setVoiding] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const sets = useApiGet(`/api/v1/encounters/${encounter.id}/vitals`);
  const trend = useApiGet(
    '/api/v1/clinical/patients/' + patientId + '/vitals',
    { limit: 12 },
    { enabled: Boolean(patientId) && encounter.permissions.vitalsRead },
  );
  const items = useMemo(() => sets.data?.items ?? [], [sets.data]);
  const active = items.filter((v) => v.status === 'active');
  const latest = active[0];
  const series = useMemo(
    () => (key) =>
      (trend.data?.items ?? []).map((v) => v[key]).filter((n) => typeof n === 'number'),
    [trend.data],
  );
  const unit = (k) => VITAL_RANGES[k]?.unit;

  return (
    <ClinicalSection
      title="Vitals"
      description={
        latest
          ? `Recorded ${formatDateTime(latest.recordedAt)} by ${latest.recordedBy.displayName ?? 'staff'}`
          : undefined
      }
      actions={
        canWrite &&
        open && (
          <Button size="sm" onClick={() => setDrawer(true)}>
            Record vitals
          </Button>
        )
      }
    >
      {sets.loading && !sets.data ? (
        <Skeleton height="6rem" />
      ) : sets.error ? (
        <ErrorState title="Could not load vitals" error={sets.error} onRetry={sets.reload} />
      ) : !latest ? (
        <p className="muted">No vitals recorded for this visit yet.</p>
      ) : (
        <>
          <div className="vitals-grid">
            <VitalCard
              label="Blood pressure"
              value={
                latest.systolic && latest.diastolic
                  ? `${latest.systolic}/${latest.diastolic}`
                  : null
              }
              unit="mmHg"
            />
            {TILES.map(([k, label]) => (
              <div key={k} className="vital-wrap">
                <VitalCard label={label} value={display(latest, k)} unit={unit(k)} />
                <Sparkline values={series(k)} label={label} />
              </div>
            ))}
            {latest.bmi && (
              <VitalCard label="BMI" value={latest.bmi} unit="kg/m²" hint="calculated" />
            )}
          </div>
          {latest.note && <p className="muted wrap-anywhere">Note: {latest.note}</p>}
        </>
      )}
      {items.length > 1 && (
        <div className="stack" style={{ gap: 'var(--space-2)' }}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowHistory((v) => !v)}
            aria-expanded={showHistory}
          >
            {showHistory ? 'Hide' : 'Show'} all {items.length} sets
          </Button>
          {showHistory && (
            <ul className="list-plain">
              {items.map((v) => (
                <li key={v.id} className="row row--between vital-history">
                  <span>
                    {formatDateTime(v.recordedAt)} · {v.heartRate ? `HR ${v.heartRate}` : ''}{' '}
                    {v.systolic ? `BP ${v.systolic}/${v.diastolic}` : ''}{' '}
                    {v.spo2 ? `SpO₂ ${v.spo2}%` : ''}
                    {v.status !== 'active' && (
                      <>
                        {' '}
                        <ClinicalStatusBadge status={v.status} />
                      </>
                    )}
                  </span>
                  {v.status === 'active' && canWrite && (
                    <Button variant="ghost" size="sm" onClick={() => setVoiding(v)}>
                      Entered in error
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {drawer && (
        <VitalsDrawer
          encounterId={encounter.id}
          onClose={() => setDrawer(false)}
          onSaved={() => {
            setDrawer(false);
            toast.show({ tone: 'success', title: 'Vitals recorded' });
            sets.reload();
            trend.reload();
          }}
        />
      )}
      <ActionDialog
        open={Boolean(voiding)}
        title="Mark these vitals as entered in error?"
        message="The set stays on record, marked as entered in error, and is excluded from trends. Record a new set with the right values."
        confirmLabel="Mark as entered in error"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setVoiding(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/clinical/vitals/${voiding.id}/void`, { reason });
          toast.show({ tone: 'success', title: 'Marked as entered in error' });
          setVoiding(null);
          sets.reload();
          trend.reload();
        }}
      />
    </ClinicalSection>
  );
}
