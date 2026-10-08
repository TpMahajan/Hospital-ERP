import { useState } from 'react';
import { Link } from 'react-router';
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Modal,
  SelectField,
  Skeleton,
  useToast,
} from '../../design-system/components/index.js';
import { api } from '../../lib/apiClient.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { useAuth } from '../auth/auth-context.js';
import { RELATIONSHIP_LABEL, addressLine, dobText, genderLabel, usePatient } from './common.jsx';

export function OverviewTab() {
  const { patient: p } = usePatient();
  const timeline = useApiGet(`/api/v1/patients/${p.id}/timeline`, { limit: 5 });
  const primary = p.contacts
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.priority - b.priority)[0];
  const allergies = p.medical.allergies.filter((a) => a.status === 'active');
  return (
    <div className="stack">
      {p.medical.alerts.length > 0 && (
        <div role="note" className="banner banner--warning">
          <strong>Alerts:</strong> {p.medical.alerts.map((a) => a.text).join(' · ')}
        </div>
      )}
      <div className="grid-cards">
        <Card title="Identity">
          <dl className="kv">
            <dt>MRN</dt>
            <dd className="mono">{p.mrn}</dd>
            <dt>Gender</dt>
            <dd>{genderLabel(p.gender)}</dd>
            <dt>Date of birth</dt>
            <dd>{dobText(p)}</dd>
            <dt>Blood group</dt>
            <dd>{p.bloodGroup ?? '—'}</dd>
            <dt>Registered</dt>
            <dd>
              {p.registration
                ? `${formatDateTime(p.registration.at)}${p.registration.facilityName ? ` · ${p.registration.facilityName}` : ''}`
                : '—'}
            </dd>
          </dl>
        </Card>
        <Card title="Contact">
          <dl className="kv">
            <dt>Mobile</dt>
            <dd className="mono">{p.contact.mobile ?? '—'}</dd>
            <dt>E-mail</dt>
            <dd>{p.contact.email ?? '—'}</dd>
            <dt>Address</dt>
            <dd>{addressLine(p.contact.address) || '—'}</dd>
          </dl>
        </Card>
        <Card title="Emergency contact">
          {primary ? (
            <dl className="kv">
              <dt>Name</dt>
              <dd>{primary.name}</dd>
              <dt>Relationship</dt>
              <dd>{RELATIONSHIP_LABEL[primary.relationship] ?? primary.relationship}</dd>
              <dt>Phone</dt>
              <dd className="mono">{primary.phone}</dd>
            </dl>
          ) : (
            <p className="field__hint">No active contact recorded.</p>
          )}
        </Card>
        <Card title="Allergies (patient-reported)">
          {allergies.length ? (
            <ul style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
              {allergies.map((a) => (
                <li key={a.id}>
                  {a.substance}
                  {a.severity !== 'unknown' ? ` — ${a.severity}` : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="field__hint">None recorded.</p>
          )}
        </Card>
      </div>
      <Card title="Recent activity">
        {timeline.loading && <Skeleton height="4rem" />}
        {timeline.error && <ErrorState error={timeline.error} onRetry={timeline.reload} />}
        {timeline.data && (
          <>
            <TimelineList events={timeline.data} />
            <p>
              <Link to="timeline">Full timeline</Link>
            </p>
          </>
        )}
      </Card>
    </div>
  );
}

export function PersonalTab() {
  const { patient: p, setPatient } = usePatient();
  const toast = useToast();
  const { can } = useAuth();
  const [associating, setAssociating] = useState(false);
  const [facilityId, setFacilityId] = useState('');
  const [error, setError] = useState(null);
  const options = useApiGet('/api/v1/patients/form-options', undefined, { enabled: associating });
  const options_ = (options.data?.facilities ?? []).filter(
    (f) => !p.associations.some((a) => a.facilityId === f.id),
  );

  const associate = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const { data } = await api.post(`/api/v1/patients/${p.id}/facilities`, { facilityId });
      setPatient((cur) => ({ ...cur, associations: data }));
      toast.show({ tone: 'success', title: 'Facility associated' });
      setAssociating(false);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="stack">
      <Card title="Personal information">
        <dl className="kv">
          <dt>First name</dt>
          <dd>{p.name.first}</dd>
          <dt>Middle name</dt>
          <dd>{p.name.middle ?? '—'}</dd>
          <dt>Last name</dt>
          <dd>{p.name.last ?? '—'}</dd>
          <dt>Preferred name</dt>
          <dd>{p.name.preferred ?? '—'}</dd>
          <dt>Gender</dt>
          <dd>{genderLabel(p.gender)}</dd>
          <dt>Date of birth</dt>
          <dd>{dobText(p)}</dd>
          <dt>Age</dt>
          <dd>
            {p.age ? `${p.age.years} years${p.age.approximate ? ' (approximate)' : ''}` : 'Unknown'}
          </dd>
          <dt>Blood group</dt>
          <dd>{p.bloodGroup ?? '—'}</dd>
          <dt>Mobile</dt>
          <dd className="mono">{p.contact.mobile ?? '—'}</dd>
          <dt>Alternate phone</dt>
          <dd className="mono">{p.contact.alternatePhone ?? '—'}</dd>
          <dt>E-mail</dt>
          <dd>{p.contact.email ?? '—'}</dd>
          <dt>Address</dt>
          <dd>{addressLine(p.contact.address) || '—'}</dd>
        </dl>
        {p.capabilities.canUpdate && (
          <p>
            <Link className="btn btn--secondary" to="../edit">
              Edit personal information
            </Link>
          </p>
        )}
      </Card>
      <Card title="Facilities">
        {p.associations.length === 0 ? (
          <p className="field__hint">Organization-wide record (no facility association).</p>
        ) : (
          <ul className="chips" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {p.associations.map((a) => (
              <li key={`${a.facilityId}-${a.departmentId ?? ''}`} className="chip">
                {a.facilityName ?? 'Facility'}
                {a.departmentId ? ' · department' : ''}
              </li>
            ))}
          </ul>
        )}
        <p className="field__hint">
          Staff see this patient only where their own access covers one of these facilities.
        </p>
        {p.capabilities.canUpdate && can('patient.update') && (
          <Button variant="secondary" onClick={() => setAssociating(true)}>
            Associate another facility
          </Button>
        )}
      </Card>
      <Modal
        open={associating}
        onClose={() => setAssociating(false)}
        title="Associate another facility"
      >
        <form className="form" onSubmit={associate}>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <SelectField
            label="Facility"
            required
            placeholder={options.loading ? 'Loading…' : 'Choose…'}
            options={options_.map((f) => ({ value: f.id, label: f.name }))}
            value={facilityId}
            onChange={(e) => setFacilityId(e.target.value)}
          />
          <div className="modal__actions">
            <Button variant="secondary" onClick={() => setAssociating(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!facilityId}>
              Associate
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function TimelineList({ events }) {
  if (!events.length)
    return (
      <EmptyState
        title="Nothing on the timeline yet"
        description="Events appear here as the patient’s record is used."
      />
    );
  return (
    <ol className="timeline">
      {events.map((e) => (
        <li key={e.id}>
          <strong>{e.label}</strong> <Badge>{e.source}</Badge>
          <div>{e.summary}</div>
          <div className="field__hint">{formatDateTime(e.occurredAt)}</div>
        </li>
      ))}
    </ol>
  );
}

export function TimelineTab() {
  const { patient: p } = usePatient();
  const [page, setPage] = useState(1);
  const { data, meta, loading, error, reload } = useApiGet(`/api/v1/patients/${p.id}/timeline`, {
    page,
    limit: 15,
  });
  return (
    <Card title="Timeline">
      {loading && <Skeleton height="8rem" />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && <TimelineList events={data} />}
      {meta?.pagination && meta.pagination.totalPages > 1 && (
        <nav className="pager" aria-label="Timeline pages">
          <span>
            Page {meta.pagination.page} of {meta.pagination.totalPages}
          </span>
          <div className="pager__buttons">
            <Button
              size="sm"
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= meta.pagination.totalPages}
              onClick={() => setPage(page + 1)}
            >
              Older
            </Button>
          </div>
        </nav>
      )}
    </Card>
  );
}

export function AuditTab() {
  const { patient: p } = usePatient();
  const [page, setPage] = useState(1);
  const { data, meta, loading, error, reload } = useApiGet('/api/v1/audit/logs', {
    targetType: 'Patient',
    targetId: p.id,
    page,
    limit: 15,
  });
  const columns = [
    { key: 'createdAt', header: 'When', render: (e) => formatDateTime(e.createdAt) },
    { key: 'event', header: 'Event', render: (e) => <span className="mono">{e.event}</span> },
    {
      key: 'actor',
      header: 'By',
      render: (e) =>
        e.actor?.userId ? <span className="mono">{String(e.actor.userId).slice(-6)}</span> : '—',
    },
    { key: 'via', header: 'Via', render: (e) => e.metadata?.via ?? e.context?.clientType ?? '—' },
    { key: 'outcome', header: 'Outcome', render: (e) => e.outcome },
  ];
  return (
    <Card title="Who accessed or changed this record">
      <p className="field__hint">
        Shows the audit events of this patient inside your audit scope. Values are never listed —
        only what happened.
      </p>
      <DataTable
        caption="Patient audit events"
        columns={columns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        pagination={meta?.pagination}
        onPageChange={setPage}
        emptyTitle="No audit events in your scope"
      />
    </Card>
  );
}
