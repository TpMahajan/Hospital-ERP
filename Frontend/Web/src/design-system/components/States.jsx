import { Button } from './Button.jsx';

export function EmptyState({ title = 'Nothing here yet', description, action }) {
  return (
    <div className="state" role="status">
      <p className="state__title">{title}</p>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', error, onRetry }) {
  const message = error?.message ?? 'Please try again.';
  return (
    <div className="state state--error" role="alert">
      <p className="state__title">{title}</p>
      <p>{message}</p>
      {error?.requestId && (
        <p className="mono" style={{ fontSize: 'var(--text-xs)' }}>
          Reference: {error.requestId}
        </p>
      )}
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
