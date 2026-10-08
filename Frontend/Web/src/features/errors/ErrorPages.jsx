import { Link } from 'react-router';

function Page({ code, title, children }) {
  return (
    <div className="state" role="alert">
      <p className="mono">{code}</p>
      <h1 className="state__title">{title}</h1>
      <p>{children}</p>
      <Link to="/" className="btn btn--secondary">
        Back to dashboard
      </Link>
    </div>
  );
}

export const NotFoundPage = () => (
  <Page code="404" title="Page not found">
    The page you are looking for does not exist or has moved.
  </Page>
);

export const ForbiddenPage = () => (
  <Page code="403" title="You don’t have access to this page">
    Your role does not include this area. If you think this is a mistake, ask your administrator.
  </Page>
);
