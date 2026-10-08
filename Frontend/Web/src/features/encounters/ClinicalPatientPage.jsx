import { Link, useParams } from 'react-router';
import { VITAL_RANGES } from '@hospital-erp/shared';
import { Badge, ErrorState, PageHeader, Skeleton } from '../../design-system/components/index.js';
import {
  ClinicalSection,
  ClinicalStatusBadge,
  EncounterStatusBadge,
  ENCOUNTER_SOURCE,
  ORDER_TYPE,
  PatientIdentityHeader,
  Sparkline,
  DiagnosisCard,
  PrescriptionCard,
} from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';
import { formatDay } from '../../lib/time.js';
import { useAuth } from '../auth/auth-context.js';

const TREND_KEYS = ['heartRate', 'systolic', 'spo2', 'temperatureC', 'weightKg'];

/** /clinical/patients/:patientId — the patient's clinical overview. Each section appears only if the caller holds its permission. */
export function ClinicalPatientPage() {
  const { patientId } = useParams();
  const { can } = useAuth();
  const { data, loading, error, reload } = useApiGet(
    `/api/v1/clinical/patients/${patientId}/summary`,
  );
  if (loading && !data) return <Skeleton height="20rem" />;
  if (error)
    return (
      <div className="stack">
        <ErrorState
          title={
            error.status === 404 ? 'Patient not found' : 'Could not load the clinical overview'
          }
          error={error}
          onRetry={reload}
        />
        <Link to="/encounters">Back to visits</Link>
      </div>
    );
  const vitals = data.vitals ?? [];
  const last = vitals.at(-1);
  return (
    <div className="stack">
      <ol className="breadcrumbs">
        <li>
          <Link to="/encounters">Visits</Link>
        </li>
        <li aria-current="page">Clinical overview</li>
      </ol>
      <PageHeader
        title="Clinical overview"
        description="Visits, vitals, diagnoses, prescriptions and orders — only the parts your role may see."
      />
      <PatientIdentityHeader
        patient={data.patient}
        actions={
          <>
            {data.openEncounterId && (
              <Link className="btn btn--primary btn--sm" to={`/encounters/${data.openEncounterId}`}>
                Open current visit
              </Link>
            )}
            {data.canViewPatientRecord && can('patient.read') && (
              <Link className="btn btn--secondary btn--sm" to={`/patients/${data.patient.id}`}>
                Patient record
              </Link>
            )}
            {can('appointment.create') && (
              <Link
                className="btn btn--secondary btn--sm"
                to={`/appointments/new?patientId=${data.patient.id}`}
              >
                Book appointment
              </Link>
            )}
          </>
        }
      />
      <div className="detail-grid">
        <ClinicalSection title="Visits">
          {data.encounters.length === 0 ? (
            <p className="muted">No visits yet.</p>
          ) : (
            <ul className="list-plain">
              {data.encounters.map((e) => (
                <li key={e.id} className="dxcard">
                  <div className="row row--between">
                    <Link to={`/encounters/${e.id}`}>
                      <strong>{formatDay(e.localDate)}</strong> · {e.department.name}
                    </Link>
                    <EncounterStatusBadge status={e.status} />
                  </div>
                  <p className="muted">
                    <span className="mono">{e.number}</span> · {ENCOUNTER_SOURCE[e.source]} ·{' '}
                    {e.provider?.displayName ?? 'No doctor assigned'}
                  </p>
                  {e.reason && <p className="wrap-anywhere">{e.reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </ClinicalSection>
        {data.vitals && (
          <ClinicalSection
            title="Vitals trend"
            description={last ? `Latest ${formatDateTime(last.recordedAt)}` : undefined}
          >
            {vitals.length === 0 ? (
              <p className="muted">No vitals recorded.</p>
            ) : (
              <table className="table">
                <caption className="visually-hidden">Vitals trend across recent visits</caption>
                <thead>
                  <tr>
                    <th scope="col">Measure</th>
                    <th scope="col">Latest</th>
                    <th scope="col">Trend</th>
                  </tr>
                </thead>
                <tbody>
                  {TREND_KEYS.map((k) => {
                    const series = vitals.map((v) => v[k]).filter((n) => typeof n === 'number');
                    return (
                      <tr key={k}>
                        <th scope="row">{VITAL_RANGES[k].label}</th>
                        <td>{series.length ? `${series.at(-1)} ${VITAL_RANGES[k].unit}` : '—'}</td>
                        <td>
                          <Sparkline values={series} label={VITAL_RANGES[k].label} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </ClinicalSection>
        )}
        {data.diagnoses && (
          <ClinicalSection title="Diagnoses">
            {data.diagnoses.length === 0 ? (
              <p className="muted">None recorded.</p>
            ) : (
              <ul className="list-plain">
                {data.diagnoses.map((d) => (
                  <DiagnosisCard key={d.id} diagnosis={d} compact />
                ))}
              </ul>
            )}
          </ClinicalSection>
        )}
        {data.prescriptions && (
          <ClinicalSection title="Prescriptions">
            {data.prescriptions.length === 0 ? (
              <p className="muted">None issued.</p>
            ) : (
              <ul className="list-plain">
                {data.prescriptions.map((r) => (
                  <PrescriptionCard key={r.id} prescription={r} compact>
                    <Link className="btn btn--ghost btn--sm" to={`/prescriptions/${r.id}/print`}>
                      View / print
                    </Link>
                  </PrescriptionCard>
                ))}
              </ul>
            )}
          </ClinicalSection>
        )}
        {data.orders && (
          <ClinicalSection title="Orders">
            {data.orders.length === 0 ? (
              <p className="muted">None requested.</p>
            ) : (
              <ul className="list-plain">
                {data.orders.map((o) => (
                  <li key={o.id} className="dxcard">
                    <div className="row row--between">
                      <strong className="wrap-anywhere">{o.description}</strong>
                      <span className="row">
                        <Badge tone="info">{ORDER_TYPE[o.type]}</Badge>
                        <ClinicalStatusBadge status={o.status} />
                      </span>
                    </div>
                    <p className="muted">
                      <span className="mono">{o.number}</span> · {formatDateTime(o.requestedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </ClinicalSection>
        )}
      </div>
    </div>
  );
}
