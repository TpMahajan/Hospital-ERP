import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './apiClient.js';
import { createQueryClient, queryKey } from './queryClient.js';
import { installFakeApi, ok, fail } from '../test/fakeApi.js';

const setup = (handlers, overrides = {}) => {
  const fake = installFakeApi(handlers);
  const api = createApiClient({ baseUrl: '' });
  const client = createQueryClient(api, { retryDelays: [], ...overrides });
  return { fake, api, client };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await tick();
};
const open = (client, path, query, options) => {
  const key = queryKey(path, query);
  const unsubscribe = client.subscribe(key, path, query, () => {});
  client.ensure(key, path, query, options);
  return { key, unsubscribe };
};

describe('queryKey', () => {
  it('is stable across param order and ignores empty values', () => {
    expect(queryKey('/a', { b: 2, a: 1, c: '', d: undefined })).toBe('/a?a=1&b=2');
    expect(queryKey('/a')).toBe('/a');
  });
});

describe('query client', () => {
  it('serves many consumers of one key with ONE request', async () => {
    const { fake, client } = setup({ 'GET /api/v1/profile': ok({ name: 'Ana' }) });
    const a = open(client, '/api/v1/profile');
    const b = open(client, '/api/v1/profile');
    const c = open(client, '/api/v1/profile');
    await flush();
    expect(fake.count('GET /api/v1/profile')).toBe(1);
    expect(client.peek(a.key).data).toEqual({ name: 'Ana' });
    [a, b, c].forEach((x) => x.unsubscribe());
  });

  it('stale-while-revalidate: a later consumer gets the cached data at once and one quiet refresh', async () => {
    const { fake, client } = setup({ 'GET /api/v1/list': ok(['old']) });
    const first = open(client, '/api/v1/list');
    await flush();
    first.unsubscribe();
    fake.on('GET /api/v1/list', ok(['new']));
    const second = open(client, '/api/v1/list');
    // before any network answer the previous data is already there, flagged as refreshing
    expect(client.peek(second.key).data).toEqual(['old']);
    expect(client.peek(second.key).fetching).toBe(true);
    await flush();
    expect(client.peek(second.key).data).toEqual(['new']);
    expect(fake.count('GET /api/v1/list')).toBe(2);
  });

  it('does not refetch data that is still fresh (reference data with a staleTime)', async () => {
    const { fake, client } = setup({ 'GET /api/v1/ref': ok(['x']) });
    const a = open(client, '/api/v1/ref', undefined, { staleTime: 60_000 });
    await flush();
    a.unsubscribe();
    open(client, '/api/v1/ref', undefined, { staleTime: 60_000 });
    await flush();
    expect(fake.count('GET /api/v1/ref')).toBe(1);
  });

  it('keeps the previous data when a refresh fails and reports it separately', async () => {
    const { fake, client } = setup({ 'GET /api/v1/x': ok(['good']) });
    const a = open(client, '/api/v1/x');
    await flush();
    fake.on('GET /api/v1/x', fail(500, 'INTERNAL_ERROR', 'Boom'));
    client.refetch(a.key, '/api/v1/x');
    await flush();
    const snap = client.peek(a.key);
    expect(snap.data).toEqual(['good']);
    expect(snap.error).toBeNull();
    expect(snap.refreshError.status).toBe(500);
  });

  it('a first load that fails is an error, not empty data', async () => {
    const { client } = setup({ 'GET /api/v1/x': fail(500, 'INTERNAL_ERROR', 'Boom') });
    const a = open(client, '/api/v1/x');
    await flush();
    expect(client.peek(a.key).hasData).toBe(false);
    expect(client.peek(a.key).error.status).toBe(500);
  });

  it('latest wins: a slow older response can never overwrite a newer one', async () => {
    let n = 0;
    const gates = [];
    const { client } = setup({
      'GET /api/v1/x': async () => {
        const mine = ++n;
        await new Promise((r) => gates.push(r));
        return ok({ n: mine });
      },
    });
    const a = open(client, '/api/v1/x');
    await tick();
    client.refetch(a.key, '/api/v1/x'); // a realtime signal arrives while the first is still running
    await tick();
    gates[1](); // the newer one answers first…
    await flush();
    gates[0](); // …then the older one answers late
    await flush();
    expect(client.peek(a.key).data).toEqual({ n: 2 });
  });

  it('retries transient read failures a bounded number of times, then reports the error', async () => {
    let calls = 0;
    const { client } = setup(
      {
        'GET /api/v1/x': () => {
          calls += 1;
          return fail(503, 'SERVICE_UNAVAILABLE', 'Down');
        },
      },
      { retryDelays: [1, 1] },
    );
    const a = open(client, '/api/v1/x');
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(3); // one try + two retries, never more
    expect(client.peek(a.key).error.status).toBe(503);
  });

  it('retries a flaky read until it recovers, and never retries a real answer like 404', async () => {
    let calls = 0;
    const { client } = setup(
      {
        'GET /api/v1/flaky': () => (++calls < 2 ? fail(502, 'BAD_GATEWAY') : ok(['ok'])),
        'GET /api/v1/missing': () => {
          calls += 100;
          return fail(404, 'NOT_FOUND');
        },
      },
      { retryDelays: [1, 1] },
    );
    const flaky = open(client, '/api/v1/flaky');
    await new Promise((r) => setTimeout(r, 30));
    expect(client.peek(flaky.key).data).toEqual(['ok']);
    calls = 0;
    open(client, '/api/v1/missing');
    await new Promise((r) => setTimeout(r, 30));
    expect(calls).toBe(100);
  });

  it('a successful write invalidates only the same resource; others stay fresh', async () => {
    const { fake, api, client } = setup({
      'GET /api/v1/patients': ok(['p']),
      'GET /api/v1/notifications': ok(['n']),
      'PATCH /api/v1/patients/abc': ok({}),
    });
    const patients = open(client, '/api/v1/patients', undefined, { staleTime: 60_000 });
    const notes = open(client, '/api/v1/notifications', undefined, { staleTime: 60_000 });
    await flush();
    await api.patch('/api/v1/patients/abc', { a: 1 });
    expect(client.peek(patients.key).invalid).toBe(true);
    expect(client.peek(notes.key).invalid).toBe(false);
    patients.unsubscribe();
    open(client, '/api/v1/patients', undefined, { staleTime: 60_000 });
    await flush();
    expect(fake.count('GET /api/v1/patients')).toBe(2);
    expect(fake.count('GET /api/v1/notifications')).toBe(1);
  });

  it('writes to admin resources also refresh long-lived reference lookups', async () => {
    const { api, client } = setup({
      'GET /api/v1/schedules/places': ok(['place']),
      'PATCH /api/v1/facilities/abc': ok({}),
    });
    const places = open(client, '/api/v1/schedules/places', undefined, { staleTime: 300_000 });
    await flush();
    await api.patch('/api/v1/facilities/abc', {});
    expect(client.peek(places.key).invalid).toBe(true);
  });

  it('forgets everything when the session ends (no data leaks to the next user)', async () => {
    const { api, client } = setup({ 'GET /api/v1/patients': ok(['PHI']) });
    const a = open(client, '/api/v1/patients');
    await flush();
    api.clearSession();
    expect(client.peek(a.key).data).toBeNull();
    a.unsubscribe();
    expect(client.peek(a.key).hasData).toBe(false);
  });

  it('revalidates only what is on screen and only when old enough (tab focus / back online)', async () => {
    const { fake, client } = setup({
      'GET /api/v1/a': ok(1),
      'GET /api/v1/b': ok(2),
    });
    const a = open(client, '/api/v1/a');
    const b = open(client, '/api/v1/b');
    await flush();
    b.unsubscribe(); // b is no longer on screen
    client.revalidateActive();
    await flush();
    expect(fake.count('GET /api/v1/a')).toBe(1); // too young
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    client.revalidateActive();
    await flush();
    spy.mockRestore();
    expect(fake.count('GET /api/v1/a')).toBe(2);
    expect(fake.count('GET /api/v1/b')).toBe(1);
    a.unsubscribe();
  });

  it('bounds memory: idle entries are evicted once the cap is reached', async () => {
    const handlers = {};
    for (let i = 0; i < 12; i += 1) handlers[`GET /api/v1/r${i}`] = ok(i);
    const { client } = setup(handlers, { maxEntries: 6 });
    for (let i = 0; i < 12; i += 1) {
      const h = open(client, `/api/v1/r${i}`);
      await flush();
      h.unsubscribe();
    }
    expect(client.size()).toBeLessThanOrEqual(7);
  });
});
