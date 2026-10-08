import { useEffect, useId, useMemo, useState } from 'react';
import { DURATION_UNITS, MEDICATION_ROUTES } from '@hospital-erp/shared';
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
  ClinicalStatusBadge,
  ROUTE_LABEL,
  PrescriptionCard,
  PrescriptionPrintLink,
} from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { ActionDialog } from '../admin/common.jsx';

const FREQUENCIES = [
  'Once daily',
  'Twice daily',
  'Three times a day',
  'Four times a day',
  'At night',
  'Every 8 hours',
  'Every 12 hours',
  'As needed',
];
const blankItem = () => ({
  key: crypto.randomUUID(),
  medicationName: '',
  dosage: '',
  route: 'oral',
  frequency: '',
  durationValue: '',
  durationUnit: 'days',
  quantity: '',
  instructions: '',
});
const toLocal = (i) => ({
  key: i.id ?? crypto.randomUUID(),
  medicationName: i.medicationName,
  dosage: i.dosage,
  route: i.route,
  frequency: i.frequency,
  durationValue: i.duration?.value ? String(i.duration.value) : '',
  durationUnit: i.duration?.unit ?? 'days',
  quantity: i.quantity ? String(i.quantity) : '',
  instructions: i.instructions ?? '',
});
const toApi = (i) => ({
  medicationName: i.medicationName.trim(),
  dosage: i.dosage.trim(),
  route: i.route,
  frequency: i.frequency.trim(),
  ...(i.durationValue
    ? { duration: { value: Number(i.durationValue), unit: i.durationUnit } }
    : {}),
  ...(i.quantity ? { quantity: Number(i.quantity) } : {}),
  ...(i.instructions.trim() ? { instructions: i.instructions.trim() } : {}),
});

const withoutKey = (item) => ({ ...item, key: undefined });
/** A row the doctor has not started filling in. Blank rows are scaffolding: never validated, never saved. */
const isBlank = (i) =>
  !i.medicationName.trim() &&
  !i.dosage.trim() &&
  !i.frequency.trim() &&
  !i.durationValue &&
  !i.quantity &&
  !i.instructions.trim();

export function validateItems(items) {
  const errors = {};
  items.forEach((i, idx) => {
    if (isBlank(i)) return;
    const e = {};
    if (i.medicationName.trim().length < 2) e.medicationName = 'Medication name is required.';
    if (!i.dosage.trim()) e.dosage = 'Dosage is required.';
    if (!i.frequency.trim()) e.frequency = 'Frequency is required.';
    if (
      i.durationValue &&
      (!Number.isInteger(Number(i.durationValue)) ||
        Number(i.durationValue) < 1 ||
        Number(i.durationValue) > 365)
    )
      e.durationValue = '1–365.';
    if (i.quantity && (!Number.isInteger(Number(i.quantity)) || Number(i.quantity) < 1))
      e.quantity = 'Whole number.';
    if (Object.keys(e).length) errors[idx] = e;
  });
  return errors;
}

function ItemEditor({ item, index, errors = {}, onChange, onRemove, disabled }) {
  const set = (k) => (e) => onChange({ ...item, [k]: e.target.value });
  return (
    <li className="rxitem">
      <div className="row row--between">
        <strong>Medication {index + 1}</strong>
        {!disabled && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRemove}
            aria-label={`Remove medication ${index + 1}`}
          >
            Remove
          </Button>
        )}
      </div>
      <TextField
        label="Medication"
        required
        value={item.medicationName}
        error={errors.medicationName}
        maxLength={150}
        disabled={disabled}
        onChange={set('medicationName')}
        placeholder="Name and strength, e.g. Paracetamol 500 mg tablet"
      />
      <div className="form-grid">
        <TextField
          label="Dosage"
          required
          value={item.dosage}
          error={errors.dosage}
          maxLength={60}
          disabled={disabled}
          onChange={set('dosage')}
          placeholder="e.g. 1 tablet"
        />
        <SelectField
          label="Route"
          value={item.route}
          disabled={disabled}
          onChange={set('route')}
          options={MEDICATION_ROUTES.map((r) => ({ value: r, label: ROUTE_LABEL[r] }))}
        />
        <FrequencyField
          value={item.frequency}
          error={errors.frequency}
          disabled={disabled}
          onChange={(v) => onChange({ ...item, frequency: v })}
        />
      </div>
      <div className="form-grid">
        <TextField
          label="Duration"
          inputMode="numeric"
          value={item.durationValue}
          error={errors.durationValue}
          disabled={disabled}
          onChange={set('durationValue')}
        />
        <SelectField
          label="Duration unit"
          value={item.durationUnit}
          disabled={disabled}
          onChange={set('durationUnit')}
          options={DURATION_UNITS.map((u) => ({ value: u, label: u }))}
        />
        <TextField
          label="Quantity"
          inputMode="numeric"
          value={item.quantity}
          error={errors.quantity}
          disabled={disabled}
          onChange={set('quantity')}
        />
      </div>
      <TextField
        label="Instructions"
        value={item.instructions}
        maxLength={300}
        disabled={disabled}
        onChange={set('instructions')}
        placeholder="e.g. After food"
      />
    </li>
  );
}

