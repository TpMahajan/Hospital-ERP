import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, ok, fail, session } from '../test/fakeApi.js';
import { renderApp } from '../test/render.jsx';
import { api as apiClient } from '../lib/apiClient.js';
import { socketStub } from '../test/socketStub.js';

const REFRESH = 'POST /api/v1/auth/refresh';
const INFO = 'GET /api/v1';
const meta = (total = 1) => ({ pagination: { page: 1, limit: 20, total, totalPages: 1 } });

const asUser = (
  permissions,
  id = 'me',
  scope = { organizationId: 'o1', facilityIds: ['f1'], departmentIds: [] },
) =>
  session({
    user: {
      id,
      email: 'staff@hospital.example',
      name: { first: 'Sam', last: 'Staff' },
      userType: 'staff',
      status: 'active',
      organizationId: 'o1',
    },
    permissions,
    grants: [{ roleId: 'r1', roleKey: 'custom', scope }],
  });
const base = (user, extra = {}) => ({
  [REFRESH]: ok(user),
  [INFO]: ok({ name: 'api', version: '9', apiVersion: 'v1' }),
  ...extra,
});

const RECEPTION = [
  'patient.read',
  'appointment.read',
  'appointment.create',
  'appointment.update',
  'appointment.cancel',
  'appointment.manage',
  'opd.read',
  'opd.register',
  'opd.checkin',
  'queue.read',
  'queue.manage',
  'encounter.read',
  'schedule.read',
];
const DOCTOR = [
  'patient.read',
  'appointment.read',
  'appointment.update',
  'queue.read',
  'queue.manage',
  'encounter.read',
  'encounter.create',
  'encounter.update',
  'encounter.complete',
  'clinical.read',
  'clinical.write',
  'clinical.order.read',
  'clinical.order.create',
  'clinical.order.cancel',
  'vitals.read',
  'vitals.write',
  'diagnosis.read',
  'diagnosis.write',
  'prescription.read',
  'prescription.write',
  'schedule.read',
];
// as the system "Nurse" template (D43)
const NURSE = [
  'patient.read',
  'appointment.read',
  'queue.read',
  'queue.manage',
  'encounter.read',
  'vitals.read',
  'vitals.write',
  'prescription.read',
];
// can see the board but may not act on it (e.g. an auditor-style custom role)
const OBSERVER = ['patient.read', 'appointment.read', 'queue.read', 'encounter.read'];

const PLACES = {
  facilities: [
    {
      id: 'f1',
      name: 'Main Campus',
      code: 'MAIN',
      timezone: 'Asia/Kolkata',
      departments: [{ id: 'd1', name: 'General Medicine', code: 'GENMED', type: null }],
    },
  ],
};
const PROVIDERS = {
  items: [
    { id: 'u1', displayName: 'Vikram Singh', designation: 'General Physician', hasSchedule: true },
  ],
};
const identity = (over = {}) => ({
  id: 'p1',
  mrn: 'DEMO-000001',
  displayName: 'Aarav Kulkarni',
  gender: 'male',
  age: { display: '42 y' },
  status: 'active',
  mobile: null,
  mobileMasked: '********0001',
  alerts: [],
  ...over,
});
const PATIENT_DETAIL = {
  id: 'p1',
  mrn: 'DEMO-000001',
  displayName: 'Aarav Kulkarni',
  gender: 'male',
  age: { display: '42 y' },
  status: 'active',
  contact: { mobileMasked: '********0001' },
};

const daySlots = (date) => ({
  date,
  slots: [
    {
      startAt: '2030-01-07T04:30:00.000Z',
      endAt: '2030-01-07T04:45:00.000Z',
      startTime: '10:00',
      endTime: '10:15',
      status: 'available',
    },
    {
      startAt: '2030-01-07T04:45:00.000Z',
      endAt: '2030-01-07T05:00:00.000Z',
      startTime: '10:15',
      endTime: '10:30',
      status: 'booked',
    },
  ],
});
const AVAILABILITY = (from = '2030-01-07') => ({
  timezone: 'Asia/Kolkata',
  today: '2030-01-06',
  bookingWindowDays: 90,
  providers: [
    { provider: PROVIDERS.items[0], scheduleId: 's1', slotMinutes: 15, days: [daySlots(from)] },
  ],
});

const APPOINTMENT = (over = {}) => ({
  id: 'a1',
  number: 'APT-000001',
  status: 'scheduled',
  type: 'consultation',
  source: 'reception',
  startAt: '2030-01-07T04:30:00.000Z',
  endAt: '2030-01-07T04:45:00.000Z',
  localDate: '2030-01-07',
  startTime: '10:00',
  timezone: 'Asia/Kolkata',
  reason: 'Fever',
  notes: null,
  patient: identity(),
  provider: PROVIDERS.items[0],
  facility: { id: 'f1', name: 'Main Campus' },
  department: { id: 'd1', name: 'General Medicine' },
  encounter: null,
  history: [{ from: null, to: 'scheduled', at: '2030-01-01T10:00:00Z', by: 'u9', reason: null }],
  actions: ['confirm', 'reschedule', 'cancel', 'edit'],
  ...over,
});

const click = (name) => userEvent.click(screen.getByRole('button', { name }));
const text = async (re) => (await screen.findAllByText(re))[0];

