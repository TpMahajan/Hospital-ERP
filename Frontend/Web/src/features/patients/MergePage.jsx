import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Button,
  Card,
  CheckboxField,
  DataTable,
  FormError,
  PageHeader,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { useDebounced } from '../../lib/useDebounced.js';
import { PatientStatusBadge, ageText, usePatient } from './common.jsx';

const FIELD_LABEL = {
  'name.middle': 'Middle name',
  'name.preferred': 'Preferred name',
  bloodGroup: 'Blood group',
  'contact.alternatePhone': 'Alternate phone',
  'contact.email': 'E-mail',
  'contact.address': 'Address',
};

function Summary({ title, p, tone }) {
  return (
    <div className={`compare__col${tone === 'survivor' ? ' compare__col--new' : ''}`}>
      <h3>{title}</h3>
      <dl className="kv">
        <dt>MRN</dt>
        <dd className="mono">{p.mrn}</dd>
        <dt>Name</dt>
        <dd>{p.displayName}</dd>
        <dt>Date of birth</dt>
        <dd>
          {p.dateOfBirth ?? 'Unknown'} · {ageText(p)}
        </dd>
        <dt>Mobile</dt>
        <dd className="mono">{p.mobileMasked ?? '—'}</dd>
        <dt>Status</dt>
        <dd>
          <PatientStatusBadge status={p.status} />
        </dd>
        <dt>Identifiers</dt>
        <dd>{p.identifierTypes.length ? p.identifierTypes.join(', ') : '—'}</dd>
        <dt>Contacts</dt>
        <dd>{p.contactCount}</dd>
        <dt>App login</dt>
        <dd>{p.hasPortalLogin ? 'Yes' : 'No'}</dd>
      </dl>
    </div>
  );
}

/**
 * /patients/:id/merge — controlled merge. This page's patient is the SURVIVING record; pick the duplicate, review
 * what will move, then confirm with a reason and by typing the duplicate's MRN. Nothing is ever deleted.
 */
