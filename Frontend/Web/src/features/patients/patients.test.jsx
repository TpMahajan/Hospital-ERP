import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { installFakeApi, ok, fail, noContent, session } from '../../test/fakeApi.js';
import { renderApp } from '../../test/render.jsx';

const REFRESH = 'POST /api/v1/auth/refresh';
const INFO = 'GET /api/v1';
const page = (total = 1) => ({ pagination: { page: 1, limit: 10, total, totalPages: 1 } });

const asUser = (
  permissions,
  scope = { organizationId: 'o1', facilityIds: ['f1'], departmentIds: [] },
) =>
  session({
    user: {
      id: 'me',
      email: 'rec@hospital.example',
      name: { first: 'Rina', last: 'M' },
      userType: 'staff',
      status: 'active',
      organizationId: 'o1',
    },
    permissions,
    grants: [{ roleId: 'r1', roleKey: 'records', scope }],
  });
const RECORDS = asUser([
  'patient.read',
  'patient.create',
  'patient.update',
  'patient.archive',
  'patient.merge',
  'file.read',
  'file.upload',
  'file.delete',
  'audit.read',
]);
const FRONT = asUser(['patient.read', 'patient.create', 'patient.update']);
const base = (user, extra = {}) => ({
  [REFRESH]: ok(user),
  [INFO]: ok({ name: 'api', version: '9', apiVersion: 'v1' }),
  ...extra,
});

const OPTIONS = {
  facilities: [{ id: 'f1', name: 'Main Campus', code: 'MAIN', organizationId: 'o1' }],
  genders: [
    { code: 'male', label: 'Male' },
    { code: 'female', label: 'Female' },
    { code: 'other', label: 'Other' },
    { code: 'unknown', label: 'Unknown' },
  ],
  identifierTypes: [
    { code: 'government_id', label: 'Government ID', unique: true, sensitive: true },
    { code: 'insurance_id', label: 'Insurance ID', unique: false, sensitive: false },
  ],
};

const ROW = (over = {}) => ({
  id: 'p1',
  mrn: 'DEMO-000001',
  status: 'active',
  displayName: 'Aarav Kulkarni',
  name: { first: 'Aarav', last: 'Kulkarni' },
  gender: 'male',
  dateOfBirth: '1984-03-14',
  dobPrecision: 'exact',
  age: { years: 42, display: '42 y', approximate: false },
  mobileMasked: '********0001',
  facilities: [{ id: 'f1', name: 'Main Campus' }],
  lastActivityAt: '2026-10-03T10:00:00Z',
  createdAt: '2026-10-03T10:00:00Z',
  ...over,
});

const DETAIL = (over = {}) => ({
  ...ROW(),
  organizationId: 'o1',
  bloodGroup: 'B+',
  contact: {
    mobile: '+919000000001',
    mobileMasked: '********0001',
    alternatePhone: null,
    email: 'a@p.example',
    address: { city: 'Nashik' },
  },
  identifiers: [
    {
      id: 'i1',
      type: 'government_id',
      value: '****7890',
      masked: true,
      status: 'active',
      unique: true,
    },
  ],
  contacts: [
    {
      id: 'c1',
      kind: 'emergency',
      name: 'Meera',
      relationship: 'spouse',
      phone: '+919000000101',
      priority: 1,
      status: 'active',
    },
  ],
  insurance: [],
  medical: {
    allergies: [{ id: 'a1', substance: 'Penicillin', severity: 'severe', status: 'active' }],
    alerts: [{ id: 'al1', text: 'Needs interpreter', severity: 'warning' }],
    conditions: [],
    emergencyNotes: null,
  },
  photoDocumentId: null,
  associations: [{ facilityId: 'f1', facilityName: 'Main Campus', departmentId: null }],
  registration: { facilityId: 'f1', facilityName: 'Main Campus', at: '2026-10-03T10:00:00Z' },
  portalLinked: false,
  deceasedAt: null,
  archivedAt: null,
  mergedIntoPatientId: null,
  capabilities: {
    canUpdate: true,
    canArchive: true,
    canMerge: true,
    canUploadDocuments: true,
    canReadDocuments: true,
    canDeleteDocuments: true,
    canLinkPortal: false,
  },
  ...over,
});