describe('booking wizard (Patient → Provider → Date & time → Details → Confirm)', () => {
  const routes = (post) =>
    base(asUser(RECEPTION), {
      'GET /api/v1/patients/p1': ok(PATIENT_DETAIL),
      'GET /api/v1/schedules/places': ok(PLACES),
      'GET /api/v1/schedules/providers': ok(PROVIDERS),
      'GET /api/v1/schedules/availability': ok(AVAILABILITY()),
      'POST /api/v1/appointments': post,
    });

  async function toTimeStep(api) {
    renderApp({ path: '/appointments/new?patientId=p1' });
    expect(await screen.findByRole('heading', { name: 'Patient' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Aarav Kulkarni' })).toBeInTheDocument();
    await click('Continue');
    // facility and department are pre-selected when there is only one choice for facility; the department is a choice
    await screen.findByRole('combobox', { name: /Department/ });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Department/ }), 'd1');
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Provider/ })).toBeEnabled());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Provider/ }), 'u1');
    await click('Continue');
    expect(await screen.findByRole('heading', { name: 'Date & time' })).toBeInTheDocument();
    return api;
  }

  it('books an appointment through five validated steps and shows the result', async () => {
    const api = installFakeApi(
      routes({ status: 201, body: { success: true, data: APPOINTMENT(), requestId: 'r' } }),
    );
    await toTimeStep(api);
    expect(await screen.findByText(/hospital’s time zone \(Asia\/Kolkata\)/)).toBeInTheDocument();
    // a time must be chosen: the step refuses to continue without one, and booked slots cannot be chosen
    await click('Continue');
    expect(await screen.findByText('Choose a date and a time.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /10:15 AM/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '10:00 AM' }));
    await click('Continue');
    expect(await screen.findByRole('heading', { name: 'Details' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Reason for visit/ }), 'Fever');
    await click('Continue');
    expect(await screen.findByRole('heading', { name: 'Confirm' })).toBeInTheDocument();
    expect(screen.getByText(/10:00 AM–10:15 AM/)).toBeInTheDocument();
    expect(screen.getByText('General Medicine, Main Campus')).toBeInTheDocument();
    await click('Book appointment');
    expect(await screen.findByRole('heading', { name: 'Appointment booked' })).toBeInTheDocument();
    expect(screen.getByText('APT-000001')).toBeInTheDocument();
    const post = api.last('POST /api/v1/appointments');
    expect(post.body).toMatchObject({
      patientId: 'p1',
      facilityId: 'f1',
      departmentId: 'd1',
      providerId: 'u1',
      startAt: '2030-01-07T04:30:00.000Z',
      type: 'consultation',
      reason: 'Fever',
    });
    // the client never sends fields the server owns
    for (const k of ['status', 'organizationId', 'number', 'createdBy'])
      expect(post.body).not.toHaveProperty(k);
  });

  it('the provider step will not continue without a provider', async () => {
    installFakeApi(routes(ok(APPOINTMENT())));
    renderApp({ path: '/appointments/new?patientId=p1' });
    await screen.findByRole('heading', { name: 'Aarav Kulkarni' });
    await click('Continue');
    await screen.findByRole('combobox', { name: /Department/ });
    await click('Continue');
    expect(await screen.findByText('Choose a provider.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Provider' })).toBeInTheDocument();
  });

  it('a slot taken by someone else is refused by the server: back to the time step with fresh availability and a clear message', async () => {
    const api = installFakeApi(
      routes(
        fail(409, 'CONFLICT', 'That slot was just taken — please choose another time', [
          { path: 'startAt', message: 'gone', code: 'slot_taken' },
        ]),
      ),
    );
    await toTimeStep(api);
    await userEvent.click(screen.getByRole('button', { name: '10:00 AM' }));
    await click('Continue');
    await click('Continue');
    await click('Book appointment');
    expect(await screen.findByRole('alert')).toHaveTextContent('That slot was just taken');
    expect(screen.getByRole('heading', { name: 'Date & time' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '10:00 AM' })).toHaveAttribute(
      'aria-pressed',
      'false',
    ); // the stale choice was cleared
    expect(api.count('GET /api/v1/schedules/availability')).toBeGreaterThan(1);
  });

  it('is closed to users without appointment.create (the API refuses too)', async () => {
    installFakeApi(base(asUser(['appointment.read', 'patient.read'])));
    renderApp({ path: '/appointments/new' });
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
  });
});

describe('appointments list', () => {
  const list = (rows) => ({
    'GET /api/v1/appointments': ok(rows, meta(rows.length)),
    'GET /api/v1/schedules/places': ok(PLACES),
    'GET /api/v1/schedules/providers': ok(PROVIDERS),
  });

  it('shows who, when, with whom and status; filters are server-side and live in the URL', async () => {
    const api = installFakeApi(
      base(
        asUser(RECEPTION),
        list([
          APPOINTMENT(),
          APPOINTMENT({
            id: 'a2',
            number: 'APT-000002',
            status: 'confirmed',
            patient: identity({ id: 'p2', displayName: 'Diya Deshmukh', mrn: 'DEMO-000002' }),
          }),
        ]),
      ),
    );
    const { router } = renderApp({ path: '/appointments' });
    expect(await screen.findByText('Aarav Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Diya Deshmukh')).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.getAllByText(/Jan 7.*10:00 AM/)).toHaveLength(2);
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Status' }),
      'scheduled,confirmed',
    );
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.key === 'GET /api/v1/appointments').at(-1).query.status,
      ).toBe('scheduled,confirmed'),
    );
    expect(router.state.location.search).toContain('status=scheduled%2Cconfirmed');
    expect(screen.getByRole('button', { name: /Clear filters \(1\)/ })).toBeInTheDocument();
    await click(/Clear filters/);
    await waitFor(() => expect(router.state.location.search).toBe(''));
    // sorting and limits are bounded by the client: never an unbounded fetch
    expect(
      api.calls
        .filter((c) => c.key === 'GET /api/v1/appointments')
        .every((c) => Number(c.query.limit) <= 100),
    ).toBe(true);
  });

  it('explains an empty list and offers a retry on failure', async () => {
    const api = installFakeApi(
      base(asUser(RECEPTION), { ...list([]), 'GET /api/v1/appointments': ok([], meta(0)) }),
    );
    const { unmount } = renderApp({ path: '/appointments' });
    expect(await screen.findByText('No appointments yet')).toBeInTheDocument();
    expect(screen.getByText(/Book the first appointment/)).toBeInTheDocument();
    unmount();
    apiClient.clearSession(); // a cold start: nothing cached, so the failure is an initial failure
    api.on('GET /api/v1/appointments', fail(500, 'INTERNAL_ERROR', 'Boom'));
    renderApp({ path: '/appointments' });
    expect(await screen.findByText('Could not load data')).toBeInTheDocument();
    api.on('GET /api/v1/appointments', ok([APPOINTMENT()], meta()));
    await click('Try again');
    expect(await screen.findByText('Aarav Kulkarni')).toBeInTheDocument();
  });

  it('actions follow the server’s hints and permissions: a doctor cannot book, reception can', async () => {
    installFakeApi(base(asUser(DOCTOR), list([APPOINTMENT({ actions: [] })])));
    const { unmount } = renderApp({ path: '/appointments' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.queryByRole('link', { name: 'Book appointment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    unmount();
    installFakeApi(base(asUser(RECEPTION), list([APPOINTMENT()])));
    renderApp({ path: '/appointments' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.getByRole('link', { name: 'Book appointment' })).toHaveAttribute(
      'href',
      '/appointments/new',
    );
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
  });

  it('check-in issues a queue token, shown large', async () => {
    const api = installFakeApi(
      base(asUser(RECEPTION), {
        ...list([
          APPOINTMENT({ status: 'confirmed', actions: ['check_in', 'reschedule', 'cancel'] }),
        ]),
        'POST /api/v1/appointments/a1/check-in': {
          status: 201,
          body: {
            success: true,
            data: { encounter: { id: 'e1' }, queue: { id: 'q1', tokenLabel: 'GENMED-001' } },
            requestId: 'r',
          },
        },
      }),
    );
    renderApp({ path: '/appointments' });
    await screen.findByText('Aarav Kulkarni');
    await click('Check in');
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Priority' }),
      'urgent',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: /Check in & issue token/ }));
    expect(await within(dialog).findByLabelText('Token GENMED-001')).toBeInTheDocument();
    expect(api.last('POST /api/v1/appointments/a1/check-in').body).toMatchObject({
      priority: 'urgent',
      payer: { kind: 'self' },
    });
  });

  it('cancelling needs a reason before anything is sent', async () => {
    const api = installFakeApi(
      base(asUser(RECEPTION), {
        'GET /api/v1/appointments/a1': ok(APPOINTMENT()),
        'POST /api/v1/appointments/a1/cancel': ok(
          APPOINTMENT({ status: 'cancelled', actions: [] }),
        ),
      }),
    );
    renderApp({ path: '/appointments/a1' });
    await screen.findByRole('heading', { name: /January 7, 2030/ });
    await click('Cancel appointment');
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }));
    expect(await within(dialog).findByText(/at least 3 characters/)).toBeInTheDocument();
    expect(api.count('POST /api/v1/appointments/a1/cancel')).toBe(0);
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Patient called');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }));
    await waitFor(() =>
      expect(api.last('POST /api/v1/appointments/a1/cancel').body).toEqual({
        reason: 'Patient called',
      }),
    );
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  });
});

