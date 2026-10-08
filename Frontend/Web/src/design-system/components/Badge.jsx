const TONES = new Set(['neutral', 'success', 'warning', 'danger', 'info']);

/** Status badge. Always carries text; colour is reinforcement, not the only signal. */
export function Badge({ tone = 'neutral', children }) {
  const t = TONES.has(tone) ? tone : 'neutral';
  return <span className={`badge badge--${t}`}>{children}</span>;
}
