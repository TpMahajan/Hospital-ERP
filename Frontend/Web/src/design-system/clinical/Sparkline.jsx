/**
 * A tiny trend line for a series of numbers (oldest → newest). Decorative companion to the printed values: it carries a text
 * alternative with the first and last value, and never colours a value as good or bad.
 */
export function Sparkline({ values, width = 96, height = 28, label }) {
  const pts = values.filter((v) => typeof v === 'number');
  if (pts.length < 2) return null;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const step = width / (pts.length - 1);
  const y = (v) => height - 3 - ((v - min) / span) * (height - 6);
  const d = pts
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${y(v).toFixed(1)}`)
    .join(' ');
  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label ?? 'Trend'}: ${pts[0]} to ${pts.at(-1)} over ${pts.length} readings`}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={(pts.length - 1) * step} cy={y(pts.at(-1))} r="2.4" fill="currentColor" />
    </svg>
  );
}
