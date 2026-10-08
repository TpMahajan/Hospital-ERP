import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, FormError, TextAreaField } from '../../design-system/components/index.js';
import { PatientStatusBadge, ageText } from './common.jsx';

const LEVEL_TONE = { strong: 'danger', possible: 'warning', weak: 'neutral' };
const REASON_LABEL = {
  mobile_match: 'Same mobile number',
  email_match: 'Same e-mail address',
  dob_match: 'Same date of birth',
  dob_partial_match: 'Date of birth nearly the same (same year / day-month swapped)',
  dob_year_match: 'Same birth year',
  name_match: 'Same name',
  name_similar: 'Very similar name',
  name_resembles: 'Resembling name',
  address_match: 'Same address',
  identifier_match: 'Shared identifier (e.g. insurance)',
};

/**
 * "New patient VS potential existing patient". Shows only authorized, masked fields. Nothing is merged automatically:
 * the reviewer chooses to continue (with a reason for strong matches), open the existing record, cancel, or — when
 * permitted — register and start the merge workflow.
 */
export function DuplicateReview({ draft, result, canMerge, onContinue, onOpenExisting, onCancel }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const conflicts = result.identifierConflicts ?? [];
  const strong = result.highestLevel === 'strong';
  const blocked = conflicts.length > 0;

  const proceed = async (thenMerge) => {
    if (strong && reason.trim().length < 5) {
      setError('Explain why this is a different person (at least 5 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onContinue(
        { acknowledged: true, ...(reason.trim() ? { reason: reason.trim() } : {}) },
        thenMerge,
      );
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div role="alert" className="banner banner--warning">
        <strong>Possible duplicate patient{result.candidates.length === 1 ? '' : 's'}.</strong>{' '}
        Please review before registering — registering the same person twice splits their history.
      </div>

      {blocked && (
        <div role="alert" className="form-error">
          An identifier you entered ({conflicts.map((c) => c.type.replace(/_/g, ' ')).join(', ')})
          is already registered to another patient. A unique identifier cannot be used twice — check
          the number, or search for the existing patient. This cannot be overridden.
        </div>
      )}

      {result.hidden?.count > 0 && (
        <p className="banner" role="note">
          {result.hidden.count} more possible match{result.hidden.count === 1 ? '' : 'es'} (highest:{' '}
          <strong>{result.hidden.highestLevel}</strong>) exist outside the facilities you work in,
          so their details are not shown. Ask a medical-records administrator if you are unsure.
        </p>
      )}

      {result.candidates.map((c) => (
        <section key={c.id} className="compare" aria-label={`Match ${c.mrn}`}>
          <div className="compare__col compare__col--new">
            <h3>New patient</h3>
            <dl className="kv">
              <dt>Name</dt>
              <dd>
                {[draft.name.first, draft.name.middle, draft.name.last].filter(Boolean).join(' ')}
              </dd>
              <dt>Date of birth</dt>
              <dd>
                {draft.dateOfBirth ??
                  (draft.approximateAgeYears !== undefined
                    ? `~${draft.approximateAgeYears} y`
                    : 'Unknown')}
              </dd>
              <dt>Mobile</dt>
              <dd className="mono">
                {draft.contact.mobile
                  ? `…${draft.contact.mobile.replace(/\D/g, '').slice(-4)}`
                  : '—'}
              </dd>
              <dt>City</dt>
              <dd>{draft.contact.address?.city ?? '—'}</dd>
            </dl>
          </div>
          <div className="compare__col">
            <h3>
              Existing patient <Badge tone={LEVEL_TONE[c.level]}>{c.level} match</Badge>
            </h3>
            <dl className="kv">
              <dt>MRN</dt>
              <dd className="mono">{c.mrn}</dd>
              <dt>Name</dt>
              <dd>{c.displayName}</dd>
              <dt>Date of birth</dt>
              <dd>
                {c.dateOfBirth ?? 'Unknown'} · {ageText(c)}
              </dd>
              <dt>Mobile</dt>
              <dd className="mono">{c.mobileMasked ?? '—'}</dd>
              <dt>City</dt>
              <dd>{c.city ?? '—'}</dd>
              <dt>Status</dt>
              <dd>
                <PatientStatusBadge status={c.status} />
              </dd>
            </dl>
            <p className="field__hint">
              Why: {c.reasons.map((r) => REASON_LABEL[r] ?? r).join(' · ')}
            </p>
            <Link
              to={`/patients/${c.id}`}
              target="_blank"
              rel="noopener"
              onClick={() => onOpenExisting?.(c)}
            >
              Open existing patient (new tab)
            </Link>
          </div>
        </section>
      ))}

      {!blocked && strong && (
        <TextAreaField
          label="Why is this a different person?"
          required
          hint="Recorded with the registration (e.g. twin sibling sharing a phone). At least 5 characters."
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <FormError>{error}</FormError>

      <div className="modal__actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel and edit the details
        </Button>
        {!blocked && (
          <Button onClick={() => proceed(false)} loading={busy}>
            This is a different person — register
          </Button>
        )}
        {!blocked && canMerge && result.candidates.length > 0 && (
          <Button variant="secondary" onClick={() => proceed(true)} disabled={busy}>
            Register, then review a merge
          </Button>
        )}
      </div>
    </div>
  );
}