describe('patient list', () => {
  const handlers = (user = RECORDS, extra = {}) =>
    base(user, {
      'GET /api/v1/patients': (c) =>
        ok(
          c.query.q === 'zzz'
            ? []
            : [
                ROW(),
                ROW({
                  id: 'p2',
                  mrn: 'DEMO-000002',
                  displayName: 'Diya Deshmukh',
                  gender: 'female',
                  status: 'inactive',
                }),
              ],
          page(2),
        ),
      'GET /api/v1/patients/form-options': ok(OPTIONS),
      ...extra,
    });

  it('lists patients with masked contact data and sends every search/filter/sort to the server', async () => {
    const fake = installFakeApi(handlers());
    renderApp({ path: '/patients' });
    expect(await screen.findByText('Aarav Kulkarni')).toBeInTheDocument();
    expect(screen.getAllByText('********0001').length).toBeGreaterThan(0);
    expect(screen.queryByText('+919000000001')).not.toBeInTheDocument();
    expect(fake.last('GET /api/v1/patients').query).toMatchObject({
      page: '1',
      limit: '10',
      sort: '-createdAt',
    });

    await userEvent.type(screen.getByLabelText('Search patients'), 'zzz');
    await waitFor(() => expect(fake.last('GET /api/v1/patients').query.q).toBe('zzz'));
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Search patients'));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'inactive');
    await waitFor(() => expect(fake.last('GET /api/v1/patients').query.status).toBe('inactive'));
    await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '1984-03-14' } });
    await waitFor(() => expect(fake.last('GET /api/v1/patients').query.dob).toBe('1984-03-14'));
    await userEvent.click(screen.getByRole('button', { name: /MRN/ }));
    await waitFor(() => expect(fake.last('GET /api/v1/patients').query.sort).toBe('mrn'));
  });

  it('the register button follows patient.create; unauthorized users get the 403 page and no API call', async () => {
    installFakeApi(handlers(asUser(['patient.read'])));
    const { unmount } = renderApp({ path: '/patients' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.queryByRole('link', { name: 'Register patient' })).not.toBeInTheDocument();
    unmount();
    const fake = installFakeApi(base(asUser(['appointment.read'])));
    renderApp({ path: '/patients' });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
    expect(fake.calls.filter((c) => c.url.startsWith('/api/v1/patients')).length).toBe(0);
  });

  it('shows an error state with retry when the list fails', async () => {
    installFakeApi(
      handlers(RECORDS, { 'GET /api/v1/patients': fail(500, 'INTERNAL_ERROR', 'Boom') }),
    );
    renderApp({ path: '/patients' });
    expect(await screen.findByText('Could not load data')).toBeInTheDocument();
  });
});

