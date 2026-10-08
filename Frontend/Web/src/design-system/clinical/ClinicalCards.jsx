import { Link } from 'react-router';
import { Badge } from '../components/Badge.jsx';
import { formatDateTime } from '../../lib/format.js';
import { ClinicalStatusBadge } from './StatusBadges.jsx';
import { DIAGNOSIS_TYPE, ROUTE_LABEL } from './labels.js';

/**
 * One diagnosis, as shown in the visit workspace AND the clinical overview. `compact` drops the type badge and the
 * notes (overview); `children` is the action row (edit / entered in error), rendered only where the caller allows it.
 */
export function DiagnosisCard({ diagnosis: d, compact = false, children }) {
  return (
    <li className={`dxcard ${d.status !== 'active' ? 'dxcard--void' : ''}`}>
      <div className="row row--between">
        <strong className="wrap-anywhere">{d.text}</strong>
        <span className="row">
          {d.rank === 'primary' && <Badge tone="info">Primary</Badge>}
          {!compact && <Badge tone="neutral">{DIAGNOSIS_TYPE[d.type]}</Badge>}
          {d.status !== 'active' && <ClinicalStatusBadge status={d.status} />}
        </span>
      </div>
      <p className="muted">
        {d.coding ? `${d.coding.system.toUpperCase()} ${d.coding.code} · ` : ''}
        {d.provider.displayName} · {formatDateTime(d.recordedAt)}
      </p>
      {!compact && d.notes && <p className="wrap-anywhere">{d.notes}</p>}
      {d.voidReason && <p className="muted">Reason: {d.voidReason}</p>}
      {children}
    </li>
  );
}

/**
 * One prescription. Detailed (visit workspace): every item with dose, route, frequency and duration. Compact (overview):
 * medication names only. `children` is the action row.
 */
export function PrescriptionCard({ prescription: rx, compact = false, children }) {
  return (
    <li className="dxcard">
      <div className="row row--between">
        <strong className="mono">{rx.number}</strong>
        <ClinicalStatusBadge status={rx.status} />
      </div>
      {compact ? (
        <p className="wrap-anywhere">{rx.items.map((i) => i.medicationName).join(', ')}</p>
      ) : (
        <ul className="list-plain">
          {rx.items.map((i) => (
            <li key={i.id} className="wrap-anywhere">
              <strong>{i.medicationName}</strong> — {i.dosage},{' '}
              {ROUTE_LABEL[i.route]?.toLowerCase()}, {i.frequency}
              {i.duration ? ` for ${i.duration.value} ${i.duration.unit}` : ''}
              {i.instructions ? ` (${i.instructions})` : ''}
            </li>
          ))}
        </ul>
      )}
      {!compact && rx.notes && <p className="muted wrap-anywhere">{rx.notes}</p>}
      <p className="muted">
        {rx.provider.displayName} · {formatDateTime(rx.issuedAt ?? rx.createdAt)}
        {!compact && rx.cancelReason ? ` · Cancelled: ${rx.cancelReason}` : ''}
      </p>
      {children}
    </li>
  );
}

/** Link row used by both prescription views. */
export function PrescriptionPrintLink({ id }) {
  return (
    <Link className="btn btn--secondary btn--sm" to={`/prescriptions/${id}/print`}>
      View / print
    </Link>
  );
}
