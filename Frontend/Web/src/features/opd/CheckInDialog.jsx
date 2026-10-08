import { useState } from 'react';
import {
  Button,
  FormError,
  Modal,
  SelectField,
  TextField,
} from '../../design-system/components/index.js';
import { PRIORITY, PriorityBadge, QueueToken } from '../../design-system/clinical/index.js';
import { api } from '../../lib/apiClient.js';
import { whenText } from '../appointments/common.jsx';

export const PAYER_KINDS = [
  { value: 'self', label: 'Self-pay' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'corporate', label: 'Corporate' },
  { value: 'other', label: 'Other' },
];

/**
 * Check a patient in for an appointment: choose priority and payer, confirm, and see the queue token that was issued.
 * The token is shown large because the receptionist reads it out (or hands it over) — it is the visit's identity in the OPD.
 */
function Body({ appointment, onClose, onDone }) {
  const [priority, setPriority] = useState('routine');
  const [reason, setReason] = useState(appointment.reason ?? '');
  const [payer, setPayer] = useState('self');
  const [payerRef, setPayerRef] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/v1/appointments/${appointment.id}/check-in`, {
        priority,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        payer: { kind: payer, ...(payerRef.trim() ? { reference: payerRef.trim() } : {}) },
      });
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (result)
    return (
      <div className="stack" style={{ textAlign: 'center' }}>
        <p>
          <strong>{appointment.patient.displayName}</strong> is checked in.
        </p>
        <div>
          <QueueToken size="lg" label={result.queue.tokenLabel} tone="success" />
        </div>
        <p className="muted">
          The patient is now in the queue for {appointment.provider.displayName}.{' '}
          <PriorityBadge priority={priority} />
        </p>
        <div className="modal__actions">
          <Button onClick={() => onDone(result)}>Done</Button>
        </div>
      </div>
    );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <FormError>{error}</FormError>
      <p>
        <strong>{appointment.patient.displayName}</strong> ·{' '}
        <span className="mono">{appointment.patient.mrn}</span>
        <br />
        <span className="muted">
          {whenText(appointment)} · {appointment.provider.displayName}
        </span>
      </p>
      <SelectField
        label="Priority"
        value={priority}
        onChange={(e) => setPriority(e.target.value)}
        hint="Urgent and emergency patients are served ahead of routine ones."
        options={Object.entries(PRIORITY).map(([value, def]) => ({ value, label: def.label }))}
      />
      <TextField
        label="Reason for visit"
        value={reason}
        maxLength={300}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="form-grid">
        <SelectField
          label="Payer"
          value={payer}
          onChange={(e) => setPayer(e.target.value)}
          options={PAYER_KINDS}
        />
        {payer !== 'self' && (
          <TextField
            label="Policy / reference"
            value={payerRef}
            maxLength={80}
            onChange={(e) => setPayerRef(e.target.value)}
          />
        )}
      </div>
      <div className="modal__actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          Check in &amp; issue token
        </Button>
      </div>
    </form>
  );
}

export function CheckInDialog({ appointment, onClose, onDone }) {
  return (
    <Modal open={Boolean(appointment)} onClose={onClose} title="Check in patient">
      {appointment && (
        <Body key={appointment.id} appointment={appointment} onClose={onClose} onDone={onDone} />
      )}
    </Modal>
  );
}