describe('walk-in registration', () => {
  it('refuses a patient who already has an appointment today and points to it', async () => {
    installFakeApi(
      base(asUser(RECEPTION), {
        'GET /api/v1/patients/p1': ok(PATIENT_DETAIL),
        'GET /api/v1/schedules/places': ok(PLACES),
        'GET /api/v1/schedules/providers': ok(PROVIDERS),
        'POST /api/v1/opd/walk-in': fail(
          409,
          'CONFLICT',
          'This patient has appointment APT-000009 today — check it in instead',
          [{ path: 'patientId', message: 'x', code: 'has_appointment', appointmentId: 'a9' }],
        ),
      }),
    );
    renderApp({ path: '/opd/walk-in?patientId=p1' });
    await screen.findByRole('heading', { name: 'Aarav Kulkarni' });
    await click('Continue');
    await screen.findByRole('combobox', { name: /Department/ });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Department/ }), 'd1');
    await click('Continue');
    await click('Continue');
    expect(await screen.findByText('General Medicine, Main Campus')).toBeInTheDocument();
    await click(/Register & issue token/);
    expect(await screen.findByRole('alert')).toHaveTextContent('check it in instead');
    expect(screen.getByRole('link', { name: 'Open that appointment' })).toHaveAttribute(
      'href',
      '/appointments/a9',
    );
  });

  it('registers the existing patient with priority and shows the token', async () => {
    const api = installFakeApi(
      base(asUser(RECEPTION), {
        'GET /api/v1/patients/p1': ok(PATIENT_DETAIL),
        'GET /api/v1/schedules/places': ok(PLACES),
        'GET /api/v1/schedules/providers': ok(PROVIDERS),
        'POST /api/v1/opd/walk-in': {
          status: 201,
          body: {
            success: true,
            data: {
              encounter: {
                id: 'e1',
                patient: identity(),
                department: { name: 'General Medicine' },
              },
              queue: { id: 'q1', tokenLabel: 'GENMED-004', priority: 'emergency', provider: null },
            },
            requestId: 'r',
          },
        },
      }),
    );
    renderApp({ path: '/opd/walk-in?patientId=p1' });
    await screen.findByRole('heading', { name: 'Aarav Kulkarni' });
    await click('Continue');
    await screen.findByRole('combobox', { name: /Department/ });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Department/ }), 'd1');
    await click('Continue');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Priority' }), 'emergency');
    await userEvent.type(screen.getByRole('textbox', { name: /Reason for visit/ }), 'Chest pain');
    await click('Continue');
    await click(/Register & issue token/);
    expect(await screen.findByLabelText('Token GENMED-004')).toBeInTheDocument();
    expect(api.last('POST /api/v1/opd/walk-in').body).toMatchObject({
      patientId: 'p1',
      facilityId: 'f1',
      departmentId: 'd1',
      priority: 'emergency',
      reason: 'Chest pain',
    });
    expect(api.last('POST /api/v1/opd/walk-in').body).not.toHaveProperty('providerId'); // "any doctor" sends no provider
  });
});

const ENTRY = (over = {}) => ({
  id: 'q1',
  tokenNumber: 1,
  tokenLabel: 'GENMED-001',
  status: 'waiting',
  priority: 'routine',
  priorityReason: null,
  patient: identity(),
  provider: PROVIDERS.items[0],
  providerId: 'u1',
  facilityId: 'f1',
  departmentId: 'd1',
  encounter: { id: 'e1', number: 'ENC-000001', source: 'appointment' },
  appointment: { id: 'a1', number: 'APT-000001', startTime: '10:00' },
  reason: 'Fever',
  checkedInAt: '2030-01-07T04:30:00Z',
  calledAt: null,
  callCount: 0,
  position: 1,
  waitMinutes: 12,
  delayed: false,
  actions: ['call', 'priority', 'reassign', 'cancel'],
  ...over,
});
const BOARD = (items) => ({
  date: '2030-01-07',
  timezone: 'Asia/Kolkata',
  delayMinutes: 30,
  counts: {
    waiting: items.filter((i) => i.status === 'waiting').length,
    called: 0,
    in_consultation: 0,
    completed: 3,
    skipped: 0,
    cancelled: 0,
  },
  items,
});

