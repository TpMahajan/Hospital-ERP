import { Badge } from '../components/Badge.jsx';
import { Avatar } from './Avatar.jsx';

const genderText = (g) => (g ? g.charAt(0).toUpperCase() + g.slice(1).replace(/_/g, ' ') : null);
const SEVERITY_TONE = { critical: 'danger', warning: 'warning', info: 'info' };

/**
 * The patient identity strip used on every clinical screen (appointment, registration, queue, encounter, consultation,
 * prescription, timeline). It renders ONLY what the API chose to send: the mobile number is full or masked and alerts are
 * present or absent according to the viewer's permission (the server decides — the UI never reveals more).
 * Long names wrap and are never truncated silently; the full name is always available as the accessible text.
 */
export function PatientIdentityHeader({ patient, actions, compact = false, children }) {
  if (!patient) return null;
  const mobile = patient.mobile ?? patient.mobileMasked;
  const alerts = patient.alerts ?? [];
  return (
    <section
      className={`identity ${compact ? 'identity--compact' : ''}`}
      aria-label={`Patient ${patient.displayName ?? ''}`}
    >
      <Avatar name={patient.displayName} size={compact ? 'sm' : 'lg'} />
      <div className="identity__main">
        <h2 className="identity__name">{patient.displayName ?? 'Unknown patient'}</h2>
        <p className="identity__meta">
          {patient.mrn && (
            <span>
              MRN <span className="mono">{patient.mrn}</span>
            </span>
          )}
          {(patient.gender || patient.age) && (
            <span>
              {[genderText(patient.gender), patient.age?.display].filter(Boolean).join(' · ')}
            </span>
          )}
          {mobile && (
            <span>
              <span className="visually-hidden">Mobile </span>
              <span className="mono">{mobile}</span>
            </span>
          )}
          {patient.status && patient.status !== 'active' && (
            <Badge tone={patient.status === 'deceased' ? 'danger' : 'warning'}>
              {patient.status}
            </Badge>
          )}
        </p>
        {alerts.length > 0 && (
          <ul className="identity__alerts" aria-label="Patient alerts">
            {alerts.map((a, i) => (
              <li key={`${a.text}-${i}`}>
                <Badge tone={SEVERITY_TONE[a.severity] ?? 'warning'}>{a.text}</Badge>
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
      {actions && <div className="identity__actions">{actions}</div>}
    </section>
  );
}
