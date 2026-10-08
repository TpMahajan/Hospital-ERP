/** The queue token as patients and staff read it: big, monospaced, unmistakable. */
export function QueueToken({ label, size = 'md', tone = 'neutral' }) {
  return (
    <span className={`token token--${size} token--${tone}`} aria-label={`Token ${label}`}>
      {label ?? '—'}
    </span>
  );
}