describe('queue board', () => {
  const queueRoutes = (user, items) =>
    base(user, {
      'GET /api/v1/schedules/places': ok(PLACES),
      'GET /api/v1/schedules/providers': ok(PROVIDERS),
      'GET /api/v1/opd/queue': ok(BOARD(items)),
    });

  it('shows the queue in the server’s order with counts, priority, delay and position', async () => {
    installFakeApi(
      base(asUser(RECEPTION), {
        'GET /api/v1/schedules/places': ok(PLACES),
        'GET /api/v1/schedules/providers': ok(PROVIDERS),
        'GET /api/v1/opd/queue': ok(
          BOARD([
            ENTRY({
              id: 'q2',
              tokenLabel: 'GENMED-009',
              priority: 'emergency',
              patient: identity({ id: 'p9', displayName: 'Neha Chavan' }),
              position: 1,
            }),
            ENTRY({ delayed: true, waitMinutes: 55, position: 2 }),
          ]),
        ),
      }),
    );
    renderApp({ path: '/opd/queue' });
    const waiting = await screen.findByRole('list', { name: /Waiting patients, in service order/ });
    const cards = within(waiting).getAllByRole('listitem');
    expect(cards[0]).toHaveTextContent('Neha Chavan');
    expect(cards[0]).toHaveTextContent('Emergency');
    expect(cards[1]).toHaveTextContent('Aarav Kulkarni');
    expect(cards[1]).toHaveTextContent('Delayed');
    expect(cards[1]).toHaveTextContent('55 min');
    expect(screen.getAllByText('Completed today').length).toBeGreaterThan(0);
  });

  it('refetches when the server signals a queue change — no page refresh', async () => {
    const api = installFakeApi(queueRoutes(asUser(RECEPTION), [ENTRY()]));
    renderApp({ path: '/opd/queue' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.getByText('Live')).toBeInTheDocument();
    const before = api.count('GET /api/v1/opd/queue');
    api.on(
      'GET /api/v1/opd/queue',
      ok(
        BOARD([
          ENTRY(),
          ENTRY({
            id: 'q2',
            tokenLabel: 'GENMED-002',
            patient: identity({ id: 'p2', displayName: 'Diya Deshmukh' }),
            position: 2,
          }),
        ]),
      ),
    );
    socketStub.last.emit('queue.entry.changed', {
      id: 'q2',
      change: 'created',
      status: 'waiting',
      tokenLabel: 'GENMED-002',
    });
    expect(await screen.findByText('Diya Deshmukh')).toBeInTheDocument();
    expect(api.count('GET /api/v1/opd/queue')).toBeGreaterThan(before);
  });

  it('a read-only user sees the board but none of the queue actions', async () => {
    installFakeApi(queueRoutes(asUser(OBSERVER), [ENTRY({ actions: [] })]));
    renderApp({ path: '/opd/queue' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.queryByRole('button', { name: 'Call' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Call next patient' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Register walk-in' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Aarav Kulkarni/ }));
    expect(await screen.findByText('Open patient record')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel visit' })).not.toBeInTheDocument();
  });

  it('call-next needs a department; skipping and cancelling go through the API with a reason', async () => {
    const api = installFakeApi({
      ...queueRoutes(asUser(RECEPTION), [
        ENTRY(),
        ENTRY({
          id: 'q3',
          tokenLabel: 'GENMED-003',
          status: 'called',
          patient: identity({ id: 'p3', displayName: 'Ishaan Patil' }),
          actions: ['call', 'skip', 'requeue', 'cancel', 'priority', 'reassign'],
        }),
      ]),
      'POST /api/v1/opd/queue/q3/skip': ok(ENTRY({ id: 'q3', status: 'skipped' })),
      'POST /api/v1/opd/queue/q1/cancel': ok({ encounter: {}, queue: {} }),
    });
    renderApp({ path: '/opd/queue' });
    await screen.findByText('Aarav Kulkarni');
    expect(screen.getByRole('button', { name: 'Call next patient' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'General Medicine' }));
    await waitFor(() => expect(api.last('GET /api/v1/opd/queue').query.departmentId).toBe('d1'));
    // select the called patient and skip
    await userEvent.click(screen.getByRole('button', { name: /Ishaan Patil/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(api.count('POST /api/v1/opd/queue/q3/skip')).toBe(1));
    // cancel the first patient: a reason is mandatory
    await userEvent.click(screen.getByRole('button', { name: /Aarav Kulkarni/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel visit' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel visit' }));
    expect(await within(dialog).findByText(/at least 3 characters/)).toBeInTheDocument();
    expect(api.count('POST /api/v1/opd/queue/q1/cancel')).toBe(0);
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Left the hospital',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel visit' }));
    await waitFor(() =>
      expect(api.last('POST /api/v1/opd/queue/q1/cancel').body).toEqual({
        reason: 'Left the hospital',
      }),
    );
  });

  it('priority changes need a reason', async () => {
    const api = installFakeApi({
      ...queueRoutes(asUser(RECEPTION), [ENTRY()]),
      'POST /api/v1/opd/queue/q1/priority': ok(ENTRY({ priority: 'urgent' })),
    });
    renderApp({ path: '/opd/queue' });
    await userEvent.click(await screen.findByRole('button', { name: /Aarav Kulkarni/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Change priority' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change priority' }));
    expect(await within(dialog).findByText(/Say why the priority changes/)).toBeInTheDocument();
    expect(api.count('POST /api/v1/opd/queue/q1/priority')).toBe(0);
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Elderly and breathless',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change priority' }));
    await waitFor(() =>
      expect(api.last('POST /api/v1/opd/queue/q1/priority').body).toEqual({
        priority: 'urgent',
        reason: 'Elderly and breathless',
      }),
    );
  });

  it('an empty queue and a failing board are explained', async () => {
    const api = installFakeApi(queueRoutes(asUser(RECEPTION), []));
    const { unmount } = renderApp({ path: '/opd/queue' });
    expect(await screen.findByText('The queue is clear')).toBeInTheDocument();
    unmount();
    apiClient.clearSession(); // a cold start: nothing cached, so the failure is an initial failure
    api.on('GET /api/v1/opd/queue', fail(503, 'SERVICE_UNAVAILABLE', 'Down'));
    renderApp({ path: '/opd/queue' });
    expect(await screen.findByText('Could not load the queue')).toBeInTheDocument();
  });

  it('keeps showing the last board when a refresh fails, instead of blanking it', async () => {
    const api = installFakeApi(queueRoutes(asUser(RECEPTION), [ENTRY()]));
    const { unmount } = renderApp({ path: '/opd/queue' });
    expect(await screen.findAllByText('Aarav Kulkarni')).not.toHaveLength(0);
    unmount();
    api.on('GET /api/v1/opd/queue', fail(503, 'SERVICE_UNAVAILABLE', 'Down'));
    renderApp({ path: '/opd/queue' });
    // the cached board is shown and stays after the refresh fails
    expect(await screen.findAllByText('Aarav Kulkarni')).not.toHaveLength(0);
    await waitFor(() => expect(api.count('GET /api/v1/opd/queue')).toBeGreaterThan(1));
    expect(screen.queryByText('Could not load the queue')).not.toBeInTheDocument();
    expect(screen.getAllByText('Aarav Kulkarni')).not.toHaveLength(0);
  });
});

