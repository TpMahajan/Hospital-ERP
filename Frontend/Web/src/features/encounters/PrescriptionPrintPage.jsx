import { Link, useNavigate, useParams } from 'react-router';
import { Button, ErrorState, Skeleton } from '../../design-system/components/index.js';
import { ROUTE_LABEL } from '../../design-system/clinical/index.js';
import { useApiGet } from '../../lib/useApiGet.js';
import { formatDateTime } from '../../lib/format.js';

/** /prescriptions/:id/print — a clean, printable prescription (the app chrome is hidden when printing). */
export function PrescriptionPrintPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: rx, loading, error, reload } = useApiGet(`/api/v1/clinical/prescriptions/${id}`);
  if (loading && !rx) return <Skeleton height="24rem" />;
  if (error)
    return (
      <ErrorState
        title={error.status === 404 ? 'Prescription not found' : 'Could not load the prescription'}
        error={error}
        onRetry={reload}
      />
    );
  const p = rx.patient;
  return (
    <div className="stack">
      <div className="row row--between no-print">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          ← Back
        </Button>
        <Button onClick={() => window.print()}>Print</Button>
      </div>
      <article className="rxsheet" aria-label={`Prescription ${rx.number}`}>
        <header className="rxsheet__head">
          <div>
            <h1>{rx.facility.name}</h1>
            {rx.facility.phone && <p className="muted">{rx.facility.phone}</p>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <p>
              <strong className="mono">{rx.number}</strong>
            </p>
            <p className="muted">
              {rx.date}
              {rx.status !== 'issued' ? ` · ${rx.status.toUpperCase()}` : ''}
            </p>
          </div>
        </header>
        <section className="rxsheet__patient">
          <p>
            <strong>{p.displayName}</strong>
          </p>
          <p className="muted">
            MRN <span className="mono">{p.mrn}</span> ·{' '}
            {[p.gender, p.age?.display].filter(Boolean).join(' · ')}
          </p>
        </section>
        <div className="rxsheet__scroll">
          <table className="table rxsheet__table">
            <caption className="visually-hidden">Medications</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Medication</th>
                <th scope="col">Dose &amp; route</th>
                <th scope="col">Frequency</th>
                <th scope="col">Duration</th>
                <th scope="col">Qty</th>
              </tr>
            </thead>
            <tbody>
              {rx.items.map((i, idx) => (
                <tr key={i.id}>
                  <td>{idx + 1}</td>
                  <td className="wrap-anywhere">
                    <strong>{i.medicationName}</strong>
                    {i.instructions && <div className="muted">{i.instructions}</div>}
                  </td>
                  <td>
                    {i.dosage}, {ROUTE_LABEL[i.route]?.toLowerCase()}
                  </td>
                  <td>{i.frequency}</td>
                  <td>{i.duration ? `${i.duration.value} ${i.duration.unit}` : '—'}</td>
                  <td>{i.quantity ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rx.notes && (
          <p className="wrap-anywhere">
            <strong>Notes:</strong> {rx.notes}
          </p>
        )}
        <footer className="rxsheet__foot">
          <div>
            <p className="rxsheet__sign" />
            <p>
              {rx.provider.displayName}
              {rx.provider.designation ? `, ${rx.provider.designation}` : ''}
            </p>
            <p className="muted">
              {rx.issuedAt ? `Issued ${formatDateTime(rx.issuedAt)}` : 'Draft — not issued'}
            </p>
          </div>
        </footer>
      </article>
      <p className="no-print muted">
        <Link to={rx.encounter ? `/encounters/${rx.encounter.id}` : '/encounters'}>
          Open the visit
        </Link>
      </p>
    </div>
  );
}
