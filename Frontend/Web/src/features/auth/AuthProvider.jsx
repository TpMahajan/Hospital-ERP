import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api as defaultApi } from '../../lib/apiClient.js';
import { makePermissionChecker } from '../../lib/permissions.js';
import { AuthContext } from './auth-context.js';

const ANON = {
  status: 'loading',
  user: null,
  permissions: [],
  grants: [],
  mustChangePassword: false,
  notice: null,
};

/**
 * Session state for the whole app.
 *
 * Lifecycle: on mount, try a silent refresh (the HttpOnly cookie, if present, restores the
 * session after a reload). The access token itself never leaves apiClient's memory.
 * The server remains the authority: `can()` here only decides what to SHOW.
 */
export function AuthProvider({ api = defaultApi, children }) {
  const [state, setState] = useState(ANON);
  const refreshTimer = useRef(null);
  const applyRef = useRef(null); // lets the renewal timer call the latest `apply` without a self-reference

  const clearTimer = () => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = null;
  };

  const apply = useCallback(
    (data) => {
      setState({
        status: 'authenticated',
        user: data.user,
        permissions: data.permissions ?? [],
        grants: data.grants ?? [],
        mustChangePassword: Boolean(data.mustChangePassword),
        notice: null,
      });
      // Renew a minute before the access token expires so users never hit a 401 mid-task.
      clearTimer();
      const ms = Math.max(30, (data.expiresIn ?? 900) - 60) * 1000;
      refreshTimer.current = setTimeout(() => {
        api
          .refreshSession()
          .then((next) => applyRef.current?.(next))
          .catch(() => {
            /* the next API call surfaces the expiry */
          });
      }, ms);
    },
    [api],
  );

  useEffect(() => {
    applyRef.current = apply;
  }, [apply]);

  const reset = useCallback(
    (notice = null) => {
      clearTimer();
      api.clearSession();
      setState({ ...ANON, status: 'unauthenticated', notice });
    },
    [api],
  );

  useEffect(() => {
    let cancelled = false;
    api
      .refreshSession()
      .then((data) => !cancelled && apply(data))
      .catch(() => !cancelled && reset());
    const offExpired = api.on('sessionExpired', () =>
      reset('Your session has ended. Please sign in again.'),
    );
    const offPwd = api.on('passwordChangeRequired', () =>
      setState((s) => (s.status === 'authenticated' ? { ...s, mustChangePassword: true } : s)),
    );
    return () => {
      cancelled = true;
      clearTimer();
      offExpired();
      offPwd();
    };
  }, [api, apply, reset]);

  const login = useCallback(
    async (email, password) => {
      const { data } = await api.post(
        '/api/v1/auth/login',
        { email, password, device: { name: 'Web browser', platform: 'web' } },
        undefined,
        { auth: false },
      );
      api.setAccessToken(data.accessToken);
      apply(data);
      return data;
    },
    [api, apply],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/api/v1/auth/logout', undefined, undefined, { auth: false });
    } catch {
      /* logging out locally matters more than the server round trip */
    }
    reset();
  }, [api, reset]);

  const changePassword = useCallback(
    async (currentPassword, newPassword) => {
      await api.post('/api/v1/auth/change-password', { currentPassword, newPassword });
      // Other sessions were revoked server-side; this one continues and is no longer restricted.
      const me = await api.get('/api/v1/auth/me');
      setState((s) => ({ ...s, mustChangePassword: Boolean(me.data.mustChangePassword) }));
    },
    [api],
  );

  const value = useMemo(
    () => ({
      ...state,
      ...makePermissionChecker(state.permissions),
      login,
      logout,
      changePassword,
    }),
    [state, login, logout, changePassword],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
