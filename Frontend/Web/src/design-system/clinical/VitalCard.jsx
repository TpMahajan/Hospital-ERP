/** One measurement tile. Shows what was measured — never a normal/abnormal judgement (the system does not interpret). */
export function VitalCard({ label, value, unit, hint, voided = false }) {
  const has = value !== null && value !== undefined && value !== '';
  return (
    <div className={`vital ${voided ? 'vital--void' : ''}`}>
      <span className="vital__label">{label}</span>
      <span className="vital__value">
        {has ? value : '—'}
        {has && unit && <span className="vital__unit"> {unit}</span>}
      </span>
      {hint && <span className="vital__hint">{hint}</span>}
    </div>
  );
}
