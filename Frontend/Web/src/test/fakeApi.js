import { vi } from 'vitest';

/**
 * Fake backend over a stubbed global fetch. Handlers are keyed "METHOD /path" and receive
 * { url, method, headers, body, query }. Unhandled calls fail loudly so tests never pass by
 * accidentally hitting nothing.
 */
export const ok = (data, meta) => ({
  status: 200,
  body: { success: true, data, ...(meta ? { meta } : {}), requestId: 'req-test-1' },
});
export const noContent = () => ({ status: 204 });
export const fail = (status, code, message = code, details = []) => ({
  status,
  body: { success: false, error: { code, message, details }, requestId: 'req-test-err' },
});

export function installFakeApi(handlers = {}) {
  const calls = [];
  const table = { ...handlers };
  const fetchMock = vi.fn(async (url, init = {}) => {
    const u = new URL(url, 'http://localhost');
    const method = (init.method ?? 'GET').toUpperCase();
    const call = {
      key: `${method} ${u.pathname}`,
      url: u.pathname + u.search,
      method,
      headers: init.headers ?? {},
      // JSON bodies are parsed; a File/Blob (raw uploads) is passed through untouched.
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      query: Object.fromEntries(u.searchParams),
      credentials: init.credentials,
    };
    calls.push(call);
    const handler = table[call.key];
    if (!handler) throw new Error(`fakeApi: no handler for ${call.key}`);
    const res = typeof handler === 'function' ? await handler(call) : handler;
    const body = res.body === undefined ? null : JSON.stringify(res.body);
    return new Response(res.status === 204 ? null : body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', ...(res.headers ?? {}) },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    calls,
    fetchMock,
    on: (key, handler) => {
      table[key] = handler;
    },
    count: (key) => calls.filter((c) => c.key === key).length,
    last: (key) => calls.filter((c) => c.key === key).at(-1),
  };
}

export const session = (over = {}) => ({
  accessToken: 'access-token-aaaaaaaaaaaaaaaaaaaa', // secret-scan:allow (test fixture, not a credential)
  expiresIn: 900,
  tokenType: 'Bearer',
  sessionId: 's1',
  mustChangePassword: false,
  user: {
    id: 'u1',
    email: 'ana@hospital.example',
    name: { first: 'Ana', last: 'Rao' },
    userType: 'staff',
    status: 'active',
  },
  permissions: [],
  grants: [],
  ...over,
});

export const ROLE_ADMIN = session({
  permissions: ['role.read', 'permission.read', 'audit.read'],
  grants: [
    {
      roleId: 'r1',
      roleKey: 'hospital_admin',
      scope: { organizationId: 'o1', facilityIds: [], departmentIds: [] },
    },
  ],
});

export const ROLE_RECEPTION = session({
  user: {
    id: 'u2',
    email: 'rita@hospital.example',
    name: { first: 'Rita', last: 'K' },
    userType: 'staff',
    status: 'active',
  },
  permissions: ['patient.read', 'appointment.create'],
  grants: [
    {
      roleId: 'r2',
      roleKey: 'receptionist',
      scope: { organizationId: 'o1', facilityIds: ['f1'], departmentIds: [] },
    },
  ],
});
