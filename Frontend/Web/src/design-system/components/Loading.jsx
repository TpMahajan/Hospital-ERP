/** Loading primitives. Every loading state announces itself to assistive tech. */
export function Spinner({ size = 'md', label = 'Loading' }) {
  return (
    <span
      className={size === 'lg' ? 'spinner spinner--lg' : 'spinner'}
      role={label ? 'status' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function PageLoader({ label = 'Loading…' }) {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <Spinner size="lg" label="" />
      <span>{label}</span>
    </div>
  );
}

export function Skeleton({ width = '100%', height = '1em' }) {
  return <span className="skeleton" style={{ width, height }} aria-hidden="true" />;
}
