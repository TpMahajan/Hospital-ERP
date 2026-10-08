import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  FormError,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { usePatient } from './common.jsx';

const SEVERITY = ['mild', 'moderate', 'severe', 'unknown'].map((v) => ({ value: v, label: v }));
const ALERT_SEVERITY = ['info', 'warning', 'critical'].map((v) => ({ value: v, label: v }));

function MedicalEditor({ patient, initial, onSaved, onCancel }) {
  const toast = useToast();
  const [allergies, setAllergies] = useState(
    initial.allergies.map((a) => ({
      substance: a.substance,
      reaction: a.reaction ?? '',
      severity: a.severity,
      status: a.status,
    })),
  );
  const [alerts, setAlerts] = useState(
    initial.alerts.map((a) => ({ text: a.text, severity: a.severity })),
  );
  const [conditions, setConditions] = useState(initial.conditions.map((c) => ({ text: c.text })));
  const [notes, setNotes] = useState(initial.emergencyNotes ?? '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const upd = (set) => (i, patch) =>
    set((rows) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const del = (set) => (i) => set((rows) => rows.filter((_, idx) => idx !== i));

  const save = async () => {
    setError(null);
    if (
      allergies.some((a) => !a.substance.trim()) ||
      alerts.some((a) => !a.text.trim()) ||
      conditions.some((c) => !c.text.trim())
    ) {
      return setError('Fill in or remove the empty rows.');
    }
    setBusy(true);
    try {
      const { data } = await api.put(`/api/v1/patients/${patient.id}/medical-profile`, {
        allergies: allergies.map((a) => ({
          substance: a.substance.trim(),
          reaction: a.reaction.trim() || null,
          severity: a.severity,
          status: a.status,
        })),
        alerts: alerts.map((a) => ({ text: a.text.trim(), severity: a.severity })),
        conditions: conditions.map((c) => ({ text: c.text.trim() })),
        emergencyNotes: notes.trim() || null,
      });
      toast.show({ tone: 'success', title: 'Medical information saved' });
      onSaved(data);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <FormError>{error}</FormError>
      <fieldset className="fieldset">
        <legend>Allergies</legend>
        <div className="stack">
          {allergies.map((a, i) => (
            <div key={i} className="form-grid">
              <TextField
                label="Substance"
                value={a.substance}
                onChange={(e) => upd(setAllergies)(i, { substance: e.target.value })}
              />
              <TextField
                label="Reaction"
                value={a.reaction}
                onChange={(e) => upd(setAllergies)(i, { reaction: e.target.value })}
              />
              <SelectField
                label="Severity"
                options={SEVERITY}
                value={a.severity}
                onChange={(e) => upd(setAllergies)(i, { severity: e.target.value })}
              />
              <div style={{ alignSelf: 'end' }}>
                <Button variant="ghost" onClick={() => del(setAllergies)(i)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {allergies.length < 30 && (
            <div>
              <Button
                variant="secondary"
                onClick={() =>
                  setAllergies((r) => [
                    ...r,
                    { substance: '', reaction: '', severity: 'unknown', status: 'active' },
                  ])
                }
              >
                Add allergy
              </Button>
            </div>
          )}
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Alerts</legend>
        <div className="stack">
          {alerts.map((a, i) => (
            <div key={i} className="form-grid">
              <TextField
                label="Alert"
                value={a.text}
                onChange={(e) => upd(setAlerts)(i, { text: e.target.value })}
              />
              <SelectField
                label="Level"
                options={ALERT_SEVERITY}
                value={a.severity}
                onChange={(e) => upd(setAlerts)(i, { severity: e.target.value })}
              />
              <div style={{ alignSelf: 'end' }}>
                <Button variant="ghost" onClick={() => del(setAlerts)(i)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {alerts.length < 20 && (
            <div>
              <Button
                variant="secondary"
                onClick={() => setAlerts((r) => [...r, { text: '', severity: 'info' }])}
              >
                Add alert
              </Button>
            </div>
          )}
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Chronic-condition summary</legend>
        <div className="stack">
          {conditions.map((c, i) => (
            <div key={i} className="form-grid">
              <TextField
                label="Condition"
                value={c.text}
                onChange={(e) => upd(setConditions)(i, { text: e.target.value })}
              />
              <div style={{ alignSelf: 'end' }}>
                <Button variant="ghost" onClick={() => del(setConditions)(i)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {conditions.length < 30 && (
            <div>
              <Button
                variant="secondary"
                onClick={() => setConditions((r) => [...r, { text: '' }])}
              >
                Add condition
              </Button>
            </div>
          )}
        </div>
      </fieldset>
      <TextAreaField
        label="Emergency medical information"
        maxLength={1000}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={save} loading={busy}>
          Save medical information
        </Button>
      </div>
    </div>
  );
}

/** Patient-level medical information only. Encounter notes, diagnoses and prescriptions belong to the clinical (EMR) module. */
export function MedicalTab() {
  const { patient } = usePatient();
  const med = useApiGet(`/api/v1/patients/${patient.id}/medical-profile`);
  const [editing, setEditing] = useState(false);

  if (med.loading) return <Skeleton height="8rem" />;
  if (med.error) return <ErrorState error={med.error} onRetry={med.reload} />;
  const m = med.data;
  return (
    <Card title="Medical information">
      <div className="stack">
        <p className="banner" role="note">
          Patient-level information recorded at registration or reported by the patient. Clinical
          documentation (encounters, diagnoses, prescriptions) is kept separately in the clinical
          record.
        </p>
        {editing ? (
          <MedicalEditor
            patient={patient}
            initial={m}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              med.reload();
            }}
          />
        ) : (
          <>
            <section>
              <h3>Allergies</h3>
              {m.allergies.length ? (
                <ul>
                  {m.allergies.map((a) => (
                    <li key={a.id}>
                      {a.substance}
                      {a.reaction ? ` — ${a.reaction}` : ''}{' '}
                      <Badge tone={a.severity === 'severe' ? 'danger' : 'neutral'}>
                        {a.severity}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field__hint">None recorded.</p>
              )}
            </section>
            <section>
              <h3>Alerts</h3>
              {m.alerts.length ? (
                <ul>
                  {m.alerts.map((a) => (
                    <li key={a.id}>
                      {a.text}{' '}
                      <Badge
                        tone={
                          a.severity === 'critical'
                            ? 'danger'
                            : a.severity === 'warning'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {a.severity}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="field__hint">None recorded.</p>
              )}
            </section>
            <section>
              <h3>Chronic conditions</h3>
              {m.conditions.length ? (
                <ul>
                  {m.conditions.map((c) => (
                    <li key={c.id}>{c.text}</li>
                  ))}
                </ul>
              ) : (
                <p className="field__hint">None recorded.</p>
              )}
            </section>
            <section>
              <h3>Emergency medical information</h3>
              <p>{m.emergencyNotes ?? <span className="field__hint">None recorded.</span>}</p>
            </section>
            {patient.capabilities.canUpdate && (
              <div>
                <Button onClick={() => setEditing(true)}>Edit medical information</Button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
