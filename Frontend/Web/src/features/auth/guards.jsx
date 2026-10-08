import { Navigate, Outlet, useLocation } from 'react-router';
import { PageLoader } from '../../design-system/components/index.js';
import { useAuth } from './auth-context.js';
import { ForbiddenPage } from '../errors/ErrorPages.jsx';

/** Redirects anonymous users to /login and forces a pending password change before anything else. */
export function RequireAuth() {
  const auth = useAuth();
  const location = useLocation();

  if (auth.status === 'loading') return <PageLoader label="Restoring your session…" />;
  if (auth.status === 'unauthenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (auth.mustChangePassword && location.pathname !== '/account/password') {
    return <Navigate to="/account/password" replace />;
  }
  return <Outlet />;
}

/** Route-level UX gate. The API enforces the same permission independently. */
export function RequirePermission({ anyOf, children }) {
  const { canAny } = useAuth();
  if (!canAny(anyOf)) return <ForbiddenPage />;
  return children ?? <Outlet />;
}

/** Inline gate for buttons/sections: <Can permission="role.create"><Button/></Can> */
export function Can({ permission, anyOf, fallback = null, children }) {
  const { can, canAny } = useAuth();
  const allowed = permission ? can(permission) : canAny(anyOf);
  return allowed ? children : fallback;
}