describe('doctor workspace', () => {
  it('lists my patients in service order and starting a consultation opens the visit', async () => {
    const api = installFakeApi(
      base(asUser(DOCTOR, 'u1'), {
        'GET /api/v1/schedules/places': ok(PLACES),
        'GET /api/v1/opd/queue': ok(BOARD([ENTRY({ actions: ['call', 'start'] })])),
        'GET /api/v1/opd/summary': ok({
          date: '2030-01-07',
          appointments: { scheduled: 2, no_show: 1, cancelled: 4 },
          queue: { waiting: 1, completed: 3 },
        }),
        'POST /api/v1/encounters/e1/start': ok({ encounter: { id: 'e1' } }),
        'GET /api/v1/encounters/e1': ok({
          id: 'e1',
          number: 'ENC-000001',
          status: 'in_consultation',
          patient: identity(),
          provider: { id: 'u1', displayName: 'Vikram Singh' },
          department: { id: 'd1', name: 'General Medicine' },
          facility: { id: 'f1', name: 'Main Campus' },
          actions: ['complete'],
          permissions: { clinicalRead: false },
          source: 'appointment',
          priority: 'routine',
        }),
      }),
    );
    const { router } = renderApp({ path: '/workspace' });
    await screen.findByRole('heading', { name: 'My workspace' });
    expect(await screen.findByText('Aarav Kulkarni')).toBeInTheDocument();
    // appointments counted without the cancelled ones
    await waitFor(() =>
      expect(screen.getByText('My appointments').closest('.stile')).toHaveTextContent('3'),
    );
    expect(api.last('GET /api/v1/opd/queue').query).toMatchObject({
      providerId: 'u1',
      includePool: 'true',
    });
    await click('Start consultation');
    await waitFor(() => expect(router.state.location.pathname).toBe('/encounters/e1'));
    expect(api.count('POST /api/v1/encounters/e1/start')).toBe(1);
  });
});

const ENCOUNTER = (over = {}) => ({
  id: 'e1',
  number: 'ENC-000001',
  status: 'in_consultation',
  type: 'opd',
  source: 'walk_in',
  priority: 'routine',
  reason: 'Fever',
  localDate: '2030-01-07',
  registeredAt: '2030-01-07T04:30:00Z',
  startedAt: '2030-01-07T04:40:00Z',
  completedAt: null,
  patient: identity(),
  provider: { id: 'u1', displayName: 'Vikram Singh' },
  facility: { id: 'f1', name: 'Main Campus' },
  department: { id: 'd1', name: 'General Medicine' },
  appointment: null,
  queue: { id: 'q1', tokenLabel: 'GENMED-001', status: 'in_consultation' },
  actions: ['complete', 'cancel'],
  permissions: {
    clinicalRead: true,
    clinicalWrite: true,
    vitalsRead: true,
    vitalsWrite: true,
    diagnosisRead: true,
    diagnosisWrite: true,
    prescriptionRead: true,
    prescriptionWrite: true,
    orderRead: true,
    orderCreate: true,
  },
  ...over,
});
const CONSULT = (over = {}) => ({
  encounterId: 'e1',
  status: 'in_consultation',
  revision: 0,
  sections: {
    chiefComplaint: '',
    historyOfPresentIllness: '',
    pastHistory: '',
    examination: '',
    assessment: '',
    plan: '',
  },
  followUp: { date: null, instructions: '' },
  savedAt: null,
  savedBy: null,
  editable: true,
  ...over,
});
const SUMMARY = {
  patient: identity(),
  openEncounterId: 'e1',
  encounters: [],
  vitals: [],
  diagnoses: [],
  prescriptions: [],
  orders: [],
  canViewPatientRecord: true,
};

const visitRoutes = (user, enc, consult, extra = {}) =>
  base(user, {
    'GET /api/v1/encounters/e1': ok(enc),
    'GET /api/v1/encounters/e1/consultation': ok(consult),
    'GET /api/v1/clinical/patients/p1/summary': ok(SUMMARY),
    'GET /api/v1/encounters/e1/vitals': ok({ items: [] }),
    'GET /api/v1/clinical/patients/p1/vitals': ok({ items: [] }),
    ...extra,
  });

