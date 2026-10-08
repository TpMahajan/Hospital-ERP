import { PriorityBadge, QueueStatusBadge } from './StatusBadges.jsx';
import { QueueToken } from './QueueToken.jsx';
import { waitText } from '../../lib/time.js';

const TOKEN_TONE = {
  waiting: 'neutral',
  called: 'warning',
  in_consultation: 'success',
  skipped: 'danger',
};

/**
 * One patient in the OPD queue: token, identity, reason, priority, who they are waiting for and how long. The whole card is
 * the select target (a real button); row actions are siblings so there are no nested interactive elements.
 * Delayed patients and priority patients are visibly marked — with text, not only colour.
 */
export function QueuePatientCard({
  entry,
  selected = false,
  onSelect,
  showProvider = true,
  children,
}) {
  const p = entry.patient;
  const urgent = ['urgent', 'emergency'].includes(entry.priority);
  return (
    <div
      className={`qcard ${selected ? 'is-selected' : ''} ${urgent ? 'qcard--urgent' : ''} ${entry.delayed ? 'qcard--delayed' : ''}`}
    >
      <button
        type="button"
        className="qcard__main"
        aria-pressed={selected}
        onClick={() => onSelect?.(entry)}
      >
        <QueueToken label={entry.tokenLabel} tone={TOKEN_TONE[entry.status] ?? 'neutral'} />
        <span className="qcard__body">
          <span className="qcard__name">{p?.displayName ?? 'Unknown patient'}</span>
          <span className="qcard__meta">
            <span className="mono">{p?.mrn}</span>
            {p?.age?.display ? ` · ${p.age.display}` : ''}
            {entry.appointment ? ` · appt ${entry.appointment.startTime}` : ' · walk-in'}
          </span>
          {entry.reason && <span className="qcard__reason">{entry.reason}</span>}
          <span className="qcard__tags">
            <PriorityBadge priority={entry.priority} />
            {entry.status !== 'waiting' && <QueueStatusBadge status={entry.status} />}
            {entry.delayed && <span className="badge badge--danger">Delayed</span>}
            {showProvider && entry.provider && (
              <span className="muted">{entry.provider.displayName}</span>
            )}
            {showProvider && !entry.provider && <span className="muted">Any doctor</span>}
          </span>
        </span>
        {entry.waitMinutes !== null && (
          <span className="qcard__wait" aria-label={`Waiting ${waitText(entry.waitMinutes)}`}>
            <span className="qcard__waitvalue">{waitText(entry.waitMinutes)}</span>
            <span className="qcard__waitlabel">
              {entry.position ? `#${entry.position} in line` : 'waiting'}
            </span>
          </span>
        )}
      </button>
      {children && <div className="qcard__actions">{children}</div>}
    </div>
  );
}