describe('registration with duplicate detection', () => {
  const fill = async (over = {}) => {
    await userEvent.type(await screen.findByLabelText(/First name/), over.first ?? 'Asha');
    await userEvent.type(screen.getByLabelText(/Last name/), over.last ?? 'Verma');
    await userEvent.selectOptions(screen.getByLabelText(/^Gender/), 'female');
    fireEvent.change(screen.getByLabelText(/^Date of birth \*/), {
      target: { value: over.dob ?? '1990-05-12' },
    });
    await userEvent.type(screen.getByLabelText(/^Mobile/), over.mobile ?? '+91 98765 43210');
  };
  const handlers = (extra = {}) =>
    base(RECORDS, {
      'GET /api/v1/patients/form-options': ok(OPTIONS),
      'POST /api/v1/patients/duplicate-check': ok({
        candidates: [],
        hidden: { count: 0, highestLevel: 'none' },
        identifierConflicts: [],
        highestLevel: 'none',
        blocking: false,
      }),
      ...extra,
    });

  it('validates locally first, sends controlled values from the server, and never sends age next to a date', async () => {
    const fake = installFakeApi(
      handlers({
        'POST /api/v1/patients': (c) => ok({ id: 'new1', mrn: 'DEMO-000009', ...c.body }),
        'GET /api/v1/patients/new1': ok(DETAIL({ id: 'new1', mrn: 'DEMO-000009' })),
        'GET /api/v1/patients/new1/timeline': ok([]),
      }),
    );
    renderApp({ path: '/patients/new' });
    await userEvent.click(await screen.findByRole('button', { name: /Check for duplicates/ }));
    expect(screen.getByText('Enter the first name')).toBeInTheDocument();
    expect(screen.getByText('Choose a gender')).toBeInTheDocument();
    expect(screen.getByText(/Enter the date of birth/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients/duplicate-check')).toBe(0);

    // gender choices come from the server's list
    expect(
      within(screen.getByLabelText(/^Gender/))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose…', 'Male', 'Female', 'Other', 'Unknown']);
    // approximate date of birth replaces the date field with an age field
    await userEvent.selectOptions(screen.getByLabelText('Date of birth is'), 'approximate');
    expect(screen.queryByLabelText(/^Date of birth \*/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Approximate age/), '41');
    await userEvent.type(screen.getByLabelText(/First name/), 'Asha');
    await userEvent.selectOptions(screen.getByLabelText(/^Gender/), 'female');
    await userEvent.type(screen.getByLabelText(/^Mobile/), '9876543210');
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));

    await waitFor(() => expect(fake.count('POST /api/v1/patients')).toBe(1));
    const body = fake.last('POST /api/v1/patients').body;
    expect(body).toMatchObject({
      gender: 'female',
      dobPrecision: 'approximate',
      approximateAgeYears: 41,
    });
    expect('dateOfBirth' in body).toBe(false);
    expect('organizationId' in body).toBe(false);
    expect('status' in body).toBe(false);
    expect(await screen.findByText('Aarav Kulkarni')).toBeInTheDocument(); // opened the new patient
  });

  it('requires a way to reach the patient: a mobile number or an emergency contact', async () => {
    const fake = installFakeApi(handlers());
    renderApp({ path: '/patients/new' });
    await userEvent.type(await screen.findByLabelText(/First name/), 'No');
    await userEvent.selectOptions(screen.getByLabelText(/^Gender/), 'other');
    await userEvent.selectOptions(screen.getByLabelText('Date of birth is'), 'unknown');
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    expect(screen.getByText(/Enter a mobile number, or an emergency contact/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients/duplicate-check')).toBe(0);
  });

  const STRONG = {
    candidates: [
      {
        id: 'p1',
        mrn: 'DEMO-000001',
        displayName: 'Asha Varma',
        dateOfBirth: '1990-05-12',
        age: { display: '36 y' },
        mobileMasked: '********3210',
        city: 'Nashik',
        status: 'active',
        level: 'strong',
        score: 85,
        reasons: ['mobile_match', 'dob_match', 'name_similar'],
        facilities: [],
      },
    ],
    hidden: { count: 0, highestLevel: 'none' },
    identifierConflicts: [],
    highestLevel: 'strong',
    blocking: true,
  };

  it('shows the new patient next to the possible existing one, and nothing is saved until the reviewer decides', async () => {
    const fake = installFakeApi(handlers({ 'POST /api/v1/patients/duplicate-check': ok(STRONG) }));
    renderApp({ path: '/patients/new' });
    await fill();
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    expect(await screen.findByText('Review possible duplicates')).toBeInTheDocument();
    expect(screen.getByText('New patient')).toBeInTheDocument();
    expect(screen.getByText('DEMO-000001')).toBeInTheDocument();
    expect(screen.getByText(/Same mobile number/)).toBeInTheDocument();
    expect(screen.getAllByText('strong match').length).toBeGreaterThan(0);
    expect(fake.count('POST /api/v1/patients')).toBe(0);
    expect(screen.getByRole('link', { name: /Open existing patient/ })).toHaveAttribute(
      'href',
      '/patients/p1',
    );
    // cancelling returns to the form with the data intact
    await userEvent.click(screen.getByRole('button', { name: 'Cancel and edit the details' }));
    expect(screen.getByLabelText(/First name/)).toHaveValue('Asha');
  });

  it('a strong match needs a reason; the acknowledgement is sent with the registration', async () => {
    const fake = installFakeApi(
      handlers({
        'POST /api/v1/patients/duplicate-check': ok(STRONG),
        'POST /api/v1/patients': (c) => ok({ id: 'new2', mrn: 'DEMO-000010', ...c.body }),
        'GET /api/v1/patients/new2': ok(DETAIL({ id: 'new2', mrn: 'DEMO-000010' })),
        'GET /api/v1/patients/new2/timeline': ok([]),
      }),
    );
    renderApp({ path: '/patients/new' });
    await fill();
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    await screen.findByText('Review possible duplicates');
    await userEvent.click(screen.getByRole('button', { name: /This is a different person/ }));
    expect(await screen.findByText(/at least 5 characters/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients')).toBe(0);
    await userEvent.type(
      screen.getByLabelText(/Why is this a different person/),
      'Twin sibling, shared phone',
    );
    await userEvent.click(screen.getByRole('button', { name: /This is a different person/ }));
    await waitFor(() => expect(fake.count('POST /api/v1/patients')).toBe(1));
    expect(fake.last('POST /api/v1/patients').body.duplicateReview).toEqual({
      acknowledged: true,
      reason: 'Twin sibling, shared phone',
    });
  });

  it('a unique-identifier conflict cannot be overridden: no register button, only a way back', async () => {
    installFakeApi(
      handlers({
        'POST /api/v1/patients/duplicate-check': ok({
          ...STRONG,
          candidates: [],
          identifierConflicts: [{ index: 0, type: 'government_id' }],
          blocking: true,
        }),
      }),
    );
    renderApp({ path: '/patients/new' });
    await fill();
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    expect(await screen.findByText(/already registered to another patient/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /different person/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel and edit the details' })).toBeInTheDocument();
  });

  it('matches outside the user’s scope are counted, never described', async () => {
    installFakeApi(
      handlers({
        'POST /api/v1/patients/duplicate-check': ok({
          candidates: [],
          hidden: { count: 2, highestLevel: 'strong' },
          identifierConflicts: [],
          highestLevel: 'strong',
          blocking: true,
        }),
      }),
    );
    renderApp({ path: '/patients/new' });
    await fill();
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    expect(await screen.findByText(/2 more possible matches/)).toBeInTheDocument();
    expect(screen.getByText(/not shown/)).toBeInTheDocument();
  });

  it('server validation errors land on the matching fields', async () => {
    installFakeApi(
      handlers({
        'POST /api/v1/patients/duplicate-check': fail(422, 'VALIDATION_ERROR', 'Invalid request', [
          {
            path: 'contact.mobile',
            message: 'Enter a valid phone number (7–15 digits)',
            code: 'invalid',
          },
        ]),
      }),
    );
    renderApp({ path: '/patients/new' });
    await fill({ mobile: '12345678' });
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    expect(await screen.findByText('Enter a valid phone number (7–15 digits)')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Mobile/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('the merge shortcut appears only for users who can merge', async () => {
    installFakeApi({
      ...handlers({ 'POST /api/v1/patients/duplicate-check': ok(STRONG) }),
      [REFRESH]: ok(FRONT),
    });
    renderApp({ path: '/patients/new' });
    await fill();
    await userEvent.click(screen.getByRole('button', { name: /Check for duplicates/ }));
    await screen.findByText('Review possible duplicates');
    expect(screen.queryByRole('button', { name: /review a merge/ })).not.toBeInTheDocument();
  });
});

describe('patient workspace', () => {
  const ws = (user = RECORDS, detail = DETAIL(), extra = {}) =>
    base(user, {
      'GET /api/v1/patients/p1': ok(detail),
      'GET /api/v1/patients/p1/timeline': ok(
        [
          {
            id: 'e1',
            type: 'patient.registered',
            label: 'Registered',
            source: 'patients',
            occurredAt: '2026-10-03T10:00:00Z',
            summary: 'Registered at Main Campus',
          },
        ],
        page(1),
      ),
      ...extra,
    });

  it('header shows identity at a glance with a masked mobile; overview shows only real data', async () => {
    installFakeApi(ws());
    renderApp({ path: '/patients/p1' });
    expect(await screen.findByRole('heading', { name: 'Aarav Kulkarni' })).toBeInTheDocument();
    expect(screen.getAllByText('DEMO-000001').length).toBeGreaterThan(0);
    expect(screen.getByText(/Male · 42 y/)).toBeInTheDocument();
    const header = screen.getByRole('heading', { name: 'Aarav Kulkarni' }).closest('header');
    expect(within(header).getByText('********0001')).toBeInTheDocument();
    expect(await screen.findByText(/Needs interpreter/)).toBeInTheDocument();
    expect(screen.getByText('Alerts:')).toBeInTheDocument();
    expect(screen.getByText('Penicillin — severe')).toBeInTheDocument();
    expect(await screen.findByText('Registered at Main Campus')).toBeInTheDocument();
    // no invented clinical sections
    for (const word of ['Appointments', 'Prescriptions', 'Lab results', 'Billing'])
      expect(screen.queryByRole('link', { name: word })).not.toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: 'Patient sections' }))
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(tabs).toEqual([
      'Overview',
      'Personal information',
      'Contacts & IDs',
      'Documents',
      'Medical information',
      'Timeline',
      'Access & audit',
    ]);
  });

  it('tabs follow permissions: no documents or audit tab without file.read / audit.read', async () => {
    installFakeApi(
      ws(
        FRONT,
        DETAIL({
          capabilities: {
            canUpdate: true,
            canArchive: false,
            canMerge: false,
            canUploadDocuments: false,
            canReadDocuments: false,
            canDeleteDocuments: false,
            canLinkPortal: false,
          },
        }),
      ),
    );
    renderApp({ path: '/patients/p1' });
    await screen.findByRole('heading', { name: 'Aarav Kulkarni' });
    const tabs = within(screen.getByRole('navigation', { name: 'Patient sections' }))
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(tabs).not.toContain('Documents');
    expect(tabs).not.toContain('Access & audit');
    expect(screen.queryByRole('link', { name: 'Merge duplicate' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit' })).toBeInTheDocument();
  });

  it('unknown or out-of-scope patients show a not-found state; a forbidden tab route shows 403', async () => {
    installFakeApi(
      base(RECORDS, { 'GET /api/v1/patients/zzz': fail(404, 'NOT_FOUND', 'Patient not found') }),
    );
    const { unmount } = renderApp({ path: '/patients/zzz' });
    expect(
      await screen.findByText('Patient not found', { selector: '.state__title' }),
    ).toBeInTheDocument();
    unmount();
    installFakeApi(ws(FRONT));
    renderApp({ path: '/patients/p1/documents' });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
  });

  it('merged and archived records are clearly read-only', async () => {
    installFakeApi(
      ws(
        RECORDS,
        DETAIL({
          status: 'merged',
          mergedInto: { id: 'p9', mrn: 'DEMO-000009' },
          capabilities: {
            canUpdate: false,
            canArchive: false,
            canMerge: false,
            canUploadDocuments: false,
            canReadDocuments: true,
            canDeleteDocuments: false,
            canLinkPortal: false,
          },
        }),
      ),
    );
    renderApp({ path: '/patients/p1' });
    expect(await screen.findByText(/merged into another patient/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open DEMO-000009' })).toHaveAttribute(
      'href',
      '/patients/p9',
    );
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change status' })).not.toBeInTheDocument();
  });

  it('status change: only permitted targets are offered; archiving requires a reason; the API gets the transition', async () => {
    const fake = installFakeApi(
      ws(RECORDS, DETAIL(), { 'POST /api/v1/patients/p1/status': ok({}) }),
    );
    renderApp({ path: '/patients/p1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    const options = within(within(dialog).getByLabelText('New status'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Inactive', 'Deceased', 'Archived (restricted)']);
    await userEvent.selectOptions(within(dialog).getByLabelText('New status'), 'archived');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    expect(await within(dialog).findByText(/A reason is required/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients/p1/status')).toBe(0);
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Created in error');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() =>
      expect(fake.last('POST /api/v1/patients/p1/status')?.body).toEqual({
        status: 'archived',
        reason: 'Created in error',
      }),
    );
  });

  it('a receptionist-like caller cannot archive: the restricted target is not offered', async () => {
    installFakeApi(
      ws(
        FRONT,
        DETAIL({
          capabilities: {
            canUpdate: true,
            canArchive: false,
            canMerge: false,
            canUploadDocuments: false,
            canReadDocuments: false,
            canDeleteDocuments: false,
            canLinkPortal: false,
          },
        }),
      ),
    );
    renderApp({ path: '/patients/p1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change status' });
    const options = within(within(dialog).getByLabelText('New status'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Inactive', 'Deceased']);
  });

  it('edit: validates, sends clearable fields as null, never sends status or organization', async () => {
    const fake = installFakeApi(
      ws(RECORDS, DETAIL(), {
        'GET /api/v1/patients/form-options': ok(OPTIONS),
        'PATCH /api/v1/patients/p1': (c) =>
          ok({ ...DETAIL(), ...c.body, name: { ...DETAIL().name, ...c.body.name } }),
        'GET /api/v1/patients/p1/contacts': ok(DETAIL().contacts),
      }),
    );
    renderApp({ path: '/patients/p1/edit' });
    const first = await screen.findByLabelText(/First name/);
    expect(first).toHaveValue('Aarav');
    await userEvent.clear(first);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter the first name')).toBeInTheDocument();
    expect(fake.count('PATCH /api/v1/patients/p1')).toBe(0);
    await userEvent.type(first, 'Aaru');
    await userEvent.clear(screen.getByLabelText('Preferred name'));
    await userEvent.type(screen.getByLabelText('Preferred name'), 'Aaru');
    await userEvent.clear(screen.getByLabelText('E-mail'));
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fake.count('PATCH /api/v1/patients/p1')).toBe(1));
    const body = fake.last('PATCH /api/v1/patients/p1').body;
    expect(body.name).toMatchObject({ first: 'Aaru', preferred: 'Aaru', middle: null });
    expect(body.contact.email).toBeNull();
    for (const k of ['status', 'organizationId', 'mrn', 'userId']) expect(k in body).toBe(false);
  });
});

describe('contacts, identifiers, documents, medical, timeline, audit', () => {
  const ws = (extra = {}, user = RECORDS) =>
    base(user, {
      'GET /api/v1/patients/p1': ok(DETAIL()),
      ...extra,
    });

  it('contacts: lists, validates, adds an emergency contact and deactivates one with confirmation', async () => {
    const fake = installFakeApi(
      ws({
        'GET /api/v1/patients/p1/contacts': ok(DETAIL().contacts),
        'POST /api/v1/patients/p1/contacts': (c) => ok({ id: 'c2', ...c.body, status: 'active' }),
        'PATCH /api/v1/patients/p1/contacts/c1': ok({}),
        'GET /api/v1/patients/form-options': ok(OPTIONS),
      }),
    );
    renderApp({ path: '/patients/p1/contacts' });
    expect(await screen.findByText('Meera')).toBeInTheDocument();
    expect(screen.getByText('****7890')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add contact' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add contact' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add contact' }));
    expect(within(dialog).getByText('Enter the contact’s name')).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients/p1/contacts')).toBe(0);
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Anita Kulkarni');
    await userEvent.type(within(dialog).getByLabelText(/^Phone/), '+91 99001 12233');
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'guardian');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add contact' }));
    await waitFor(() => expect(fake.count('POST /api/v1/patients/p1/contacts')).toBe(1));
    expect(fake.last('POST /api/v1/patients/p1/contacts').body).toMatchObject({
      kind: 'guardian',
      name: 'Anita Kulkarni',
      phone: '+91 99001 12233',
    });

    // the first "Deactivate" belongs to the contact row (identifiers come below)
    await userEvent.click(screen.getAllByRole('button', { name: 'Deactivate' })[0]);
    const confirm = await screen.findByRole('dialog', { name: 'Deactivate this contact?' });
    expect(fake.count('PATCH /api/v1/patients/p1/contacts/c1')).toBe(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(fake.last('PATCH /api/v1/patients/p1/contacts/c1')?.body).toEqual({
        status: 'inactive',
      }),
    );
  });

  it('an identifier conflict from the server is shown without revealing the other patient', async () => {
    installFakeApi(
      ws({
        'GET /api/v1/patients/p1/contacts': ok([]),
        'GET /api/v1/patients/form-options': ok(OPTIONS),
        'POST /api/v1/patients/p1/identifiers': fail(
          409,
          'CONFLICT',
          'This identifier is already registered to another patient',
          [
            {
              path: 'value',
              message: 'Already registered to another patient',
              code: 'identifier_in_use',
            },
          ],
        ),
      }),
    );
    renderApp({ path: '/patients/p1/contacts' });
    await userEvent.click(await screen.findByRole('button', { name: 'Add identifier' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add identifier' });
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Type/), 'government_id');
    await userEvent.type(within(dialog).getByLabelText(/^Identifier/), 'GOV-12345');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add identifier' }));
    expect(
      await within(dialog).findByText('Already registered to another patient'),
    ).toBeInTheDocument();
  });

  it('documents: upload sends the raw file with its name and kind; viewing opens a short-lived signed URL; removal asks for confirmation', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fake = installFakeApi(
      ws({
        'GET /api/v1/patients/p1/documents': ok([
          {
            id: 'd1',
            patientId: 'p1',
            filename: 'referral.pdf',
            title: 'GP referral',
            mimeType: 'application/pdf',
            size: 2048,
            classification: 'referral',
            status: 'active',
            createdAt: '2026-10-03T10:00:00Z',
          },
        ]),
        'POST /api/v1/patients/p1/documents': ok({ id: 'd2' }),
        'GET /api/v1/patients/p1/documents/d1/url': ok({
          url: 'https://storage.example/signed?token=abc',
          method: 'GET',
          expiresAt: '2026-10-03T10:05:00Z',
        }),
        'DELETE /api/v1/patients/p1/documents/d1': noContent(),
      }),
    );
    renderApp({ path: '/patients/p1/documents' });
    expect(await screen.findByText('GP referral')).toBeInTheDocument();
    expect(screen.queryByText(/hospitals\//)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(
        'https://storage.example/signed?token=abc',
        '_blank',
        'noopener,noreferrer',
      ),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Upload document' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload document' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText('Choose a file to upload.')).toBeInTheDocument();
    const file = new File(['%PDF-1.4 test'], 'consent.pdf', { type: 'application/pdf' });
    await userEvent.upload(within(dialog).getByLabelText(/^File/), file);
    await userEvent.selectOptions(within(dialog).getByLabelText('Kind of document'), 'consent');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(fake.count('POST /api/v1/patients/p1/documents')).toBe(1));
    const call = fake.last('POST /api/v1/patients/p1/documents');
    expect(call.url).toContain('filename=consent.pdf');
    expect(call.url).toContain('classification=consent');
    expect(call.headers['Content-Type']).toBe('application/pdf');

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove this document?' });
    expect(fake.count('DELETE /api/v1/patients/p1/documents/d1')).toBe(0);
    await userEvent.type(within(confirm).getByLabelText(/Reason/), 'Wrong patient');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove document' }));
    await waitFor(() =>
      expect(fake.last('DELETE /api/v1/patients/p1/documents/d1')?.body).toEqual({
        reason: 'Wrong patient',
      }),
    );
    open.mockRestore();
  });

  it('an upload the server refuses (415) shows its message in the dialog', async () => {
    installFakeApi(
      ws({
        'GET /api/v1/patients/p1/documents': ok([]),
        'POST /api/v1/patients/p1/documents': fail(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'File content does not match its declared type',
        ),
      }),
    );
    renderApp({ path: '/patients/p1/documents' });
    await userEvent.click(await screen.findByRole('button', { name: 'Upload document' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload document' });
    await userEvent.upload(
      within(dialog).getByLabelText(/^File/),
      new File(['MZ'], 'a.pdf', { type: 'application/pdf' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(
      await within(dialog).findByText('File content does not match its declared type'),
    ).toBeInTheDocument();
  });

  it('medical information is patient-level and editable; it says encounter records live elsewhere', async () => {
    const fake = installFakeApi(
      ws({
        'GET /api/v1/patients/p1/medical-profile': ok(DETAIL().medical),
        'PUT /api/v1/patients/p1/medical-profile': ok(DETAIL().medical),
      }),
    );
    renderApp({ path: '/patients/p1/medical' });
    expect(await screen.findByText(/Clinical documentation/)).toBeInTheDocument();
    expect(screen.getByText(/Penicillin/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit medical information' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add condition' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save medical information' }));
    expect(await screen.findByText('Fill in or remove the empty rows.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Condition'), 'Type 2 diabetes');
    await userEvent.click(screen.getByRole('button', { name: 'Save medical information' }));
    await waitFor(() => expect(fake.count('PUT /api/v1/patients/p1/medical-profile')).toBe(1));
    expect(fake.last('PUT /api/v1/patients/p1/medical-profile').body.conditions).toEqual([
      { text: 'Type 2 diabetes' },
    ]);
  });

  it('timeline: shows only what the API returns, paginated', async () => {
    const fake = installFakeApi(
      ws({
        'GET /api/v1/patients/p1/timeline': (c) =>
          ok(
            [
              {
                id: 'e1',
                type: 'patient.registered',
                label: 'Registered',
                source: 'patients',
                occurredAt: '2026-10-03T10:00:00Z',
                summary: 'Registered at Main Campus',
              },
            ],
            { pagination: { page: Number(c.query.page), limit: 15, total: 20, totalPages: 2 } },
          ),
      }),
    );
    renderApp({ path: '/patients/p1/timeline' });
    expect(await screen.findByText('Registered at Main Campus')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(fake.last('GET /api/v1/patients/p1/timeline').query.page).toBe('2'));
  });

  it('access history uses the audit API scoped to this patient', async () => {
    const fake = installFakeApi(
      ws({
        'GET /api/v1/audit/logs': ok(
          [
            {
              id: 'a1',
              event: 'PATIENT_VIEWED',
              outcome: 'success',
              createdAt: '2026-10-03T10:00:00Z',
              actor: { userId: 'abcdef123456' },
              metadata: { via: 'staff' },
            },
          ],
          page(1),
        ),
      }),
    );
    renderApp({ path: '/patients/p1/audit' });
    expect(await screen.findByText('PATIENT_VIEWED')).toBeInTheDocument();
    expect(fake.last('GET /api/v1/audit/logs').query).toMatchObject({
      targetType: 'Patient',
      targetId: 'p1',
    });
  });
});

describe('merge workflow', () => {
  const PREVIEW = {
    survivor: {
      id: 'p1',
      mrn: 'DEMO-000001',
      displayName: 'Neha Chavan',
      dateOfBirth: '1988-05-12',
      age: { display: '38 y' },
      mobileMasked: '********0009',
      status: 'active',
      identifierTypes: ['hospital_id'],
      contactCount: 1,
      hasPortalLogin: false,
    },
    duplicate: {
      id: 'p2',
      mrn: 'DEMO-000002',
      displayName: 'Neha Chauhan',
      dateOfBirth: '1988-05-12',
      age: { display: '38 y' },
      mobileMasked: '********0009',
      status: 'active',
      identifierTypes: ['hospital_id', 'government_id'],
      contactCount: 2,
      hasPortalLogin: true,
    },
    conflicts: [{ path: 'name.last', label: 'Last name' }],
    fillable: ['contact.email'],
    willMove: {
      identifiers: 2,
      contacts: 1,
      facilityAssociations: 1,
      documents: 3,
      timelineEvents: 5,
      portalLogin: true,
    },
    rules: ['The surviving record keeps its own details.'],
  };
  const setup = (extra = {}) =>
    base(RECORDS, {
      'GET /api/v1/patients/p1': ok(DETAIL()),
      'GET /api/v1/patients': ok(
        [ROW({ id: 'p2', mrn: 'DEMO-000002', displayName: 'Neha Chauhan' }), ROW()],
        page(2),
      ),
      'POST /api/v1/patients/p1/merge/preview': ok(PREVIEW),
      'POST /api/v1/patients/p1/merge': ok({ survivorId: 'p1' }),
      'GET /api/v1/patients/p1/timeline': ok([]),
      ...extra,
    });

  it('pick the duplicate → review what will move → confirm with a reason and the typed MRN', async () => {
    const fake = installFakeApi(setup());
    renderApp({ path: '/patients/p1/merge' });
    await userEvent.type(await screen.findByLabelText('Find the duplicate'), 'neha');
    expect(await screen.findByText(/Neha Chauhan/)).toBeInTheDocument();
    // the candidate list never offers the surviving record itself
    expect(
      within(screen.getByRole('table', { name: 'Possible duplicates' })).queryByText(/Aarav/),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review merge' }));
    expect(await screen.findByText('Review and confirm the merge')).toBeInTheDocument();
    expect(fake.last('POST /api/v1/patients/p1/merge/preview').body).toEqual({
      duplicatePatientId: 'p2',
    });
    expect(
      screen.getByText(
        (_, el) => el?.tagName === 'P' && /surviving record’s values are kept/.test(el.textContent),
      ),
    ).toHaveTextContent('Last name');
    expect(screen.getByText('3 document(s)')).toBeInTheDocument();
    expect(screen.getByText(/app login/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Merge patients' }));
    expect(await screen.findByText(/Explain the merge/)).toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText(/Reason for the merge/),
      'Registered twice at the front desk',
    );
    await userEvent.type(screen.getByLabelText(/Type DEMO-000002 to confirm/), 'DEMO-000001');
    await userEvent.click(screen.getByRole('button', { name: 'Merge patients' }));
    expect(await screen.findByText(/Type the duplicate record’s MRN exactly/)).toBeInTheDocument();
    expect(fake.count('POST /api/v1/patients/p1/merge')).toBe(0);
    await userEvent.clear(screen.getByLabelText(/Type DEMO-000002 to confirm/));
    await userEvent.type(screen.getByLabelText(/Type DEMO-000002 to confirm/), 'demo-000002');
    await userEvent.click(screen.getByRole('checkbox', { name: 'E-mail' }));
    await userEvent.click(screen.getByRole('button', { name: 'Merge patients' }));
    await waitFor(() => expect(fake.count('POST /api/v1/patients/p1/merge')).toBe(1));
    expect(fake.last('POST /api/v1/patients/p1/merge').body).toEqual({
      duplicatePatientId: 'p2',
      reason: 'Registered twice at the front desk',
      confirmMrn: 'demo-000002',
      fillFields: [],
    });
  });

  it('the duplicate can be preselected from the registration review (?duplicate=)', async () => {
    const fake = installFakeApi(setup());
    renderApp({ path: '/patients/p1/merge?duplicate=p2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Review the merge' }));
    await screen.findByText('Review and confirm the merge');
    expect(fake.last('POST /api/v1/patients/p1/merge/preview').body.duplicatePatientId).toBe('p2');
  });

  it('server refusals (e.g. outside scope) are shown, and users without patient.merge never see the page', async () => {
    installFakeApi(
      setup({
        'POST /api/v1/patients/p1/merge/preview': fail(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this action',
        ),
      }),
    );
    const { unmount } = renderApp({ path: '/patients/p1/merge?duplicate=p2' });
    await userEvent.click(await screen.findByRole('button', { name: 'Review the merge' }));
    expect(await screen.findByText(/do not have permission/)).toBeInTheDocument();
    unmount();
    installFakeApi({
      ...setup(),
      [REFRESH]: ok(FRONT),
      'GET /api/v1/patients/p1': ok(
        DETAIL({
          capabilities: {
            canUpdate: true,
            canMerge: false,
            canArchive: false,
            canReadDocuments: false,
          },
        }),
      ),
    });
    renderApp({ path: '/patients/p1/merge' });
    expect(await screen.findByText(/does not allow merging this record/)).toBeInTheDocument();
  });
});
