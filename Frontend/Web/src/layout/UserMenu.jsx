import { Link, useNavigate } from 'react-router';
import { Button, SelectField } from '../design-system/components/index.js';
import { useTheme } from '../design-system/theme.jsx';
import { useAuth } from '../features/auth/auth-context.js';
import { usePopover } from './NotificationCenter.jsx';

const initials = (user) =>
  `${user?.name?.first?.[0] ?? ''}${user?.name?.last?.[0] ?? ''}`.toUpperCase() ||
  (user?.email?.[0] ?? '?').toUpperCase();

export function UserMenu() {
  const { user, grants, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const { open, setOpen, ref } = usePopover();
  const roles = [...new Set(grants.map((g) => g.roleKey))];

  const signOut = async () => {
    setOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="popover" ref={ref}>
      <button
        type="button"
        className="usermenu__trigger"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="avatar" aria-hidden="true">
          {initials(user)}
        </span>
        <span className="usermenu__name">{user?.name?.first ?? user?.email}</span>
        <span className="visually-hidden">Account menu</span>
      </button>
      {open && (
        <div className="popover__panel popover__panel--right" role="region" aria-label="Account">
          <div className="popover__head stack" style={{ gap: 0 }}>
            <strong>
              {user?.name?.first} {user?.name?.last}
            </strong>
            <span className="field__hint">{user?.email}</span>
            <span className="field__hint">
              {roles.length ? roles.join(', ') : 'No roles assigned'}
            </span>
          </div>
          <div className="popover__body stack">
            <Link className="btn btn--ghost" to="/account/security" onClick={() => setOpen(false)}>
              Sessions & security
            </Link>
            <Link className="btn btn--ghost" to="/account/password" onClick={() => setOpen(false)}>
              Change password
            </Link>
            <SelectField
              label="Theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              options={[
                { value: 'system', label: 'Match system' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
            <Button variant="secondary" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
