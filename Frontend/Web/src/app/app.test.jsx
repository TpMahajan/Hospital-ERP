import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  installFakeApi,
  ok,
  fail,
  noContent,
  session,
  ROLE_ADMIN,
  ROLE_RECEPTION,
} from '../test/fakeApi.js';
import { renderApp } from '../test/render.jsx';
import { socketStub } from '../test/socketStub.js';

const REFRESH = 'POST /api/v1/auth/refresh';
const LOGIN = 'POST /api/v1/auth/login';
const INFO = 'GET /api/v1';

const base = (extra = {}) => ({
  [REFRESH]: fail(401, 'INVALID_REFRESH_TOKEN'), // no cookie → anonymous on load
  [INFO]: ok({ name: 'api', version: '9.9.9', apiVersion: 'v1' }),
  ...extra,
});

async function signIn(email = 'ana@hospital.example', password = 'a-long-password-1') {
  await userEvent.type(await screen.findByLabelText(/Email/), email);
  await userEvent.type(screen.getByLabelText(/Password/), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

const navLinks = () =>
  within(screen.getByRole('navigation', { name: 'Main' }))
    .queryAllByRole('link')
    .map((a) => a.textContent.trim());

describe('authentication shell', () => {
  it('anonymous visitors are sent to the login page from any protected route', async () => {
    installFakeApi(base());
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('validates the login form before calling the API', async () => {
    const fake = installFakeApi(base());
    renderApp({ path: '/login' });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(fake.count(LOGIN)).toBe(0);
  });

  it('shows a friendly message on wrong credentials and stays on the login page', async () => {
    installFakeApi(base({ [LOGIN]: fail(401, 'INVALID_CREDENTIALS') }));
    renderApp({ path: '/login' });
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or password is incorrect.',
    );
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it.each([
    ['ACCOUNT_LOCKED', 403, /temporarily locked/],
    ['ACCOUNT_INACTIVE', 403, /not active/],
    ['RATE_LIMITED', 429, /Too many attempts/],
  ])('maps %s to a clear message', async (code, status, text) => {
    installFakeApi(base({ [LOGIN]: fail(status, code) }));
    renderApp({ path: '/login' });
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('shows a network error message when the API is unreachable', async () => {
    const fake = installFakeApi(base());
    renderApp({ path: '/login' });
    fake.fetchMock.mockImplementation(async (url) => {
      if (String(url).includes('/auth/login')) throw new TypeError('Failed to fetch');
      return new Response(
        JSON.stringify({ success: false, error: { code: 'X', message: 'x', details: [] } }),
        { status: 401 },
      );
    });
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Cannot reach the server/);
  });

  it('sign-in sends credentials once, keeps the token out of storage, and lands on the dashboard', async () => {
    const fake = installFakeApi(base({ [LOGIN]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/login' });
    await signIn('ana@hospital.example', 'a-long-password-1');
    expect(await screen.findByRole('heading', { name: 'Welcome, Ana' })).toBeInTheDocument();
    expect(fake.count(LOGIN)).toBe(1);
    expect(fake.last(LOGIN).body).toMatchObject({
      email: 'ana@hospital.example',
      password: 'a-long-password-1',
    });
    expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain(
      ROLE_ADMIN.accessToken,
    );
    expect(await screen.findByText('Connected')).toBeInTheDocument();
  });

  it('restores the session after a page reload through the refresh cookie', async () => {
    const fake = installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/' });
    expect(await screen.findByRole('heading', { name: 'Welcome, Ana' })).toBeInTheDocument();
    expect(fake.count(LOGIN)).toBe(0);
  });

  it('logout calls the API, clears the session and returns to login', async () => {
    const fake = installFakeApi(
      base({ [REFRESH]: ok(ROLE_ADMIN), 'POST /api/v1/auth/logout': noContent() }),
    );
    renderApp({ path: '/' });
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(fake.count('POST /api/v1/auth/logout')).toBe(1);
  });

  it('logout still ends the local session if the server call fails', async () => {
    installFakeApi(
      base({ [REFRESH]: ok(ROLE_ADMIN), 'POST /api/v1/auth/logout': fail(500, 'INTERNAL_ERROR') }),
    );
    renderApp({ path: '/' });
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('a session that expires mid-use returns the user to login with an explanation', async () => {
    let refreshes = 0;
    installFakeApi(
      base({
        [REFRESH]: () => (refreshes++ === 0 ? ok(ROLE_ADMIN) : fail(401, 'INVALID_REFRESH_TOKEN')),
        'GET /api/v1/roles': fail(401, 'TOKEN_EXPIRED'),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('after login, the user returns to the page they originally requested', async () => {
    installFakeApi(
      base({
        [LOGIN]: ok(ROLE_ADMIN),
        'GET /api/v1/roles': ok([], {
          pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
        }),
      }),
    );
    renderApp({ path: '/admin/roles' });
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Roles' })).toBeInTheDocument();
  });
});

describe('role-aware navigation and permission-aware UI', () => {
  it('an administrator sees administration links; a receptionist does not', async () => {
    installFakeApi(base({ [LOGIN]: ok(ROLE_ADMIN) }));
    const { unmount } = renderApp({ path: '/login' });
    await signIn();
    await screen.findByRole('heading', { name: 'Welcome, Ana' });
    expect(navLinks()).toEqual([
      'Dashboard',
      'Admin overview',
      'Roles',
      'Permissions',
      'Audit log',
    ]);
    unmount();

    installFakeApi(base({ [LOGIN]: ok(ROLE_RECEPTION) }));
    renderApp({ path: '/login' });
    await signIn();
    await screen.findByRole('heading', { name: 'Welcome, Rita' });
    expect(navLinks()).toEqual(['Dashboard', 'Patients']); // patient.read opens the real Patients module
  });

  it('typing a forbidden URL shows the 403 page — and never calls the protected API', async () => {
    const fake = installFakeApi(
      base({ [REFRESH]: ok(ROLE_RECEPTION), 'GET /api/v1/audit/logs': ok([]) }),
    );
    renderApp({ path: '/admin/audit' });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
    expect(fake.count('GET /api/v1/audit/logs')).toBe(0);
  });

  it('unknown routes show the 404 page inside the shell', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/does/not/exist' });
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('planned module routes render an honest placeholder, gated by permission', async () => {
    // Patients (Phase 2) and appointments/OPD (Phase 3) are real modules; the laboratory is still planned.
    const withLab = session({
      permissions: ['lab.order.read'],
      grants: ROLE_RECEPTION.grants,
      user: ROLE_RECEPTION.user,
    });
    installFakeApi(base({ [REFRESH]: ok(withLab) }));
    const { unmount } = renderApp({ path: '/modules/lab' });
    expect(await screen.findByRole('heading', { name: 'Laboratory' })).toBeInTheDocument();
    expect(screen.getByText(/not built yet/)).toBeInTheDocument();
    unmount();

    installFakeApi(base({ [REFRESH]: ok(ROLE_RECEPTION) }));
    renderApp({ path: '/modules/billing' });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
  });

  it('dashboard summarises roles and scope without inventing business data', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_RECEPTION) }));
    renderApp({ path: '/' });
    expect(await screen.findByText(/receptionist/)).toBeInTheDocument();
    expect(screen.getByText(/One organization · 1 facility/)).toBeInTheDocument();
    expect(screen.getByText('2 permissions granted')).toBeInTheDocument();
  });

  it('dashboard shows an error state with retry if the API is unreachable', async () => {
    installFakeApi(
      base({ [REFRESH]: ok(ROLE_ADMIN), [INFO]: fail(503, 'SERVICE_UNAVAILABLE', 'Down') }),
    );
    renderApp({ path: '/' });
    expect(await screen.findByText('Cannot reach the API')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('administration pages', () => {
  const ROLES = [
    {
      id: 'r1',
      key: 'doctor',
      name: 'Doctor',
      isSystem: true,
      status: 'active',
      permissions: ['patient.read', 'emr.note.read'],
      description: 'Consults patients',
      defaultScope: 'facility',
    },
    {
      id: 'r2',
      key: 'custom_a',
      name: 'Custom A',
      isSystem: false,
      status: 'active',
      permissions: ['patient.read'],
    },
  ];
  const page = { pagination: { page: 1, limit: 10, total: 2, totalPages: 1 } };

  it('roles: lists, searches server-side (debounced) and opens the role page with its permissions', async () => {
    const fake = installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/roles': (c) =>
          ok(
            c.query.q
              ? ROLES.filter((r) => r.name.toLowerCase().startsWith(c.query.q.toLowerCase()))
              : ROLES,
            page,
          ),
        'GET /api/v1/roles/r1': ok(ROLES[0]),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByText('Doctor')).toBeInTheDocument();
    expect(screen.getByText('Custom A')).toBeInTheDocument();
    expect(fake.last('GET /api/v1/roles').query).toMatchObject({
      page: '1',
      limit: '10',
      sort: 'name',
    });

    await userEvent.type(screen.getByLabelText('Search roles'), 'cus');
    await waitFor(() => expect(fake.last('GET /api/v1/roles').query.q).toBe('cus'));
    await waitFor(() => expect(screen.queryByText('Doctor')).not.toBeInTheDocument());

    await userEvent.clear(screen.getByLabelText('Search roles'));
    await userEvent.click(await screen.findByText('Doctor'));
    expect(await screen.findByRole('heading', { name: 'Doctor' })).toBeInTheDocument();
    expect(await screen.findByText('patient.read')).toBeInTheDocument();
    expect(screen.getByText(/Reserved system role/)).toBeInTheDocument();
  });

  it('roles: sorting toggles the sort parameter sent to the API', async () => {
    const fake = installFakeApi(
      base({ [REFRESH]: ok(ROLE_ADMIN), 'GET /api/v1/roles': ok(ROLES, page) }),
    );
    renderApp({ path: '/admin/roles' });
    await screen.findByText('Doctor');
    await userEvent.click(
      within(screen.getByRole('columnheader', { name: /Role/ })).getByRole('button'),
    );
    await waitFor(() => expect(fake.last('GET /api/v1/roles').query.sort).toBe('-name'));
  });

  it('roles: shows the API error with a request reference and can retry', async () => {
    let fail500 = true;
    installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/roles': () =>
          fail500 ? fail(500, 'INTERNAL_ERROR', 'Server error') : ok(ROLES, page),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Server error');
    expect(screen.getByText(/req-test-err/)).toBeInTheDocument();
    fail500 = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Doctor')).toBeInTheDocument();
  });

  it('roles: an empty result set shows an empty state', async () => {
    installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/roles': ok([], {
          pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
        }),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByText('No roles match')).toBeInTheDocument();
  });

  it('permissions: filters are sent to the API and reset to page 1', async () => {
    const fake = installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/permissions': ok(
          [
            {
              id: 'p1',
              code: 'lab.result.verify',
              domain: 'lab',
              description: 'verify — lab result',
              phase: 5,
              status: 'planned',
            },
          ],
          {
            pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
          },
        ),
      }),
    );
    renderApp({ path: '/admin/permissions' });
    expect(await screen.findByText('lab.result.verify')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('Reserved')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Domain'), 'lab');
    await waitFor(() => expect(fake.last('GET /api/v1/permissions').query.domain).toBe('lab'));
  });

  it('audit log: filters become query parameters (dates as UTC day boundaries)', async () => {
    const fake = installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/audit/logs': ok(
          [
            {
              id: 'a1',
              event: 'AUTH_LOGIN',
              outcome: 'success',
              createdAt: '2026-10-03T08:00:00.000Z',
              actor: { userId: '66ff00000000000000000001' },
              context: { requestId: 'abcdef123456' },
            },
          ],
          {
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
          },
        ),
      }),
    );
    renderApp({ path: '/admin/audit' });
    expect(await screen.findByText('AUTH_LOGIN')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'security');
    await userEvent.type(screen.getByLabelText('From (UTC)'), '2026-10-01');
    await waitFor(() => {
      const q = fake.last('GET /api/v1/audit/logs').query;
      expect(q.category).toBe('security');
      expect(q.from).toBe('2026-10-01T00:00:00.000Z');
    });
  });

  it('security page: lists sessions and ends another device after confirmation', async () => {
    const fake = installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/auth/sessions': ok([
          {
            id: 's1',
            current: true,
            device: { name: 'Web browser', clientType: 'web' },
            ip: '10.0.0.1',
            lastUsedAt: '2026-10-03T08:00:00.000Z',
          },
          {
            id: 's2',
            current: false,
            device: { name: 'Pixel', clientType: 'mobile' },
            ip: '10.0.0.2',
            lastUsedAt: '2026-10-02T08:00:00.000Z',
          },
        ]),
        'DELETE /api/v1/auth/sessions/s2': noContent(),
      }),
    );
    renderApp({ path: '/account/security' });
    expect(await screen.findByText('This device')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog');
    expect(fake.count('DELETE /api/v1/auth/sessions/s2')).toBe(0); // nothing happens before confirmation
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(fake.count('DELETE /api/v1/auth/sessions/s2')).toBe(1));
    expect(await screen.findByText('Session ended')).toBeInTheDocument();
  });
});

describe('forced password change', () => {
  const restricted = session({ ...ROLE_ADMIN, mustChangePassword: true });

  it('locks the user into the change-password page until it is done', async () => {
    installFakeApi(
      base({
        [LOGIN]: ok(restricted),
        'GET /api/v1/auth/me': ok({ ...restricted, mustChangePassword: false }),
        'POST /api/v1/auth/change-password': noContent(),
      }),
    );
    renderApp({ path: '/login' });
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeInTheDocument();
    expect(screen.getByText(/must set a new password/)).toBeInTheDocument();
  });

  it('redirects other routes while a change is pending, then releases after success', async () => {
    const fake = installFakeApi(
      base({
        [REFRESH]: ok(restricted),
        'GET /api/v1/auth/me': ok({ ...restricted, mustChangePassword: false }),
        'POST /api/v1/auth/change-password': noContent(),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Current password/), 'old-password-123');
    await userEvent.type(screen.getByLabelText(/^New password/), 'a-brand-new-passphrase');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'a-brand-new-passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('heading', { name: /Welcome/ })).toBeInTheDocument();
    expect(fake.last('POST /api/v1/auth/change-password').body).toEqual({
      currentPassword: 'old-password-123',
      newPassword: 'a-brand-new-passphrase',
    });
  });

  it('validates locally (length, confirmation) and maps server-side policy errors to the field', async () => {
    installFakeApi(
      base({
        [REFRESH]: ok(restricted),
        'POST /api/v1/auth/change-password': fail(422, 'VALIDATION_ERROR', 'Invalid request', [
          { path: 'currentPassword', message: 'Current password is incorrect' },
        ]),
      }),
    );
    renderApp({ path: '/account/password' });
    await screen.findByRole('heading', { name: 'Change password' });
    await userEvent.type(screen.getByLabelText(/Current password/), 'x');
    await userEvent.type(screen.getByLabelText(/^New password/), 'short');
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'different');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByText('Use at least 12 characters')).toBeInTheDocument();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText(/^New password/));
    await userEvent.type(screen.getByLabelText(/^New password/), 'a-long-enough-pass');
    await userEvent.clear(screen.getByLabelText(/Confirm new password/));
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'a-long-enough-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
  });

  it('a server-side PASSWORD_CHANGE_REQUIRED response redirects an in-progress session', async () => {
    installFakeApi(
      base({
        [REFRESH]: ok(ROLE_ADMIN),
        'GET /api/v1/roles': fail(403, 'PASSWORD_CHANGE_REQUIRED'),
      }),
    );
    renderApp({ path: '/admin/roles' });
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeInTheDocument();
  });
});