describe('consultation workspace', () => {
  it('reception sees that the visit exists but never loads clinical content', async () => {
    const api = installFakeApi(
      visitRoutes(
        asUser(RECEPTION),
        ENCOUNTER({
          actions: [],
          permissions: {
            clinicalRead: false,
            clinicalWrite: false,
            vitalsRead: false,
            vitalsWrite: false,
            diagnosisRead: false,
            prescriptionRead: false,
            orderRead: false,
          },
        }),
        CONSULT(),
      ),
    );
    renderApp({ path: '/encounters/e1' });
    expect(
      await screen.findByText('Clinical content is not available to your role'),
    ).toBeInTheDocument();
    expect(screen.getByText('GENMED-001')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(api.count('GET /api/v1/encounters/e1/consultation')).toBe(0);
    expect(api.count('GET /api/v1/encounters/e1/vitals')).toBe(0);
  });

  it('the assigned doctor documents the consultation: structured sections, explicit save with the revision, only changed sections sent', async () => {
    const api = installFakeApi(
      visitRoutes(
        asUser(DOCTOR, 'u1'),
        ENCOUNTER(),
        CONSULT({ revision: 4, sections: { ...CONSULT().sections, plan: 'Existing plan' } }),
        {
          'PUT /api/v1/encounters/e1/consultation': ok(
            CONSULT({
              revision: 5,
              savedAt: '2030-01-07T05:00:00Z',
              sections: {
                ...CONSULT().sections,
                plan: 'Existing plan',
                chiefComplaint: 'Fever for 3 days',
              },
            }),
          ),
        },
      ),
    );
    renderApp({ path: '/encounters/e1' });
    const complaint = await screen.findByRole('textbox', { name: 'Chief complaint' });
    expect(screen.getByRole('textbox', { name: 'Plan' })).toHaveValue('Existing plan');
    await userEvent.type(complaint, 'Fever for 3 days');
    expect((await screen.findAllByText('Unsaved changes')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole('button', { name: 'Save now' })[0]);
    await waitFor(() => expect(api.count('PUT /api/v1/encounters/e1/consultation')).toBe(1));
    expect(api.last('PUT /api/v1/encounters/e1/consultation').body).toEqual({
      revision: 4,
      autosave: false,
      sections: { chiefComplaint: 'Fever for 3 days' },
    });
    expect((await screen.findAllByText(/All changes saved/)).length).toBeGreaterThan(0);
  });

  it('autosaves after a pause (marked as an autosave) without any click', async () => {
    const api = installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'PUT /api/v1/encounters/e1/consultation': ok(
          CONSULT({ revision: 1, savedAt: '2030-01-07T05:00:00Z' }),
        ),
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.type(await screen.findByRole('textbox', { name: 'Chief complaint' }), 'Cough');
    await waitFor(() => expect(api.count('PUT /api/v1/encounters/e1/consultation')).toBe(1), {
      timeout: 5000,
    });
    expect(api.last('PUT /api/v1/encounters/e1/consultation').body).toMatchObject({
      autosave: true,
      sections: { chiefComplaint: 'Cough' },
    });
  }, 10000);

  it('an edit conflict never overwrites silently: the doctor chooses to load the latest or to keep theirs', async () => {
    let latest = CONSULT({
      revision: 7,
      sections: { ...CONSULT().sections, chiefComplaint: 'Colleague’s version' },
    });
    const api = installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'PUT /api/v1/encounters/e1/consultation': fail(409, 'CONFLICT', 'changed elsewhere', [
          { path: 'revision', message: 'Stale', code: 'stale_revision' },
        ]),
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Chief complaint' }),
      'My version',
    );
    await userEvent.click(screen.getAllByRole('button', { name: 'Save now' })[0]);
    expect(
      await screen.findByText('This consultation was changed somewhere else.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been overwritten/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toHaveValue('My version'); // the doctor's text is still on screen
    api.on('GET /api/v1/encounters/e1/consultation', ok(latest));
    await click(/Load the latest version/);
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toHaveValue(
        'Colleague’s version',
      ),
    );
    expect(
      screen.queryByText('This consultation was changed somewhere else.'),
    ).not.toBeInTheDocument();
    latest = null;
  });

  it('a colleague’s consultation and a completed visit are read-only', async () => {
    installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u2'), ENCOUNTER({ actions: [] }), CONSULT({ editable: false })),
    );
    const { unmount } = renderApp({ path: '/encounters/e1' });
    expect(await screen.findByText(/belongs to Vikram Singh/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Complete visit' })).not.toBeInTheDocument();
    unmount();
    installFakeApi(
      visitRoutes(
        asUser(DOCTOR, 'u1'),
        ENCOUNTER({ status: 'completed', completedAt: '2030-01-07T05:00:00Z', actions: [] }),
        CONSULT({ status: 'completed', editable: false }),
      ),
    );
    renderApp({ path: '/encounters/e1' });
    expect(
      await screen.findByText(/The record is frozen — add an addendum note/),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save now' })).not.toBeInTheDocument();
  });

  it('completing the visit asks for confirmation, explains the freeze, and surfaces the draft-prescription rule', async () => {
    const api = installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'POST /api/v1/encounters/e1/complete': (call) =>
          call.body.discardDrafts
            ? ok({ encounter: ENCOUNTER({ status: 'completed' }) })
            : fail(409, 'CONFLICT', 'draft', [
                { path: 'prescription', message: 'x', code: 'draft_prescription' },
              ]),
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await screen.findByRole('textbox', { name: 'Chief complaint' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Complete visit' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/frozen/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Complete visit' }));
    expect(
      await within(dialog).findByText(/draft prescription with medications/),
    ).toBeInTheDocument();
    expect(api.last('POST /api/v1/encounters/e1/complete').body).toEqual({});
  });

  it('leaving with unsaved changes asks first; staying keeps the work', async () => {
    installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'PUT /api/v1/encounters/e1/consultation': fail(500, 'INTERNAL_ERROR', 'down'),
      }),
    );
    const { router } = renderApp({ path: '/encounters/e1' });
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Chief complaint' }),
      'Unsaved text',
    );
    await userEvent.click(screen.getByRole('link', { name: 'Appointments' }));
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(router.state.location.pathname).toBe('/encounters/e1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay on this page' }));
    expect(screen.getByRole('textbox', { name: 'Chief complaint' })).toHaveValue('Unsaved text');
    expect(router.state.location.pathname).toBe('/encounters/e1');
  });
});

