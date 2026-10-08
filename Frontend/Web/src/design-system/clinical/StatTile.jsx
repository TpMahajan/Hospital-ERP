/** A single operational number with its label. Optionally a link-like button. */
export function StatTile({ label, value, tone = 'neutral', hint, onClick, active = false }) {
  const content = (
    <>
      <span className="stile__value">{value ?? '—'}</span>
      <span className="stile__label">{label}</span>
      {hint && <span className="stile__hint">{hint}</span>}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={`stile stile--${tone} ${active ? 'is-active' : ''}`}
      onClick={onClick}
      aria-pressed={active}
    >
      {content}
    </button>
  ) : (
    <div className={`stile stile--${tone}`}>{content}</div>
  );
}
