import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, ok, fail, noContent, session } from '../../test/fakeApi.js';
import { renderApp } from '../../test/render.jsx';

const REFRESH = 'POST /api/v1/auth/refresh';
const INFO = 'GET /api/v1';
const page = (total = 1) => ({ pagination: { page: 1, limit: 10, total, totalPages: 1 } });

const ORG_SCOPE = { organizationId: 'o1', facilityIds: [], departmentIds: [] };
const asUser = (permissions, { roleKey = 'hospital_admin', scope = ORG_SCOPE, id = 'me' } = {}) =>
  session({
    user: {
      id,
      email: 'admin@hospital.example',
      name: { first: 'Ana', last: 'Rao' },
      userType: 'staff',
      status: 'active',
      organizationId: 'o1',
    },
    permissions,
    grants: [{ roleId: 'r-admin', roleKey, scope }],
  });

const ALL = [
  'organization.read',
  'organization.update',
  'facility.read',
  'facility.create',
  'facility.update',
  'facility.deactivate',
  'department.read',
  'department.create',
  'department.update',
  'department.deactivate',
  'user.read',
  'user.create',
  'user.update',
  'user.deactivate',
  'user.reset_password',
  'role.read',
  'role.create',
  'role.update',
  'role.delete',
  'role.assign',
  'permission.read',
  'session.read',
  'session.revoke',
  'settings.read',
  'settings.update',
  'audit.read',
];
const ADMIN = asUser(ALL);

const base = (user, extra = {}) => ({
  [REFRESH]: ok(user),
  [INFO]: ok({ name: 'api', version: '9', apiVersion: 'v1' }),
  ...extra,
});

const FACILITIES = [
  {
    id: 'f1',
    organizationId: 'o1',
    name: 'Main Campus',
    code: 'MAIN',
    type: 'hospital',
    status: 'active',
    address: { city: 'Nashik' },
  },
  {
    id: 'f2',
    organizationId: 'o1',
    name: 'North Branch',
    code: 'NORTH',
    type: 'clinic',
    status: 'inactive',
    address: {},
  },
];
const DEPARTMENTS = [
  {
    id: 'd1',
    organizationId: 'o1',
    facilityId: 'f1',
    name: 'Cardiology',
    code: 'CARD',
    type: 'clinical',
    status: 'active',
    facility: { id: 'f1', name: 'Main Campus', code: 'MAIN' },
  },
];

describe('administration navigation and gates', () => {
  it('a facility administrator sees only what their permissions allow, in a stable order', async () => {
    const user = asUser(
      [
        'facility.read',
        'facility.update',
        'department.read',
        'user.read',
        'role.read',
        'permission.read',
        'session.read',
        'audit.read',
        'settings.read',
      ],
      {
        roleKey: 'facility_admin',
        scope: { organizationId: 'o1', facilityIds: ['f1'], departmentIds: [] },
      },
    );
    installFakeApi(base(user));
    renderApp({ path: '/' });
    await screen.findByRole('heading', { name: 'Welcome, Ana' });
    const links = within(screen.getByRole('navigation', { name: 'Main' }))
      .getAllByRole('link')
      .map((a) => a.textContent.trim());
    expect(links).toEqual([
      'Dashboard',
      'Admin overview',
      'Facilities',
      'Departments',
      'Users',
      'Roles',
      'Permissions',
      'Sessions',
      'Settings',
      'Audit log',
    ]);
    expect(links).not.toContain('Organization');
  });

  it.each([
    ['/admin/organization', 'organization.read'],
    ['/admin/facilities', 'facility.read'],
    ['/admin/departments', 'department.read'],
    ['/admin/users', 'user.read'],
    ['/admin/users/u1', 'user.read'],
    ['/admin/roles', 'role.read'],
    ['/admin/roles/r1', 'role.read'],
    ['/admin/sessions', 'session.read'],
    ['/admin/settings', 'settings.read'],
    ['/admin', 'organization.read'],
  ])('%s shows 403 without %s — and never calls the protected API', async (path) => {
    const fake = installFakeApi(base(asUser(['patient.read'])));
    renderApp({ path });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
    expect(
      fake.calls.filter((c) => c.url.includes('/api/v1/') && !c.url.includes('/auth/')),
    ).toHaveLength(0);
  });
});