describe('vitals', () => {
  it('invalid values are caught at the keyboard with field messages; nothing is sent', async () => {
    const api = installFakeApi(
      visitRoutes(
        asUser(NURSE, 'n1'),
        ENCOUNTER({
          permissions: {
            clinicalRead: false,
            clinicalWrite: false,
            vitalsRead: true,
            vitalsWrite: true,
            diagnosisRead: false,
            prescriptionRead: true,
            orderRead: false,
          },
          actions: [],
          status: 'waiting',
        }),
        CONSULT(),
        { 'POST /api/v1/encounters/e1/vitals': ok({}) },
      ),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Record vitals' }));
    const drawer = await screen.findByRole('dialog');
    await userEvent.type(within(drawer).getByRole('textbox', { name: /Heart rate/ }), '720');
    await userEvent.type(within(drawer).getByRole('textbox', { name: /Systolic/ }), '150');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Save vitals' }));
    expect(
      await within(drawer).findByText(/Heart rate should be between 20 and 300/),
    ).toBeInTheDocument();
    expect(within(drawer).getByText('Blood pressure needs both numbers.')).toBeInTheDocument();
    expect(api.count('POST /api/v1/encounters/e1/vitals')).toBe(0);
    // a nurse sees no consultation or diagnosis tabs
    expect(screen.queryByRole('tab', { name: 'Consultation' })).not.toBeInTheDocument();
  });

  it('valid vitals are sent as numbers with BMI previewed', async () => {
    const api = installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'POST /api/v1/encounters/e1/vitals': {
          status: 201,
          body: { success: true, data: { id: 'v1' }, requestId: 'r' },
        },
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.click(await screen.findByRole('button', { name: 'Record vitals' }));
    const drawer = await screen.findByRole('dialog');
    await userEvent.type(within(drawer).getByRole('textbox', { name: /Heart rate/ }), '110');
    await userEvent.type(within(drawer).getByRole('textbox', { name: /Height/ }), '172');
    await userEvent.type(within(drawer).getByRole('textbox', { name: /Weight/ }), '78');
    expect(within(drawer).getByText('26.4')).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Save vitals' }));
    await waitFor(() => expect(api.count('POST /api/v1/encounters/e1/vitals')).toBe(1));
    expect(api.last('POST /api/v1/encounters/e1/vitals').body).toEqual({
      heartRate: 110,
      heightCm: 172,
      weightKg: 78,
    });
  });
});

describe('prescription foundation', () => {
  const RX = (over = {}) => ({
    id: 'rx1',
    number: 'RX-000001',
    encounterId: 'e1',
    status: 'draft',
    revision: 0,
    notes: null,
    items: [],
    provider: { id: 'u1', displayName: 'Vikram Singh' },
    createdAt: '2030-01-07T05:00:00Z',
    ...over,
  });

  it('start a draft, fill a medication, issue it (saving first) after confirming', async () => {
    let list = { items: [] };
    const api = installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'GET /api/v1/encounters/e1/prescriptions': () => ok(list),
        'POST /api/v1/encounters/e1/prescriptions': () => {
          list = { items: [RX()] };
          return { status: 201, body: { success: true, data: RX(), requestId: 'r' } };
        },
        'PATCH /api/v1/clinical/prescriptions/rx1': () => {
          list = {
            items: [
              RX({
                revision: 1,
                items: [
                  {
                    id: 'i1',
                    medicationName: 'Paracetamol 500 mg',
                    dosage: '1 tablet',
                    route: 'oral',
                    frequency: 'Twice daily',
                    duration: null,
                    quantity: null,
                    instructions: null,
                  },
                ],
              }),
            ],
          };
          return ok(list.items[0]);
        },
        'POST /api/v1/clinical/prescriptions/rx1/issue': ok(RX({ status: 'issued' })),
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Prescription' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start a prescription' }));
    await userEvent.type(
      await screen.findByRole('textbox', { name: /Medication/ }),
      'Paracetamol 500 mg',
    );
    // an incomplete row cannot be issued
    await userEvent.click(screen.getByRole('button', { name: 'Issue prescription' }));
    expect(await screen.findByText('Dosage is required.')).toBeInTheDocument();
    expect(screen.getByText('Frequency is required.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Dosage/ }), '1 tablet');
    await userEvent.type(screen.getByRole('combobox', { name: /Frequency/ }), 'Twice daily');
    await userEvent.click(screen.getByRole('button', { name: 'Issue prescription' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/cannot be edited/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue prescription' }));
    await waitFor(() => expect(api.count('POST /api/v1/clinical/prescriptions/rx1/issue')).toBe(1));
    expect(api.last('PATCH /api/v1/clinical/prescriptions/rx1').body).toMatchObject({
      revision: 0,
      items: [
        {
          medicationName: 'Paracetamol 500 mg',
          dosage: '1 tablet',
          frequency: 'Twice daily',
          route: 'oral',
        },
      ],
    });
    expect(api.last('POST /api/v1/clinical/prescriptions/rx1/issue').body).toEqual({ revision: 1 });
  });
});

describe('diagnosis', () => {
  it('a second primary diagnosis is explained in the form, not lost', async () => {
    installFakeApi(
      visitRoutes(asUser(DOCTOR, 'u1'), ENCOUNTER(), CONSULT(), {
        'GET /api/v1/encounters/e1/diagnoses': ok({ items: [] }),
        'POST /api/v1/encounters/e1/diagnoses': fail(409, 'CONFLICT', 'primary exists', [
          { path: 'rank', message: 'x', code: 'primary_exists' },
        ]),
      }),
    );
    renderApp({ path: '/encounters/e1' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Diagnosis' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add diagnosis' }));
    await userEvent.type(screen.getByRole('textbox', { name: /^Diagnosis/ }), 'Viral fever');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Rank' }), 'primary');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add diagnosis' }).at(-1));
    expect(
      await screen.findByText(/A primary diagnosis already exists for this visit/),
    ).toBeInTheDocument();
  });
});

