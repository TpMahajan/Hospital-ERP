import { useId } from 'react';

/**
 * A titled block of clinical documentation. Sections give the consultation structure (complaint, history, examination …)
 * without a wall of textareas: each has a heading, optional hint and actions, and announces itself as a region.
 */
export function ClinicalSection({
  title,
  description,
  actions,
  status,
  children,
  tone = 'default',
}) {
  const id = useId();
  return (
    <section className={`csection csection--${tone}`} aria-labelledby={id}>
      <header className="csection__head">
        <div>
          <h3 id={id} className="csection__title">
            {title}
          </h3>
          {description && <p className="csection__desc">{description}</p>}
        </div>
        {(status || actions) && (
          <div className="csection__side">
            {status}
            {actions}
          </div>
        )}
      </header>
      <div className="csection__body">{children}</div>
    </section>
  );
}
