import { Badge } from '../components/Badge.jsx';
import { APPOINTMENT_STATUS, ENCOUNTER_STATUS, PRIORITY, QUEUE_STATUS } from './labels.js';

const render = (table, status) => {
  const def = table[status] ?? { label: String(status ?? '—').replace(/_/g, ' '), tone: 'neutral' };
  return <Badge tone={def.tone}>{def.label}</Badge>;
};

export const AppointmentStatusBadge = ({ status }) => render(APPOINTMENT_STATUS, status);
export const QueueStatusBadge = ({ status }) => render(QUEUE_STATUS, status);
export const EncounterStatusBadge = ({ status }) => render(ENCOUNTER_STATUS, status);

/** Routine is the silent default: it only renders when asked, so a screen full of routine patients is calm. */
export function PriorityBadge({ priority, showRoutine = false }) {
  if (!priority || (priority === 'routine' && !showRoutine)) return null;
  return render(PRIORITY, priority);
}

/** Generic status for clinical records (vitals, diagnoses, notes, prescriptions, orders). */
const CLINICAL = {
  active: { label: 'Active', tone: 'success' },
  entered_in_error: { label: 'Entered in error', tone: 'danger' },
  draft: { label: 'Draft', tone: 'warning' },
  final: { label: 'Final', tone: 'success' },
  issued: { label: 'Issued', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  requested: { label: 'Requested', tone: 'info' },
};
export const ClinicalStatusBadge = ({ status }) => render(CLINICAL, status);
