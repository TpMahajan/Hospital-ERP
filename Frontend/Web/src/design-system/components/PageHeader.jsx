export function PageHeader({ title, description, actions }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="page-header__desc">{description}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, children }) {
  return (
    <section className="card">
      <div className="card__body">
        {title && <h2 className="card__title">{title}</h2>}
        {children}
      </div>
    </section>
  );
}
