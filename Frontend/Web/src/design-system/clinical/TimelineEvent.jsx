import { formatDateTime } from '../../lib/format.js';

/** One event of a patient's timeline: a dot on the rail, what happened, when. */
export function TimelineEvent({ label, summary, at, source, tone = 'neutral' }) {
  return (
    <li className={`tevent tevent--${tone}`}>
      <span className="tevent__dot" aria-hidden="true" />
      <div>
        <p className="tevent__label">{label}</p>
        {summary && <p className="tevent__summary">{summary}</p>}
        <p className="tevent__time">
          {formatDateTime(at)}
          {source ? ` · ${source}` : ''}
        </p>
      </div>
    </li>
  );
}