describe('schedules', () => {
  const SCHEDULE = {
    id: 's1',
    facilityId: 'f1',
    facilityName: 'Main Campus',
    departmentId: 'd1',
    departmentName: 'General Medicine',
    providerId: 'u1',
    provider: PROVIDERS.items[0],
    slotMinutes: 15,
    weekly: [
      { day: 'mon', ranges: [{ start: '09:00', end: '13:00' }] },
      { day: 'tue', ranges: [{ start: '09:00', end: '13:00' }] },
      { day: 'wed', ranges: [{ start: '09:00', end: '13:00' }] },
    ],
    validFrom: null,
    validTo: null,
    notes: null,
    status: 'active',
  };
  const routes = (user) =>
    base(user, {
      'GET /api/v1/schedules': ok([SCHEDULE], meta()),
      'GET /api/v1/schedules/places': ok(PLACES),
      'GET /api/v1/schedules/providers': ok(PROVIDERS),
    });

  it('read-only users see the patterns but no way to change them; managers can create with validation', async () => {
    installFakeApi(routes(asUser(['schedule.read'])));
    const { unmount } = renderApp({ path: '/schedules' });
    expect(await screen.findByText('Mon–Wed: 9:00 AM–1:00 PM')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New schedule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    unmount();
    const api = installFakeApi({
      ...routes(asUser(['schedule.read', 'schedule.manage'])),
      'POST /api/v1/schedules': {
        status: 201,
        body: { success: true, data: SCHEDULE, requestId: 'r' },
      },
    });
    renderApp({ path: '/schedules' });
    await userEvent.click(await screen.findByRole('button', { name: 'New schedule' }));
    const drawer = await screen.findByRole('dialog');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Create schedule' }));
    expect(
      await within(drawer).findByText('Choose the facility, department and provider.'),
    ).toBeInTheDocument();
    expect(within(drawer).getByText('Choose at least one working day.')).toBeInTheDocument();
    expect(api.count('POST /api/v1/schedules')).toBe(0);
  });

  it('overlapping sessions on one day are caught before saving', async () => {
    installFakeApi(routes(asUser(['schedule.read', 'schedule.manage'])));
    renderApp({ path: '/schedules' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const drawer = await screen.findByRole('dialog');
    await userEvent.click(within(drawer).getAllByRole('button', { name: /Add a session/ })[0]);
    const start = within(drawer).getByLabelText('Monday session 2 start');
    await userEvent.clear(start);
    await userEvent.type(start, '11:00');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Save schedule' }));
    expect(await within(drawer).findByText(/Monday: two sessions overlap/)).toBeInTheDocument();
  });
});

describe('route access and navigation', () => {
  it('every Phase 3 route is closed to users without its permission', async () => {
    for (const path of [
      '/appointments',
      '/appointments/calendar',
      '/schedules',
      '/opd',
      '/opd/queue',
      '/encounters',
      '/workspace',
      '/clinical/patients/p1',
      '/prescriptions/rx1/print',
    ]) {
      installFakeApi(base(asUser(['patient.read'])));
      const { unmount } = renderApp({ path });
      expect(
        await screen.findByText('You don’t have access to this page'),
        path,
      ).toBeInTheDocument();
      unmount();
    }
  });

  it('the sidebar is built from permissions: reception, doctor and nurse see different Clinical items', async () => {
    const itemsFor = async (perms) => {
      installFakeApi(base(asUser(perms), { 'GET /api/v1/schedules/places': ok(PLACES) }));
      const { unmount } = renderApp({ path: '/' });
      await screen.findByText(/Welcome, Sam/);
      const nav =
        screen.getByRole('navigation', { name: /primary|main|sidebar/i }) ??
        document.querySelector('nav');
      const links = within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent.trim());
      unmount();
      return links;
    };
    const reception = await itemsFor(RECEPTION);
    expect(reception).toEqual(
      expect.arrayContaining([
        'OPD front desk',
        'Queue',
        'Appointments',
        'Visits',
        'Provider schedules',
      ]),
    );
    expect(reception).not.toContain('My workspace');
    const doctor = await itemsFor(DOCTOR);
    expect(doctor).toContain('My workspace');
    expect(doctor).not.toContain('OPD front desk');
    const nurse = await itemsFor(NURSE);
    expect(nurse).toEqual(expect.arrayContaining(['Queue', 'Appointments', 'Visits']));
    expect(nurse).not.toContain('My workspace');
  });
});

describe('notifications (server-backed inbox)', () => {
  it('the bell shows the server’s unread count, refetches on a live signal, and marks everything read through the API', async () => {
    const api = installFakeApi(
      base(asUser(['notification.read']), {
        'GET /api/v1/notifications': ok(
          [
            {
              id: 'n1',
              type: 'appointment.booked',
              title: 'Appointment booked',
              body: 'Your appointment APT-000001 is booked.',
              read: false,
              createdAt: '2030-01-01T10:00:00Z',
            },
          ],
          { ...meta(), unread: 2 },
        ),
        'POST /api/v1/notifications/read-all': ok({ updated: 2 }),
      }),
    );
    renderApp({ path: '/' });
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    const before = api.count('GET /api/v1/notifications');
    socketStub.last.emit('notification.created', {
      id: 'n2',
      type: 'appointment.confirmed',
      title: 'Appointment confirmed',
      createdAt: '2030-01-02T10:00:00Z',
    });
    await waitFor(() => expect(api.count('GET /api/v1/notifications')).toBeGreaterThan(before));
    await userEvent.click(bell);
    expect(await screen.findByText('Your appointment APT-000001 is booked.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(api.count('POST /api/v1/notifications/read-all')).toBe(1));
  });
});

describe('print prescription', () => {
  it('renders a clean sheet with patient identity, the facility and the prescriber', async () => {
    installFakeApi(
      base(asUser(['prescription.read']), {
        'GET /api/v1/clinical/prescriptions/rx1': ok({
          id: 'rx1',
          number: 'RX-000001',
          status: 'issued',
          date: '2030-01-07',
          notes: 'Review in a week',
          issuedAt: '2030-01-07T05:00:00Z',
          items: [
            {
              id: 'i1',
              medicationName: 'Paracetamol 500 mg tablet',
              dosage: '1 tablet',
              route: 'oral',
              frequency: 'Twice daily',
              duration: { value: 5, unit: 'days' },
              quantity: 10,
              instructions: 'After food',
            },
          ],
          provider: { displayName: 'Vikram Singh', designation: 'General Physician' },
          patient: identity(),
          facility: { name: 'Main Campus', phone: '+91 253 000 0000' },
          encounter: { id: 'e1' },
        }),
      }),
    );
    renderApp({ path: '/prescriptions/rx1/print' });
    expect(await screen.findByText('RX-000001')).toBeInTheDocument();
    expect(screen.getByText('Main Campus')).toBeInTheDocument();
    expect(screen.getByText('Aarav Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Paracetamol 500 mg tablet')).toBeInTheDocument();
    expect(screen.getByText('5 days')).toBeInTheDocument();
    expect(screen.getByText(/Vikram Singh, General Physician/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });
});

describe('clinical overview', () => {
  it('each section appears only when the API returns it (permission-gated server-side)', async () => {
    installFakeApi(
      base(asUser(['encounter.read', 'vitals.read']), {
        'GET /api/v1/clinical/patients/p1/summary': ok({
          patient: identity(),
          openEncounterId: null,
          canViewPatientRecord: false,
          encounters: [
            {
              id: 'e1',
              number: 'ENC-000001',
              localDate: '2030-01-07',
              status: 'completed',
              source: 'walk_in',
              department: { name: 'General Medicine' },
              provider: { displayName: 'Vikram Singh' },
              reason: 'Fever',
            },
          ],
          vitals: [
            {
              id: 'v1',
              recordedAt: '2030-01-07T05:00:00Z',
              heartRate: 80,
              systolic: 120,
              spo2: 98,
              temperatureC: 37,
              weightKg: 70,
            },
          ],
          diagnoses: null,
          prescriptions: null,
          orders: null,
        }),
      }),
    );
    renderApp({ path: '/clinical/patients/p1' });
    expect(await screen.findByRole('heading', { name: 'Visits' })).toBeInTheDocument();
    expect(screen.getByText('Vitals trend')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Diagnoses' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Prescriptions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Patient record' })).not.toBeInTheDocument();
    expect(text).toBeTypeOf('function');
  });
});