describe('admin overview', () => {
  const SUMMARY = {
    generatedAt: new Date().toISOString(),
    organizations: { total: 1, active: 1 },
    facilities: { total: 2, active: 1 },
    departments: { total: 4, active: 4 },
    users: { total: 9, active: 8, inactive: 1 },
    roles: { total: 12, system: 9, custom: 3 },
    sessions: { active: 5 },
    recentActivity: [
      {
        id: 'e1',
        event: 'FACILITY_CREATED',
        outcome: 'success',
        createdAt: '2026-10-03T10:00:00Z',
      },
    ],
    securityEvents: {
      windowHours: 24,
      counts: {
        AUTH_LOGIN_FAILED: 3,
        AUTH_ACCOUNT_LOCKED: 0,
        ACCESS_DENIED: 1,
        AUTH_TOKEN_REUSE_DETECTED: 0,
      },
    },
    configuration: {
      complete: false,
      checklist: [
        {
          key: 'organization',
          label: 'Organization created',
          done: true,
          href: '/admin/organization',
        },
        {
          key: 'department',
          label: 'At least one active department',
          done: false,
          href: '/admin/departments',
        },
      ],
    },
  };

  it('shows foundation facts only, with the configuration checklist and recent activity', async () => {
    installFakeApi(base(ADMIN, { 'GET /api/v1/admin/summary': ok(SUMMARY) }));
    renderApp({ path: '/admin' });
    // wait for the summary itself (the word "Facilities" is also in the navigation, which renders first)
    expect(await screen.findAllByText('1 active')).toHaveLength(2); // organizations and facilities
    expect(screen.getByText('8 active · 1 inactive')).toBeInTheDocument();
    expect(
      screen.getByText('3 system · 3 custom'.replace('3 system', '9 system')),
    ).toBeInTheDocument();
    expect(screen.getByText('Setup incomplete')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'At least one active department' })).toHaveAttribute(
      'href',
      '/admin/departments',
    );
    expect(screen.getByText('Failed sign-ins')).toBeInTheDocument();
    expect(screen.getByText('FACILITY_CREATED')).toBeInTheDocument();
    // No invented business metrics.
    const page = within(screen.getByRole('main'));
    for (const word of [/occupancy/i, /revenue/i, /OPD/, /IPD/]) {
      expect(page.queryByText(word)).not.toBeInTheDocument();
    }
  });

  it('omits sections the API did not return, and shows an error state with retry', async () => {
    const { users, roles, sessions, ...rest } = SUMMARY;
    void users;
    void roles;
    void sessions;
    installFakeApi(base(ADMIN, { 'GET /api/v1/admin/summary': ok(rest) }));
    renderApp({ path: '/admin' });
    await screen.findByText('Facilities');
    expect(screen.queryByText('Active sessions')).not.toBeInTheDocument();
    expect(screen.queryByText(/inactive$/)).not.toBeInTheDocument(); // the users tile
  });

  it('shows an error state when the summary fails', async () => {
    installFakeApi(
      base(ADMIN, { 'GET /api/v1/admin/summary': fail(500, 'INTERNAL_ERROR', 'Boom') }),
    );
    renderApp({ path: '/admin' });
    expect(await screen.findByText('Could not load the overview')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('organization', () => {
  const ORG = {
    id: 'o1',
    name: 'Demo Hospital Group',
    code: 'DEMO',
    legalName: null,
    timezone: 'Asia/Kolkata',
    locale: 'en-IN',
    currency: 'INR',
    branding: { displayName: 'Demo', primaryColor: '#0f766e', tagline: null },
    contact: { email: 'info@demo.example', phone: null, website: null },
    address: { city: 'Nashik' },
    status: 'active',
    counts: { facilities: 2, activeFacilities: 2 },
    updatedAt: '2026-10-03T10:00:00Z',
  };
  const handlers = (extra = {}) =>
    base(ADMIN, {
      'GET /api/v1/organizations': ok([ORG], page()),
      'GET /api/v1/organizations/o1': ok(ORG),
      ...extra,
    });

  it('shows the profile; a hospital administrator has no create/deactivate controls', async () => {
    installFakeApi(handlers());
    renderApp({ path: '/admin/organization' });
    expect(await screen.findByText('Demo Hospital Group')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 facilities active')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit organization' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New organization' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('validates the form locally, then PATCHes only through the API and refreshes', async () => {
    const fake = installFakeApi(
      handlers({
        'PATCH /api/v1/organizations/o1': (c) => ok({ ...ORG, ...c.body }),
      }),
    );
    renderApp({ path: '/admin/organization' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit organization' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit organization' });

    const colour = within(dialog).getByLabelText('Primary colour');
    await userEvent.clear(colour);
    await userEvent.type(colour, 'teal');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByText(/6-digit hex colour/)).toBeInTheDocument();
    expect(fake.count('PATCH /api/v1/organizations/o1')).toBe(0);

    await userEvent.clear(colour);
    await userEvent.type(colour, '#112233');
    await userEvent.type(
      within(dialog).getByLabelText('Legal name'),
      'Demo Hospital Group Pvt Ltd',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(fake.count('PATCH /api/v1/organizations/o1')).toBe(1));
    const body = fake.last('PATCH /api/v1/organizations/o1').body;
    expect(body.branding.primaryColor).toBe('#112233');
    expect(body.legalName).toBe('Demo Hospital Group Pvt Ltd');
    expect(body.code).toBeUndefined(); // immutable, never sent
    expect(await screen.findByText('Organization updated')).toBeInTheDocument();
  });

  it('shows the server’s message when the API refuses (403) and keeps the dialog open', async () => {
    installFakeApi(
      handlers({
        'PATCH /api/v1/organizations/o1': fail(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action',
        ),
      }),
    );
    renderApp({ path: '/admin/organization' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit organization' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit organization' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByText(/do not have permission/)).toBeInTheDocument();
  });

  it('platform operators can create and deactivate (with a reason)', async () => {
    const platform = asUser([...ALL, 'organization.create', 'organization.deactivate'], {
      roleKey: 'super_admin',
      scope: { organizationId: null, facilityIds: [], departmentIds: [] },
    });
    const fake = installFakeApi(
      base(platform, {
        'GET /api/v1/organizations': ok([ORG], page()),
        'GET /api/v1/organizations/o1': ok(ORG),
        'POST /api/v1/organizations/o1/deactivate': ok({ ...ORG, status: 'inactive' }),
      }),
    );
    renderApp({ path: '/admin/organization' });
    expect(await screen.findByRole('button', { name: 'New organization' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate organization?' });
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Contract ended');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(fake.count('POST /api/v1/organizations/o1/deactivate')).toBe(1));
    expect(fake.last('POST /api/v1/organizations/o1/deactivate').body).toEqual({
      reason: 'Contract ended',
    });
  });
});

describe('facilities', () => {
  const handlers = (user = ADMIN, extra = {}) =>
    base(user, { 'GET /api/v1/facilities': ok(FACILITIES, page(2)), ...extra });

  it('lists with server-side search/filter parameters and an explicit empty state', async () => {
    const fake = installFakeApi(
      handlers(ADMIN, {
        'GET /api/v1/facilities': (c) => ok(c.query.q === 'zzz' ? [] : FACILITIES, page(2)),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    expect(await screen.findByText('Main Campus')).toBeInTheDocument();
    expect(fake.last('GET /api/v1/facilities').query).toMatchObject({
      page: '1',
      limit: '10',
      sort: 'name',
    });

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'inactive');
    await waitFor(() => expect(fake.last('GET /api/v1/facilities').query.status).toBe('inactive'));
    await userEvent.type(screen.getByLabelText('Search facilities'), 'zzz');
    await waitFor(() => expect(fake.last('GET /api/v1/facilities').query.q).toBe('zzz'));
    expect(await screen.findByText('No facilities found')).toBeInTheDocument();
  });

  it('creates a facility: validates first, then POSTs without any organization id (server derives it)', async () => {
    const fake = installFakeApi(
      handlers(ADMIN, {
        'POST /api/v1/facilities': (c) => ok({ id: 'f9', ...c.body, status: 'active' }),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    await screen.findByText('Main Campus');
    await userEvent.click(screen.getByRole('button', { name: 'New facility' }));
    const dialog = await screen.findByRole('dialog', { name: 'New facility' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create facility' }));
    expect(within(dialog).getByText('Enter the facility name (2+ characters)')).toBeInTheDocument();
    expect(within(dialog).getByText(/2–20 letters/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/facilities')).toBe(0);

    await userEvent.type(within(dialog).getByLabelText(/Facility name/), 'Dindori Clinic');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'din');
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'clinic');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create facility' }));

    await waitFor(() => expect(fake.count('POST /api/v1/facilities')).toBe(1));
    const body = fake.last('POST /api/v1/facilities').body;
    expect(body).toMatchObject({ name: 'Dindori Clinic', code: 'din', type: 'clinic' });
    expect('organizationId' in body).toBe(false);
    expect(await screen.findByText('Facility created')).toBeInTheDocument();
    await waitFor(() => expect(fake.count('GET /api/v1/facilities')).toBeGreaterThan(1));
  });

  it('shows a duplicate-code conflict on the code field', async () => {
    installFakeApi(
      handlers(ADMIN, {
        'POST /api/v1/facilities': fail(
          409,
          'CONFLICT',
          'A facility with this code already exists',
          [
            {
              path: 'code',
              message: 'A facility with this code already exists',
              code: 'duplicate',
            },
          ],
        ),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    await screen.findByText('Main Campus');
    await userEvent.click(screen.getByRole('button', { name: 'New facility' }));
    const dialog = await screen.findByRole('dialog', { name: 'New facility' });
    await userEvent.type(within(dialog).getByLabelText(/Facility name/), 'Copy');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'MAIN');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create facility' }));
    expect(
      await within(dialog).findByText('A facility with this code already exists'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Code/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('detail dialog: deactivate asks for confirmation and a reason, then calls the API', async () => {
    const fake = installFakeApi(
      handlers(ADMIN, {
        'GET /api/v1/facilities/f1': ok({
          ...FACILITIES[0],
          organization: { id: 'o1', name: 'Demo', code: 'DEMO' },
          counts: { departments: 3, activeDepartments: 0 },
          contact: {},
        }),
        'POST /api/v1/facilities/f1/deactivate': ok({ ...FACILITIES[0], status: 'inactive' }),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    await userEvent.click(await screen.findByText('Main Campus'));
    const detail = await screen.findByRole('dialog', { name: 'Main Campus' });
    expect(await within(detail).findByText(/0 active of 3/)).toBeInTheDocument();
    await userEvent.click(within(detail).getByRole('button', { name: 'Deactivate' }));
    const confirm = await screen.findByRole('dialog', { name: 'Deactivate facility?' });
    expect(fake.count('POST /api/v1/facilities/f1/deactivate')).toBe(0);
    await userEvent.type(within(confirm).getByLabelText(/Reason/), 'Renovation');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(fake.count('POST /api/v1/facilities/f1/deactivate')).toBe(1));
    expect(fake.last('POST /api/v1/facilities/f1/deactivate').body).toEqual({
      reason: 'Renovation',
    });
  });

  it('a conflict while deactivating (children still active) is shown inside the confirmation dialog', async () => {
    installFakeApi(
      handlers(ADMIN, {
        'GET /api/v1/facilities/f1': ok({
          ...FACILITIES[0],
          counts: { departments: 3, activeDepartments: 3 },
          contact: {},
        }),
        'POST /api/v1/facilities/f1/deactivate': fail(
          409,
          'CONFLICT',
          'Deactivate its 3 active departments first',
        ),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    await userEvent.click(await screen.findByText('Main Campus'));
    const detail = await screen.findByRole('dialog', { name: 'Main Campus' });
    await userEvent.click(await within(detail).findByRole('button', { name: 'Deactivate' }));
    const confirm = await screen.findByRole('dialog', { name: 'Deactivate facility?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    expect(
      await within(confirm).findByText('Deactivate its 3 active departments first'),
    ).toBeInTheDocument();
  });

  it('read-only users see no create/edit/deactivate controls', async () => {
    installFakeApi(
      handlers(asUser(['facility.read']), {
        'GET /api/v1/facilities/f1': ok({
          ...FACILITIES[0],
          counts: { departments: 1, activeDepartments: 1 },
          contact: {},
        }),
      }),
    );
    renderApp({ path: '/admin/facilities' });
    await userEvent.click(await screen.findByText('Main Campus'));
    const detail = await screen.findByRole('dialog', { name: 'Main Campus' });
    await within(detail).findByText(/1 active of 1/);
    expect(screen.queryByRole('button', { name: 'New facility' })).not.toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('shows an error state with retry when the list fails', async () => {
    installFakeApi(
      handlers(ADMIN, { 'GET /api/v1/facilities': fail(500, 'INTERNAL_ERROR', 'Boom') }),
    );
    renderApp({ path: '/admin/facilities' });
    expect(await screen.findByText('Could not load data')).toBeInTheDocument();
  });
});

describe('departments', () => {
  it('filters by facility from the URL and creates under a chosen facility', async () => {
    const fake = installFakeApi(
      base(ADMIN, {
        'GET /api/v1/departments': ok(DEPARTMENTS, page()),
        'GET /api/v1/facilities': ok(FACILITIES, page(2)),
        'POST /api/v1/departments': (c) => ok({ id: 'd9', ...c.body }),
      }),
    );
    renderApp({ path: '/admin/departments?facilityId=f1' });
    expect(await screen.findByText('Cardiology')).toBeInTheDocument();
    expect(fake.last('GET /api/v1/departments').query.facilityId).toBe('f1');

    await userEvent.click(screen.getByRole('button', { name: 'New department' }));
    const dialog = await screen.findByRole('dialog', { name: 'New department' });
    expect(within(dialog).getByLabelText(/Facility/)).toHaveValue('f1'); // pre-selected from the filter
    await userEvent.type(within(dialog).getByLabelText(/Department name/), 'Telemedicine');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'TELE');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create department' }));
    await waitFor(() => expect(fake.count('POST /api/v1/departments')).toBe(1));
    expect(fake.last('POST /api/v1/departments').body).toMatchObject({
      facilityId: 'f1',
      name: 'Telemedicine',
      code: 'TELE',
    });
  });

  it('requires a facility before creating', async () => {
    const fake = installFakeApi(
      base(ADMIN, {
        'GET /api/v1/departments': ok(DEPARTMENTS, page()),
        'GET /api/v1/facilities': ok(FACILITIES, page(2)),
      }),
    );
    renderApp({ path: '/admin/departments' });
    await screen.findByText('Cardiology');
    await userEvent.click(screen.getByRole('button', { name: 'New department' }));
    const dialog = await screen.findByRole('dialog', { name: 'New department' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create department' }));
    expect(within(dialog).getByText('Choose the facility')).toBeInTheDocument();
    expect(fake.count('POST /api/v1/departments')).toBe(0);
  });
});

describe('users', () => {
  const USERS = [
    {
      id: 'u2',
      email: 'doc@hospital.example',
      name: { first: 'Asha', last: 'Rao' },
      userType: 'staff',
      status: 'active',
      roles: [{ id: 'r-doc', key: 'doctor', name: 'Doctor' }],
      lastLoginAt: null,
    },
  ];
  const ROLES = [
    {
      id: 'r-doc',
      key: 'doctor',
      name: 'Doctor',
      isSystem: true,
      status: 'active',
      defaultScope: 'facility',
      organizationId: null,
      permissions: ['patient.read'],
    },
    {
      id: 'r-nurse',
      key: 'nurse',
      name: 'Nurse',
      isSystem: true,
      status: 'active',
      defaultScope: 'department',
      organizationId: null,
      permissions: ['patient.read'],
    },
  ];
  const lists = (extra = {}) =>
    base(ADMIN, {
      'GET /api/v1/users': ok(USERS, page()),
      'GET /api/v1/roles': ok(ROLES, page(2)),
      'GET /api/v1/facilities': ok(FACILITIES.slice(0, 1), page()),
      'GET /api/v1/departments': ok(DEPARTMENTS, page()),
      ...extra,
    });

  const DETAIL = {
    id: 'u2',
    email: 'doc@hospital.example',
    name: { first: 'Asha', last: 'Rao' },
    phone: null,
    userType: 'staff',
    status: 'active',
    organizationId: 'o1',
    staffProfile: {
      employeeId: 'E-2',
      designation: 'Cardiologist',
      facilityId: 'f1',
      departmentId: 'd1',
      facility: { id: 'f1', name: 'Main Campus' },
      department: { id: 'd1', name: 'Cardiology' },
    },
    locked: false,
    lockedByAdministrator: false,
    mustChangePassword: false,
    lastLoginAt: null,
    createdAt: '2026-10-01T00:00:00Z',
    roleAssignments: [
      {
        id: 'a1',
        role: { id: 'r-doc', key: 'doctor', name: 'Doctor', isSystem: true, status: 'active' },
        scope: {
          organizationId: 'o1',
          facilityIds: ['f1'],
          departmentIds: ['d1'],
          platformWide: false,
          organization: { id: 'o1', name: 'Demo' },
          facilities: [{ id: 'f1', name: 'Main Campus' }],
          departments: [{ id: 'd1', name: 'Cardiology' }],
        },
        assignedAt: '2026-10-01T00:00:00Z',
      },
    ],
    capabilities: {
      isSelf: false,
      canUpdate: true,
      canDeactivate: true,
      canResetPassword: true,
      canAssignRoles: true,
      canRevokeSessions: true,
    },
  };
  const detailHandlers = (over = {}, extra = {}) =>
    lists({
      'GET /api/v1/users/u2': ok({ ...DETAIL, ...over }),
      'GET /api/v1/users/u2/sessions': ok([]),
      ...extra,
    });

  it('lists users with roles, server-side filters, and rows that open the user', async () => {
    const fake = installFakeApi(lists());
    renderApp({ path: '/admin/users' });
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('doc@hospital.example')).toBeInTheDocument();
    expect(screen.getAllByText('Doctor').length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'r-doc');
    await waitFor(() => expect(fake.last('GET /api/v1/users').query.roleId).toBe('r-doc'));
    await userEvent.selectOptions(screen.getByLabelText('Facility'), 'f1');
    await waitFor(() => expect(fake.last('GET /api/v1/users').query.facilityId).toBe('f1'));
    expect(fake.last('GET /api/v1/users').query.page).toBe('1');
  });

  it('creates a user, shows the one-time temporary password once, then opens the new user', async () => {
    const fake = installFakeApi(
      lists({
        'POST /api/v1/users': ok({
          user: { id: 'u9', name: { first: 'Nia', last: null }, email: 'nia@hospital.example' },
          temporaryPassword: 'Tmp-Pass-Value-123',
        }),
        'GET /api/v1/users/u9': ok({
          ...DETAIL,
          id: 'u9',
          name: { first: 'Nia', last: null },
          email: 'nia@hospital.example',
          roleAssignments: [],
        }),
        'GET /api/v1/users/u9/sessions': ok([]),
      }),
    );
    renderApp({ path: '/admin/users' });
    await screen.findByText('Asha Rao');
    await userEvent.click(screen.getByRole('button', { name: 'New user' }));
    const dialog = await screen.findByRole('dialog', { name: 'New user' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create user' }));
    expect(within(dialog).getByText('Enter the first name')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a valid email address')).toBeInTheDocument();
    expect(fake.count('POST /api/v1/users')).toBe(0);

    await userEvent.type(within(dialog).getByLabelText(/First name/), 'Nia');
    await userEvent.type(within(dialog).getByLabelText(/Email/), 'nia@hospital.example');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create user' }));

    await waitFor(() => expect(fake.count('POST /api/v1/users')).toBe(1));
    const body = fake.last('POST /api/v1/users').body;
    expect(body).toMatchObject({
      email: 'nia@hospital.example',
      name: { first: 'Nia', last: null },
      userType: 'staff',
      roleAssignments: [],
    });
    expect('organizationId' in body).toBe(false);
    const secret = await screen.findByTestId('temporary-password');
    expect(secret).toHaveTextContent('Tmp-Pass-Value-123');

    await userEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    expect(await screen.findByRole('heading', { name: 'Nia' })).toBeInTheDocument();
    expect(screen.queryByText('Tmp-Pass-Value-123')).not.toBeInTheDocument();
  });

  it('a duplicate email is reported on the email field', async () => {
    installFakeApi(
      lists({
        'POST /api/v1/users': fail(409, 'CONFLICT', 'A user with this email already exists', [
          { path: 'email', message: 'Email already registered', code: 'duplicate' },
        ]),
      }),
    );
    renderApp({ path: '/admin/users' });
    await screen.findByText('Asha Rao');
    await userEvent.click(screen.getByRole('button', { name: 'New user' }));
    const dialog = await screen.findByRole('dialog', { name: 'New user' });
    await userEvent.type(within(dialog).getByLabelText(/First name/), 'Dup');
    await userEvent.type(within(dialog).getByLabelText(/Email/), 'doc@hospital.example');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create user' }));
    expect(await within(dialog).findByText('Email already registered')).toBeInTheDocument();
  });

  it('detail shows the profile, staff placement by name, and role assignments with their scope', async () => {
    installFakeApi(detailHandlers());
    renderApp({ path: '/admin/users/u2' });
    expect(await screen.findByRole('heading', { name: 'Asha Rao' })).toBeInTheDocument();
    expect(screen.getByText('E-2')).toBeInTheDocument();
    const roles = screen.getByRole('table', { name: 'Role assignments' });
    expect(within(roles).getByText('Doctor')).toBeInTheDocument();
    expect(within(roles).getByText('Cardiology · Main Campus')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign role' })).toBeInTheDocument();
    expect(await screen.findByText('No active sessions')).toBeInTheDocument();
  });

  it('removing a role asks for confirmation first, then calls the API', async () => {
    const fake = installFakeApi(
      detailHandlers(
        {},
        { 'DELETE /api/v1/users/u2/role-assignments/a1': ok({ roleAssignments: [] }) },
      ),
    );
    renderApp({ path: '/admin/users/u2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this role?' });
    expect(fake.count('DELETE /api/v1/users/u2/role-assignments/a1')).toBe(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove role' }));
    await waitFor(() => expect(fake.count('DELETE /api/v1/users/u2/role-assignments/a1')).toBe(1));
  });

  it('assigns a role at department scope: facility, then departments, sent as explicit ids', async () => {
    const fake = installFakeApi(
      detailHandlers(
        {},
        {
          'POST /api/v1/users/u2/role-assignments': ok({ assignmentId: 'a2', roleAssignments: [] }),
        },
      ),
    );
    renderApp({ path: '/admin/users/u2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Assign role' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign role' }));
    expect(within(dialog).getByText('Choose a role')).toBeInTheDocument();

    await userEvent.selectOptions(within(dialog).getByLabelText(/^Role/), 'r-nurse');
    // The role's usual level (department) is preselected.
    expect(within(dialog).getByLabelText('Applies to')).toHaveValue('department');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign role' }));
    expect(
      await within(dialog).findByText('Choose the facility of the department'),
    ).toBeInTheDocument();
    expect(fake.count('POST /api/v1/users/u2/role-assignments')).toBe(0);

    await userEvent.selectOptions(within(dialog).getByLabelText('Facility'), 'f1');
    await userEvent.click(await within(dialog).findByLabelText(/Cardiology/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign role' }));
    await waitFor(() => expect(fake.count('POST /api/v1/users/u2/role-assignments')).toBe(1));
    expect(fake.last('POST /api/v1/users/u2/role-assignments').body).toEqual({
      roleId: 'r-nurse',
      scope: { organizationId: 'o1', facilityIds: ['f1'], departmentIds: ['d1'] },
    });
  });

  it('a hospital-scoped administrator is not offered organization-wide scope when they only hold a facility', async () => {
    const facAdmin = asUser(ALL, {
      roleKey: 'facility_admin',
      scope: { organizationId: 'o1', facilityIds: ['f1'], departmentIds: [] },
    });
    installFakeApi({
      ...detailHandlers(),
      [REFRESH]: ok(facAdmin),
    });
    renderApp({ path: '/admin/users/u2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Assign role' });
    const levels = within(within(dialog).getByLabelText('Applies to'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(levels).toEqual(['Specific facilities', 'One department']);
  });

  it('surfaces a 403 from the API when an action is refused, inside the confirmation dialog', async () => {
    installFakeApi(
      detailHandlers(
        {},
        {
          'POST /api/v1/users/u2/deactivate': fail(
            403,
            'FORBIDDEN',
            'You do not have permission to perform this action',
          ),
        },
      ),
    );
    renderApp({ path: '/admin/users/u2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate this user?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(await within(dialog).findByText(/do not have permission/)).toBeInTheDocument();
  });

  it('your own account and users outside your authority show no change controls', async () => {
    installFakeApi(
      detailHandlers({
        capabilities: {
          isSelf: true,
          canUpdate: false,
          canDeactivate: false,
          canResetPassword: false,
          canAssignRoles: false,
          canRevokeSessions: true,
        },
      }),
    );
    renderApp({ path: '/admin/users/u2' });
    expect(await screen.findByText(/This is your own account/)).toBeInTheDocument();
    for (const name of [
      'Edit profile',
      'Reset password',
      'Deactivate',
      'Lock',
      'Assign role',
      'Remove',
      'Change scope',
    ]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('lock and reset-password flows: reset shows the new temporary password once', async () => {
    const fake = installFakeApi(
      detailHandlers(
        {},
        {
          'POST /api/v1/users/u2/lock': ok({}),
          'POST /api/v1/users/u2/reset-password': ok({ temporaryPassword: 'Reset-Pass-Value-9' }),
        },
      ),
    );
    renderApp({ path: '/admin/users/u2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Lock' }));
    const lock = await screen.findByRole('dialog', { name: 'Lock this account?' });
    await userEvent.type(within(lock).getByLabelText(/Reason/), 'investigation');
    await userEvent.click(within(lock).getByRole('button', { name: 'Lock account' }));
    await waitFor(() => expect(fake.count('POST /api/v1/users/u2/lock')).toBe(1));
    expect(fake.last('POST /api/v1/users/u2/lock').body).toEqual({ reason: 'investigation' });

    await userEvent.click(await screen.findByRole('button', { name: 'Reset password' }));
    const reset = await screen.findByRole('dialog', { name: 'Reset password?' });
    await userEvent.click(within(reset).getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByTestId('temporary-password')).toHaveTextContent('Reset-Pass-Value-9');
  });

  it('unknown or out-of-scope user ids show a not-found state', async () => {
    installFakeApi(lists({ 'GET /api/v1/users/zzz': fail(404, 'NOT_FOUND', 'User not found') }));
    renderApp({ path: '/admin/users/zzz' });
    expect(
      await screen.findByText('User not found', { selector: '.state__title' }),
    ).toBeInTheDocument();
  });

  it('sessions of the user can be revoked individually', async () => {
    const fake = installFakeApi(
      detailHandlers(
        {},
        {
          'GET /api/v1/users/u2/sessions': ok([
            {
              id: 's1',
              device: { clientType: 'web', platform: 'macOS' },
              ip: '10.0.0.5',
              lastUsedAt: '2026-10-03T10:00:00Z',
              status: 'active',
            },
          ]),
          'DELETE /api/v1/sessions/s1': ok({ revoked: 1 }),
        },
      ),
    );
    renderApp({ path: '/admin/users/u2' });
    const table = await screen.findByRole('table', { name: 'Active sessions' });
    expect(await within(table).findByText('10.0.0.5')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog', { name: 'End this session?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke session' }));
    await waitFor(() => expect(fake.count('DELETE /api/v1/sessions/s1')).toBe(1));
  });
});

describe('roles and permissions', () => {
  const SYSTEM = {
    id: 'r-doc',
    key: 'doctor',
    name: 'Doctor',
    isSystem: true,
    status: 'active',
    defaultScope: 'facility',
    organizationId: null,
    permissions: ['patient.read', 'emr.note.read'],
    description: 'Consults',
    assignmentCount: 4,
    organization: null,
    updatedAt: '2026-10-01T00:00:00Z',
  };
  const CUSTOM = {
    ...SYSTEM,
    id: 'r-custom',
    key: 'ward_clerk',
    name: 'Ward Clerk',
    isSystem: false,
    organizationId: 'o1',
    permissions: ['patient.read'],
    assignmentCount: 0,
    organization: { id: 'o1', name: 'Demo' },
  };

  it('creates a custom role from the shared catalog; empty selections are rejected locally', async () => {
    const fake = installFakeApi(
      base(ADMIN, {
        'GET /api/v1/roles': ok([SYSTEM], page()),
        'POST /api/v1/roles': (c) => ok({ ...CUSTOM, ...c.body, id: 'r9' }),
        'GET /api/v1/roles/r9': ok({ ...CUSTOM, id: 'r9', name: 'Ward Clerk' }),
      }),
    );
    renderApp({ path: '/admin/roles' });
    await screen.findByText('Doctor');
    await userEvent.click(screen.getByRole('button', { name: 'New custom role' }));
    const dialog = await screen.findByRole('dialog', { name: 'New custom role' });
    await userEvent.type(within(dialog).getByLabelText(/Role name/), 'Ward Clerk');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create role' }));
    expect(await within(dialog).findByText('Choose at least one permission')).toBeInTheDocument();
    expect(fake.count('POST /api/v1/roles')).toBe(0);

    await userEvent.click(within(dialog).getByLabelText(/^patient\.read/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create role' }));
    await waitFor(() => expect(fake.count('POST /api/v1/roles')).toBe(1));
    expect(fake.last('POST /api/v1/roles').body).toMatchObject({
      name: 'Ward Clerk',
      permissions: ['patient.read'],
      defaultScope: 'facility',
    });
    expect(await screen.findByRole('heading', { name: 'Ward Clerk' })).toBeInTheDocument();
  });

  it('administrative permissions the administrator does not hold cannot be selected', async () => {
    installFakeApi(base(ADMIN, { 'GET /api/v1/roles': ok([SYSTEM], page()) }));
    renderApp({ path: '/admin/roles' });
    await screen.findByText('Doctor');
    await userEvent.click(screen.getByRole('button', { name: 'New custom role' }));
    const dialog = await screen.findByRole('dialog', { name: 'New custom role' });
    expect(within(dialog).getByLabelText(/^organization\.create/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^user\.create/)).toBeEnabled(); // held
    expect(within(dialog).getByLabelText(/^patient\.read/)).toBeEnabled(); // clinical: not restricted
    // Filtering narrows the list.
    await userEvent.type(within(dialog).getByLabelText('Filter permissions'), 'lab.result');
    expect(within(dialog).queryByLabelText(/^patient\.read/)).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^lab\.result\.verify/)).toBeInTheDocument();
  });

  it('a system role page is read-only: reserved banner, clone only', async () => {
    installFakeApi(base(ADMIN, { 'GET /api/v1/roles/r-doc': ok(SYSTEM) }));
    renderApp({ path: '/admin/roles/r-doc' });
    expect(await screen.findByText(/Reserved system role/)).toBeInTheDocument();
    expect(screen.getByText('4 assignments')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clone' })).toBeInTheDocument();
    for (const name of ['Edit', 'Deactivate', 'Delete']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('a custom role can be edited, deactivated and deleted — delete asks for confirmation', async () => {
    const fake = installFakeApi(
      base(ADMIN, {
        'GET /api/v1/roles/r-custom': ok(CUSTOM),
        'GET /api/v1/roles': ok([CUSTOM], page()),
        'DELETE /api/v1/roles/r-custom': noContent(),
      }),
    );
    renderApp({ path: '/admin/roles/r-custom' });
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this role?' });
    expect(fake.count('DELETE /api/v1/roles/r-custom')).toBe(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete role' }));
    await waitFor(() => expect(fake.count('DELETE /api/v1/roles/r-custom')).toBe(1));
    expect(await screen.findByRole('heading', { name: 'Roles' })).toBeInTheDocument();
  });

  it('deleting a role that is in use shows the server’s conflict inside the dialog', async () => {
    installFakeApi(
      base(ADMIN, {
        'GET /api/v1/roles/r-custom': ok({ ...CUSTOM, assignmentCount: 2 }),
        'DELETE /api/v1/roles/r-custom': fail(409, 'CONFLICT', 'Role is assigned to 2 users'),
      }),
    );
    renderApp({ path: '/admin/roles/r-custom' });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this role?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete role' }));
    expect(await within(dialog).findByText('Role is assigned to 2 users')).toBeInTheDocument();
  });

  it('permission catalog rows reveal which visible roles hold the permission', async () => {
    installFakeApi(
      base(ADMIN, {
        'GET /api/v1/permissions': ok(
          [
            {
              code: 'user.read',
              domain: 'user',
              description: 'View users',
              phase: 1,
              status: 'active',
            },
          ],
          page(),
        ),
        'GET /api/v1/permissions/user.read': ok({
          code: 'user.read',
          description: 'View users',
          roles: [
            {
              id: 'r1',
              key: 'hospital_admin',
              name: 'Hospital Admin',
              isSystem: true,
              status: 'active',
            },
          ],
        }),
      }),
    );
    renderApp({ path: '/admin/permissions' });
    await userEvent.click(await screen.findByText('user.read'));
    const dialog = await screen.findByRole('dialog', { name: 'user.read' });
    expect(await within(dialog).findByRole('link', { name: 'Hospital Admin' })).toHaveAttribute(
      'href',
      '/admin/roles/r1',
    );
  });
});

describe('sessions', () => {
  const SESSION = {
    id: 's1',
    userId: 'u2',
    user: { id: 'u2', email: 'doc@hospital.example', name: { first: 'Asha', last: 'Rao' } },
    device: { clientType: 'web', platform: 'macOS' },
    ip: '10.0.0.5',
    createdAt: '2026-10-03T09:00:00Z',
    lastUsedAt: '2026-10-03T10:00:00Z',
    status: 'active',
  };

  it('lists active sessions server-side, switches to revoked, and revokes with confirmation', async () => {
    const fake = installFakeApi(
      base(ADMIN, {
        'GET /api/v1/sessions': (c) => ok(c.query.status === 'revoked' ? [] : [SESSION], page()),
        'DELETE /api/v1/sessions/s1': ok({ revoked: 1 }),
      }),
    );
    renderApp({ path: '/admin/sessions' });
    expect(await screen.findByText('doc@hospital.example')).toBeInTheDocument();
    expect(fake.last('GET /api/v1/sessions').query).toMatchObject({
      status: 'active',
      sort: '-lastUsedAt',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke this session?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke session' }));
    await waitFor(() => expect(fake.count('DELETE /api/v1/sessions/s1')).toBe(1));

    await userEvent.selectOptions(screen.getByLabelText('Show'), 'revoked');
    expect(await screen.findByText('No revoked sessions')).toBeInTheDocument();
  });

  it('read-only session viewers get no revoke button', async () => {
    installFakeApi(
      base(asUser(['session.read']), { 'GET /api/v1/sessions': ok([SESSION], page()) }),
    );
    renderApp({ path: '/admin/sessions' });
    await screen.findByText('doc@hospital.example');
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  });
});

describe('settings', () => {
  const hours = {
    mon: { open: '09:00', close: '17:00' },
    tue: { open: '09:00', close: '17:00' },
    wed: { open: '09:00', close: '17:00' },
    thu: { open: '09:00', close: '17:00' },
    fri: { open: '09:00', close: '17:00' },
    sat: { closed: true },
    sun: { closed: true },
  };
  const SETTINGS = [
    {
      key: 'hospital.working_hours',
      value: hours,
      source: 'default',
      overriddenHere: false,
      default: hours,
    },
  ];
  const POLICY = {
    editable: false,
    source: 'environment',
    note: 'These limits are deployment configuration.',
    password: {
      minLength: 12,
      maxLength: 128,
      hashing: 'scrypt',
      rules: ['Must differ from the current password'],
    },
    lockout: { maxFailedAttempts: 5, durationMinutes: 15 },
    session: { accessTokenMinutes: 15, idleTimeoutDays: 14, absoluteLifetimeDays: 30 },
  };
  const handlers = (user = ADMIN, extra = {}) =>
    base(user, {
      'GET /api/v1/settings': ok(SETTINGS),
      'GET /api/v1/settings/security-policy': ok(POLICY),
      'GET /api/v1/facilities': ok(FACILITIES.slice(0, 1), page()),
      ...extra,
    });

  it('shows working hours and the read-only security policy', async () => {
    installFakeApi(handlers());
    renderApp({ path: '/admin/settings' });
    expect(await screen.findByText('Using the system default')).toBeInTheDocument();
    expect(await screen.findByText('12 characters')).toBeInTheDocument();
    expect(screen.getByText(/Read-only/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open organization profile' })).toHaveAttribute(
      'href',
      '/admin/organization',
    );
  });

  it('rejects closing-before-opening locally, then saves the typed value', async () => {
    const fake = installFakeApi(
      handlers(ADMIN, {
        'PUT /api/v1/settings/hospital.working_hours': (c) =>
          ok({ key: 'hospital.working_hours', value: c.body.value }),
      }),
    );
    renderApp({ path: '/admin/settings' });
    await screen.findByText('Using the system default');
    fireEvent.change(screen.getByLabelText('Monday closes'), { target: { value: '08:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save working hours' }));
    expect(
      await screen.findByText(/Monday: opening time must be before closing time/),
    ).toBeInTheDocument();
    expect(fake.count('PUT /api/v1/settings/hospital.working_hours')).toBe(0);

    fireEvent.change(screen.getByLabelText('Monday closes'), { target: { value: '20:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save working hours' }));
    await waitFor(() => expect(fake.count('PUT /api/v1/settings/hospital.working_hours')).toBe(1));
    const sent = fake.last('PUT /api/v1/settings/hospital.working_hours').body;
    expect(sent.organizationId).toBe('o1');
    expect(sent.value.mon).toEqual({ open: '09:00', close: '20:00' });
    expect(sent.value.sat).toEqual({ closed: true });
  });

  it('without settings.update the editor is read-only', async () => {
    installFakeApi(handlers(asUser(['settings.read', 'facility.read'])));
    renderApp({ path: '/admin/settings' });
    await screen.findByText('Using the system default');
    expect(screen.queryByRole('button', { name: 'Save working hours' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Monday opens')).toBeDisabled();
    expect(screen.getByText(/view these settings but not change them/)).toBeInTheDocument();
  });
});