describe('notification area and real-time status', () => {
  it('starts the socket after sign-in, stops it on sign-out, and shows an empty state', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN), 'POST /api/v1/auth/logout': noContent() }));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: /Welcome/ });
    expect(socketStub.last.started).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText('You’re all caught up')).toBeInTheDocument();
    expect(screen.getByText('Live updates on')).toBeInTheDocument();
    const manager = socketStub.last;

    await userEvent.click(screen.getByRole('button', { name: /Account menu/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(manager.stopped).toBe(true);
  });

  it('real-time notifications raise an unread badge and can be marked read', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: /Welcome/ });
    act(() =>
      socketStub.last.emit('notification.created', {
        id: 'n1',
        title: 'Lab result ready',
        message: 'CBC for patient 123',
      }),
    );
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await userEvent.click(bell);
    expect(screen.getByText('Lab result ready')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('shows the connection status when the socket drops', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: /Welcome/ });
    act(() => socketStub.last.setStatus('disconnected'));
    await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText('Live updates offline')).toBeInTheDocument();
  });

  it('does not open a socket for a user who must change their password', async () => {
    installFakeApi(base({ [REFRESH]: ok(session({ ...ROLE_ADMIN, mustChangePassword: true })) }));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: 'Change password' });
    expect(socketStub.managers.every((m) => m.stopped || !m.started)).toBe(true);
  });
});

describe('resilience', () => {
  it('a crashing page is contained by the error boundary and the shell keeps working', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    const Boom = () => {
      throw new Error('render failure');
    };
    const { routes } = await import('./routes.jsx');
    // Same route table, but the dashboard (index route inside the shell) throws while rendering.
    const shellRoute = routes[1].children[0];
    const crashing = [
      routes[0],
      {
        ...routes[1],
        children: [
          {
            ...shellRoute,
            children: [{ index: true, element: <Boom /> }, ...shellRoute.children.slice(1)],
          },
        ],
      },
      routes[2],
    ];
    renderApp({ path: '/', extraRoutes: crashing });
    expect(await screen.findByText('This page hit an unexpected error')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('theme preference is stored as a cosmetic setting and applied to the document', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/' });
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));
    await userEvent.selectOptions(screen.getByLabelText('Theme'), 'dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('hms.theme')).toBe('dark');
  });

  it('skip link and landmarks are present for keyboard / screen-reader users', async () => {
    installFakeApi(base({ [REFRESH]: ok(ROLE_ADMIN) }));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: /Welcome/ });
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
  });
});
