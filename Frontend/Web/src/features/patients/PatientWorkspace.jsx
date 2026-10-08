import { useState } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { PATIENT_STATUS_TRANSITIONS } from '@hospital-erp/shared';
import {
  Badge,
  Button,
  ErrorState,
  FormError,
  Modal,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { useAuth } from '../auth/auth-context.js';
import { PatientStatusBadge, STATUS_LABEL, ageText, genderLabel } from './common.jsx';

/** Statuses the caller may move this patient to, from the shared transition table + their capabilities. */
function allowedTargets(patient) {
  const targets = PATIENT_STATUS_TRANSITIONS[patient.status] ?? {};
  return Object.entries(targets)
    .filter(([, permission]) =>
      permission === 'patient.archive'
        ? patient.capabilities.canArchive
        : patient.capabilities.canUpdate,
    )
    .map(([status, permission]) => ({ status, elevated: permission === 'patient.archive' }));
}

function StatusDialog({ patient, open, onClose, onChanged }) {
  const toast = useToast();
  const targets = allowedTargets(patient);
  const [to, setTo] = useState(targets[0]?.status ?? '');
  const [reason, setReason] = useState('');
  const [deceasedAt, setDeceasedAt] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const target = targets.find((t) => t.status === to);
  const needsReason = Boolean(target?.elevated);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (needsReason && reason.trim().length < 5)
      return setError('A reason is required (at least 5 characters).');
    if (to === 'deceased' && !deceasedAt) return setError('Enter the date of death.');
    setBusy(true);
    try {
      await api.post(`/api/v1/patients/${patient.id}/status`, {
        status: to,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(to === 'deceased' ? { deceasedAt } : {}),
      });
      toast.show({ tone: 'success', title: `Status changed to ${STATUS_LABEL[to].toLowerCase()}` });
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Change status">
      {targets.length === 0 ? (
        <p>Your access does not allow changing this patient’s status.</p>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <FormError>{error}</FormError>
          <p>
            Current status: <PatientStatusBadge status={patient.status} />. Records are never
            deleted — a status controls how the record can be used.
          </p>
          <SelectField
            label="New status"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            options={targets.map((t) => ({
              value: t.status,
              label: `${STATUS_LABEL[t.status]}${t.elevated ? ' (restricted)' : ''}`,
            }))}
          />
          {to === 'deceased' && (
            <TextField
              label="Date of death"
              type="date"
              required
              value={deceasedAt}
              onChange={(e) => setDeceasedAt(e.target.value)}
            />
          )}
          <TextAreaField
            label={needsReason ? 'Reason' : 'Reason (optional)'}
            required={needsReason}
            hint="Recorded in the audit log."
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="modal__actions">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} variant={to === 'archived' ? 'danger' : 'primary'}>
              Change status
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function PortalDialog({ patient, open, onClose, onLinked }) {
  const [email, setEmail] = useState(patient.contact.email ?? '');
  const [issued, setIssued] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post(
        `/api/v1/patients/${patient.id}/portal-account`,
        email.trim() ? { email: email.trim() } : {},
      );
      setIssued(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={issued ? onLinked : onClose} title="Patient login">
      {issued ? (
        <div className="stack">
          <p>
            Give this one-time password to the patient for <strong>{issued.email}</strong>. It is
            shown <strong>only now</strong>; the patient must choose a new password at first
            sign-in.
          </p>
          <p className="secret" data-testid="temporary-password">
            {issued.temporaryPassword}
          </p>
          <div className="modal__actions">
            <Button onClick={onLinked}>I have saved it</Button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <FormError>{error}</FormError>
          <p>
            Creates the patient’s own login for the mobile app. They will only ever see their own
            record.
          </p>
          <TextField
            label="Login e-mail"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div className="modal__actions">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create login
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** /patients/:id — the patient workspace: identity header, quick actions and tabs. Future modules add tabs here. */
export function PatientWorkspace() {
  const { id } = useParams();
  const { can } = useAuth();
  const [version, setVersion] = useState(0);
  const { data, loading, error, reload } = useApiGet(`/api/v1/patients/${id}`, { v: version });
  const [override, setOverride] = useState(null); // locally updated copy after an edit (avoids re-reading — and re-auditing — the record)
  const [statusOpen, setStatusOpen] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const patient = override && override.id === data?.id ? override : data;

  if (loading && !patient) return <Skeleton height="14rem" />;
  if (error)
    return (
      <div className="stack">
        <ErrorState
          title={error.status === 404 ? 'Patient not found' : 'Could not load the patient'}
          error={error}
          onRetry={reload}
        />
        <Link to="/patients">Back to patients</Link>
      </div>
    );
  if (!patient) return null;

  const cap = patient.capabilities;
  const refresh = () => {
    setOverride(null);
    setVersion((v) => v + 1);
  };
  const setPatient = (next) =>
    setOverride((cur) => (typeof next === 'function' ? next(cur ?? patient) : next));
  const tabs = [
    { to: '', label: 'Overview', end: true },
    { to: 'personal', label: 'Personal information' },
    { to: 'contacts', label: 'Contacts & IDs' },
    ...(cap.canReadDocuments ? [{ to: 'documents', label: 'Documents' }] : []),
    { to: 'medical', label: 'Medical information' },
    { to: 'timeline', label: 'Timeline' },
    ...(can('audit.read') ? [{ to: 'audit', label: 'Access & audit' }] : []),
  ];

  return (
    <div className="stack">
      <p>
        <Link to="/patients">← All patients</Link>
      </p>
      <header className="patient-header">
        <div className="patient-header__id">
          <h1 className="patient-header__name">{patient.displayName}</h1>
          <div className="patient-header__meta">
            <span>
              MRN: <span className="mono">{patient.mrn}</span>
            </span>
            <span>
              {genderLabel(patient.gender)} · {ageText(patient)}
            </span>
            <span>
              Mobile: <span className="mono">{patient.contact.mobileMasked ?? '—'}</span>
            </span>
            <PatientStatusBadge status={patient.status} />
            {patient.portalLinked && <Badge tone="info">Has app login</Badge>}
          </div>
          {patient.status === 'merged' && (
            <p className="banner banner--warning" role="note">
              This record was merged into another patient and is read-only.{' '}
              {patient.mergedInto ? (
                <Link to={`/patients/${patient.mergedInto.id}`}>Open {patient.mergedInto.mrn}</Link>
              ) : null}
            </p>
          )}
          {patient.status === 'archived' && (
            <p className="banner banner--warning" role="note">
              Archived{patient.archiveReason ? `: ${patient.archiveReason}` : ''}. Restore the
              record to change it.
            </p>
          )}
          {patient.status === 'deceased' && patient.deceasedAt && (
            <p className="banner" role="note">
              Deceased on {patient.deceasedAt}.
            </p>
          )}
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
          {cap.canUpdate && (
            <Link className="btn btn--primary" to="edit">
              Edit
            </Link>
          )}
          {allowedTargets(patient).length > 0 && (
            <Button variant="secondary" onClick={() => setStatusOpen(true)}>
              Change status
            </Button>
          )}
          {patient.status === 'active' && can('appointment.create') && (
            <Link className="btn btn--secondary" to={`/appointments/new?patientId=${patient.id}`}>
              Book appointment
            </Link>
          )}
          {can('encounter.read') && (
            <Link className="btn btn--secondary" to={`/clinical/patients/${patient.id}`}>
              Clinical history
            </Link>
          )}
          {cap.canMerge && (
            <Link className="btn btn--secondary" to="merge">
              Merge duplicate
            </Link>
          )}
          {cap.canLinkPortal && (
            <Button variant="secondary" onClick={() => setPortalOpen(true)}>
              Create app login
            </Button>
          )}
        </div>
      </header>

      <nav aria-label="Patient sections">
        <ul className="tabs">
          {tabs.map((t) => (
            <li key={t.to || 'overview'}>
              <NavLink to={t.to} end={t.end ?? false}>
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <Outlet context={{ patient, setPatient, refresh }} />

      <StatusDialog
        key={`${patient.status}-${statusOpen}`}
        patient={patient}
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        onChanged={() => {
          setStatusOpen(false);
          refresh();
        }}
      />
      <PortalDialog
        key={`portal-${portalOpen}`}
        patient={patient}
        open={portalOpen}
        onClose={() => setPortalOpen(false)}
        onLinked={() => {
          setPortalOpen(false);
          refresh();
        }}
      />
    </div>
  );
}