export function MergePage() {
  const { patient: survivor, refresh } = usePatient();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [dupId, setDupId] = useState(params.get('duplicate') ?? '');
  const [q, setQ] = useState('');
  const search = useDebounced(q, 300);
  const [preview, setPreview] = useState(null);
  const [fill, setFill] = useState([]);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const candidates = useApiGet(
    '/api/v1/patients',
    { q: search, limit: 8 },
    { enabled: !dupId && search.length >= 2 },
  );

  if (!survivor.capabilities.canMerge) {
    return (
      <Card title="Merge duplicate">
        <p>
          Your access does not allow merging this record
          {['merged', 'archived', 'deceased'].includes(survivor.status)
            ? ` (it is ${survivor.status})`
            : ''}
          .
        </p>
      </Card>
    );
  }

  const review = async (id) => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post(`/api/v1/patients/${survivor.id}/merge/preview`, {
        duplicatePatientId: id,
      });
      setPreview(data);
      setDupId(id);
      setFill(data.fillable);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const doMerge = async (e) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 10) return setError('Explain the merge (at least 10 characters).');
    if (confirm.trim().toUpperCase() !== preview.duplicate.mrn.toUpperCase())
      return setError('Type the duplicate record’s MRN exactly to confirm.');
    setBusy(true);
    try {
      await api.post(`/api/v1/patients/${survivor.id}/merge`, {
        duplicatePatientId: dupId,
        reason: reason.trim(),
        confirmMrn: confirm.trim(),
        fillFields: fill,
      });
      toast.show({
        tone: 'success',
        title: 'Patients merged',
        message: `${preview.duplicate.mrn} → ${survivor.mrn}`,
      });
      refresh();
      navigate(`/patients/${survivor.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  if (!preview) {
    const rows = (candidates.data ?? []).filter(
      (p) => p.id !== survivor.id && ['active', 'inactive'].includes(p.status),
    );
    return (
      <div className="stack">
        <PageHeader
          title="Merge a duplicate into this record"
          description={`Surviving record: ${survivor.displayName} (${survivor.mrn}). Find the duplicate to merge into it.`}
        />
        <FormError>{error}</FormError>
        {dupId ? (
          busy ? (
            <Skeleton height="6rem" />
          ) : (
            <Button onClick={() => review(dupId)}>Review the merge</Button>
          )
        ) : (
          <>
            <TextField
              label="Find the duplicate"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Name, MRN or mobile"
            />
            {search.length >= 2 && (
              <DataTable
                caption="Possible duplicates"
                columns={[
                  {
                    key: 'mrn',
                    header: 'MRN',
                    render: (p) => <span className="mono">{p.mrn}</span>,
                  },
                  {
                    key: 'name',
                    header: 'Patient',
                    render: (p) => `${p.displayName} · ${ageText(p)}`,
                  },
                  {
                    key: 'mobile',
                    header: 'Mobile',
                    render: (p) => <span className="mono">{p.mobileMasked ?? '—'}</span>,
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (p) => <PatientStatusBadge status={p.status} />,
                  },
                  {
                    key: 'pick',
                    header: <span className="visually-hidden">Choose</span>,
                    render: (p) => (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => review(p.id)}
                        loading={busy}
                      >
                        Review merge
                      </Button>
                    ),
                  },
                ]}
                rows={rows}
                loading={candidates.loading}
                error={candidates.error}
                onRetry={candidates.reload}
                emptyTitle="No matching patients"
              />
            )}
          </>
        )}
        <Link to={`/patients/${survivor.id}`}>Cancel</Link>
      </div>
    );
  }

  return (
    <form className="stack" onSubmit={doMerge} noValidate>
      <PageHeader title="Review and confirm the merge" description="Nothing has changed yet." />
      <div className="compare">
        <Summary title="Surviving record (kept)" p={preview.survivor} tone="survivor" />
        <Summary title="Duplicate (will be marked merged)" p={preview.duplicate} />
      </div>
      {preview.conflicts.length > 0 && (
        <p className="banner banner--warning" role="note">
          These details differ — the <strong>surviving record’s</strong> values are kept:{' '}
          {preview.conflicts.map((c) => c.label).join(', ')}.
        </p>
      )}
      {preview.fillable.length > 0 && (
        <Card title="Copy missing details from the duplicate">
          <div className="stack">
            {preview.fillable.map((f) => (
              <CheckboxField
                key={f}
                label={FIELD_LABEL[f] ?? f}
                checked={fill.includes(f)}
                onChange={() =>
                  setFill((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]))
                }
              />
            ))}
          </div>
        </Card>
      )}
      <Card title="What will move to the surviving record">
        <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
          <li>{preview.willMove.identifiers} identifier(s)</li>
          <li>{preview.willMove.contacts} contact(s)</li>
          <li>{preview.willMove.facilityAssociations} facility association(s)</li>
          <li>{preview.willMove.documents} document(s)</li>
          <li>{preview.willMove.timelineEvents} timeline event(s)</li>
          {preview.willMove.portalLogin && <li>The patient’s app login</li>}
        </ul>
        <ul className="field__hint" style={{ paddingLeft: 'var(--space-4)' }}>
          {preview.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </Card>
      <FormError>{error}</FormError>
      <TextAreaField
        label="Reason for the merge"
        required
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        hint="Recorded permanently with the merge."
      />
      <TextField
        label={`Type ${preview.duplicate.mrn} to confirm`}
        required
        autoComplete="off"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
      />
      <div className="modal__actions" style={{ justifyContent: 'flex-start' }}>
        <Button variant="secondary" onClick={() => setPreview(null)} disabled={busy}>
          Back
        </Button>
        <Button type="submit" variant="danger" loading={busy}>
          Merge patients
        </Button>
      </div>
    </form>
  );
}