function FrequencyField({ value, error, disabled, onChange }) {
  const listId = `freq-${useId()}`;
  return (
    <>
      <TextField
        label="Frequency"
        required
        value={value}
        error={error}
        maxLength={60}
        disabled={disabled}
        list={listId}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. Twice daily"
      />
      <datalist id={listId}>
        {FREQUENCIES.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
    </>
  );
}

function PrescriptionSummary({ rx, canCancel, onCancel }) {
  return (
    <PrescriptionCard prescription={rx}>
      <div className="row">
        {rx.status === 'issued' && <PrescriptionPrintLink id={rx.id} />}
        {rx.status === 'issued' && canCancel && (
          <Button size="sm" variant="ghost" onClick={() => onCancel(rx)}>
            Cancel prescription
          </Button>
        )}
      </div>
    </PrescriptionCard>
  );
}

/**
 * Prescription FOUNDATION: what was prescribed — nothing about stock or dispensing. A draft is edited here and saved with its
 * revision (a stale save is refused); issuing freezes it; an issued prescription can only be cancelled, with a reason.
 */
export function PrescriptionTab({ encounter, editable, onDirtyChange, onChanged }) {
  const toast = useToast();
  const { data, loading, error, reload } = useApiGet(
    `/api/v1/encounters/${encounter.id}/prescriptions`,
  );
  const list = useMemo(() => data?.items ?? [], [data]);
  const draft = list.find((r) => r.status === 'draft');
  const others = list.filter((r) => r.status !== 'draft');
  const [items, setItems] = useState([]);
  const [notes, setNotes] = useState('');
  const [loadedId, setLoadedId] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  // Load the server's draft into the editor once per (draft id, revision).
  const stamp = draft ? `${draft.id}:${draft.revision}` : null;
  useEffect(() => {
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems(draft.items.length ? draft.items.map(toLocal) : [blankItem()]);
    setNotes(draft.notes ?? '');
    setLoadedId(stamp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const filled = items.filter((i) => !isBlank(i));
  const dirty =
    Boolean(draft) &&
    loadedId === stamp &&
    (JSON.stringify(filled.map(withoutKey)) !==
      JSON.stringify(draft.items.map(toLocal).map(withoutKey)) ||
      notes !== (draft.notes ?? ''));
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const create = async () => {
    setBusy('create');
    setFormError(null);
    try {
      const { data: rx } = await api.post(`/api/v1/encounters/${encounter.id}/prescriptions`, {});
      setLoadedId(`${rx.id}:${rx.revision}`);
      reload();
    } catch (err) {
      setFormError(err.message);
      if (err.details?.[0]?.code === 'draft_exists') reload();
    } finally {
      setBusy(null);
    }
  };

  const saveDraft = async () => {
    const errs = validateItems(items);
    setErrors(errs);
    if (Object.keys(errs).length) return null;
    setBusy('save');
    setFormError(null);
    try {
      const { data: rx } = await api.patch(`/api/v1/clinical/prescriptions/${draft.id}`, {
        revision: draft.revision,
        items: filled.map(toApi),
        notes: notes.trim(),
      });
      reload();
      return rx;
    } catch (err) {
      setFormError(
        err.details?.[0]?.code === 'stale_revision'
          ? 'This prescription was changed elsewhere. Reload to see the latest version before saving.'
          : err.message,
      );
      return null;
    } finally {
      setBusy(null);
    }
  };

  const issue = async () => {
    setBusy('issue');
    try {
      let rx = draft;
      if (dirty) {
        rx = await saveDraft();
        if (!rx) return;
      }
      await api.post(`/api/v1/clinical/prescriptions/${rx.id}/issue`, { revision: rx.revision });
      toast.show({ tone: 'success', title: 'Prescription issued' });
      setConfirm(null);
      reload();
      onChanged?.();
    } catch (err) {
      setConfirm(null);
      setFormError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const canWrite = editable && encounter.permissions.prescriptionWrite;
  return (
    <ClinicalSection
      title="Prescription"
      description="Medications for the patient to take. Issue it when it is final."
    >
      <FormError>{formError}</FormError>
      {loading && !data ? (
        <Skeleton height="6rem" />
      ) : error ? (
        <ErrorState title="Could not load prescriptions" error={error} onRetry={reload} />
      ) : (
        <>
          {draft ? (
            <div className="stack">
              <div className="row row--between">
                <h4 className="field__label">
                  Draft <span className="mono">{draft.number}</span>
                </h4>
                <ClinicalStatusBadge status="draft" />
              </div>
              <ol className="list-plain">
                {items.map((it, idx) => (
                  <ItemEditor
                    key={it.key}
                    item={it}
                    index={idx}
                    errors={errors[idx]}
                    disabled={!canWrite}
                    onChange={(next) =>
                      setItems((arr) => arr.map((x, i) => (i === idx ? next : x)))
                    }
                    onRemove={() => setItems((arr) => arr.filter((_, i) => i !== idx))}
                  />
                ))}
              </ol>
              {canWrite && items.length < 30 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setItems((arr) => [...arr, blankItem()])}
                >
                  + Add medication
                </Button>
              )}
              <TextAreaField
                label="Notes for the patient or pharmacist (optional)"
                rows={2}
                maxLength={1000}
                disabled={!canWrite}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              {canWrite && (
                <div className="row">
                  <Button
                    variant="secondary"
                    onClick={saveDraft}
                    loading={busy === 'save'}
                    disabled={!dirty}
                  >
                    Save draft
                  </Button>
                  <Button
                    onClick={() =>
                      validateItems(items) && Object.keys(validateItems(items)).length
                        ? setErrors(validateItems(items))
                        : setConfirm('issue')
                    }
                    disabled={filled.length === 0}
                    loading={busy === 'issue'}
                  >
                    Issue prescription
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirm('discard')}>
                    Discard draft
                  </Button>
                  {dirty && <span className="save-state save-state--dirty">Unsaved changes</span>}
                </div>
              )}
            </div>
          ) : canWrite ? (
            <div className="row">
              <Button onClick={create} loading={busy === 'create'}>
                Start a prescription
              </Button>
            </div>
          ) : (
            list.length === 0 && <p className="muted">No prescription for this visit.</p>
          )}
          {others.length > 0 && (
            <ul className="list-plain">
              {others.map((rx) => (
                <PrescriptionSummary
                  key={rx.id}
                  rx={rx}
                  canCancel={
                    canWrite ||
                    (encounter.permissions.prescriptionWrite && encounter.status === 'completed')
                  }
                  onCancel={setCancelling}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <ActionDialog
        open={confirm === 'issue'}
        title="Issue this prescription?"
        message="Once issued it cannot be edited — it can only be cancelled with a reason. Check the medications, doses and frequencies."
        confirmLabel="Issue prescription"
        tone="primary"
        onClose={() => setConfirm(null)}
        onConfirm={issue}
      />
      <ActionDialog
        open={confirm === 'discard'}
        title="Discard this draft?"
        message="The draft prescription is cancelled. You can start a new one."
        confirmLabel="Discard draft"
        tone="danger"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          await api.post(`/api/v1/clinical/prescriptions/${draft.id}/cancel`, {});
          setConfirm(null);
          setItems([]);
          reload();
        }}
      />
      <ActionDialog
        open={Boolean(cancelling)}
        title="Cancel this prescription?"
        message="The prescription stays on record as cancelled. Say why — for example it was written for the wrong patient."
        confirmLabel="Cancel prescription"
        tone="danger"
        askReason
        reasonRequired
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await api.post(`/api/v1/clinical/prescriptions/${cancelling.id}/cancel`, { reason });
          toast.show({ tone: 'success', title: 'Prescription cancelled' });
          setCancelling(null);
          reload();
        }}
      />
    </ClinicalSection>
  );
}
