import { useState } from 'react';
import { CODING_SYSTEMS } from '@hospital-erp/shared';
import {
  Button,
  ErrorState,
  FormError,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import {
  ClinicalSection,
  DIAGNOSIS_RANK,
  DIAGNOSIS_TYPE,
  DiagnosisCard,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { useAuth } from '../auth/auth-context.js';
import { ActionDialog } from '../admin/common.jsx';

function DiagnosisForm({ initial, onSubmit, onCancel, submitLabel }) {
  const [text, setText] = useState(initial?.text ?? '');
  const [type, setType] = useState(initial?.type ?? 'provisional');
  const [rank, setRank] = useState(initial?.rank ?? 'secondary');
  const [system, setSystem] = useState(initial?.coding?.system ?? '');
  const [code, setCode] = useState(initial?.coding?.code ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (text.trim().length < 2) errs.text = 'Describe the diagnosis (at least 2 characters).';
    if (system && !code.trim()) errs.code = 'Enter the code, or clear the coding system.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        text: text.trim(),
        type,
        rank,
        ...(system ? { coding: { system, code: code.trim() } } : initial ? { coding: null } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : initial ? { notes: null } : {}),
      });
    } catch (err) {
      const d = err.details?.[0];
      if (d?.code === 'primary_exists')
        setErrors({
          rank: 'A primary diagnosis already exists for this visit — change that one first, or record this as secondary.',
        });
      else setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{error}</FormError>
      <TextField
        label="Diagnosis"
        required
        value={text}
        error={errors.text}
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Acute viral pharyngitis"
      />
      <div className="form-grid">
        <SelectField
          label="Certainty"
          value={type}
          onChange={(e) => setType(e.target.value)}
          options={Object.entries(DIAGNOSIS_TYPE).map(([value, label]) => ({ value, label }))}
        />
        <SelectField
          label="Rank"
          value={rank}
          error={errors.rank}
          onChange={(e) => setRank(e.target.value)}
          options={Object.entries(DIAGNOSIS_RANK).map(([value, label]) => ({ value, label }))}
        />
      </div>
      <details>
        <summary>Coded terminology (optional)</summary>
        <div className="form-grid" style={{ marginTop: 'var(--space-3)' }}>
          <SelectField
            label="Coding system"
            value={system}
            onChange={(e) => setSystem(e.target.value)}
            placeholder="None"
            options={CODING_SYSTEMS.map((s) => ({ value: s, label: s.toUpperCase() }))}
          />
          <TextField
            label="Code"
            value={code}
            error={errors.code}
            maxLength={30}
            disabled={!system}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
      </details>
      <TextAreaField
        label="Notes (optional)"
        rows={2}
        maxLength={1000}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <div className="row">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** Diagnoses: free text first, optional coding so a terminology service can be added later. One active primary per visit. */
export function DiagnosisTab({ encounter, editable, onChanged }) {
  const toast = useToast();
  const { user } = useAuth();
  const { data, loading, error, reload } = useApiGet(
    `/api/v1/encounters/${encounter.id}/diagnoses`,
  );
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [voiding, setVoiding] = useState(null);
  const items = data?.items ?? [];
  const changed = () => {
    reload();
    onChanged?.();
  };
  return (
    <ClinicalSection
      title="Diagnoses"
      description="Record what you concluded. A wrong entry is marked as entered in error, never deleted."
      actions={
        editable &&
        !adding && (
          <Button size="sm" onClick={() => setAdding(true)}>
            Add diagnosis
          </Button>
        )
      }
    >
      {adding && (
        <div className="panel">
          <h4 className="field__label">New diagnosis</h4>
          <DiagnosisForm
            submitLabel="Add diagnosis"
            onCancel={() => setAdding(false)}
            onSubmit={async (body) => {
              await api.post(`/api/v1/encounters/${encounter.id}/diagnoses`, body);
              toast.show({ tone: 'success', title: 'Diagnosis added' });
              setAdding(false);
              changed();
            }}
          />
        </div>
      )}
      {loading && !data ? (
        <Skeleton height="4rem" />
      ) : error ? (
        <ErrorState title="Could not load diagnoses" error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <p className="muted">No diagnosis recorded yet.</p>
      ) : (
        <ul className="list-plain">
          {items.map((d) =>
            editing === d.id ? (
              <li key={d.id} className="dxcard">
                <DiagnosisForm
                  initial={d}
                  submitLabel="Save changes"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body) => {
                    await api.patch(`/api/v1/clinical/diagnoses/${d.id}`, body);
                    toast.show({ tone: 'success', title: 'Diagnosis updated' });
                    setEditing(null);
                    changed();
                  }}
                />
              </li>
            ) : (
              <DiagnosisCard key={d.id} diagnosis={d}>
                {d.status === 'active' &&
                  d.provider.id === user?.id &&
                  (editable || encounter.permissions.diagnosisWrite) && (
                    <div className="row">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(d.id)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setVoiding(d)}>
                        Entered in error
                      </Button>
                    </div>
                  )}
              </DiagnosisCard>
            ),
          )}
        </ul>
      )}
      <ActionDialog
        open={Boolean(voiding)}
        title="Mark this diagnosis as entered in error?"
        message="It stays on record, clearly marked, and no longer counts as an active diagnosis."
        confirmLabel="Mark as entered in error"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setVoiding(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/clinical/diagnoses/${voiding.id}/void`, { reason });
          toast.show({ tone: 'success', title: 'Marked as entered in error' });
          setVoiding(null);
          changed();
        }}
      />
    </ClinicalSection>
  );
}
