import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, ApiError } from './apiClient.js';
import { installFakeApi, ok, fail, noContent } from '../test/fakeApi.js';

const make = () => createApiClient({ baseUrl: '' });

describe('apiClient requests', () => {
  it('sends X-Client-Type, cookies, JSON bodies and the bearer token', async () => {
    const fake = installFakeApi({ 'POST /api/v1/things': ok({ id: 1 }) });
    const api = make();
    api.setAccessToken('tok-123');
    const { data } = await api.post('/api/v1/things', { a: 1 });
    expect(data).toEqual({ id: 1 });
    const call = fake.last('POST /api/v1/things');
    expect(call.headers['X-Client-Type']).toBe('web');
    expect(call.headers.Authorization).toBe('Bearer tok-123');
    expect(call.headers['Content-Type']).toBe('application/json');
    expect(call.credentials).toBe('include');
    expect(call.body).toEqual({ a: 1 });
  });

  it('omits Authorization when there is no token and for auth:false calls', async () => {
    const fake = installFakeApi({ 'GET /x': ok(1), 'POST /api/v1/auth/login': ok({}) });
    const api = make();
    await api.get('/x');
    expect(fake.last('GET /x').headers.Authorization).toBeUndefined();
    api.setAccessToken('tok');
    await api.post('/api/v1/auth/login', {}, undefined, { auth: false });
    expect(fake.last('POST /api/v1/auth/login').headers.Authorization).toBeUndefined();
  });

  it('builds query strings, skipping empty values', async () => {
    const fake = installFakeApi({ 'GET /list': ok([]) });
    await make().get('/list', { query: { page: 2, q: '', sort: undefined, name: 'a b' } });
    expect(fake.last('GET /list').url).toBe('/list?page=2&name=a+b');
  });

  it('returns data and pagination meta; 204 yields null data', async () => {
    installFakeApi({
      'GET /list': ok([1, 2], { pagination: { page: 1, limit: 2, total: 2, totalPages: 1 } }),
      'DELETE /thing': noContent(),
    });
    const api = make();
    const list = await api.get('/list');
    expect(list.data).toEqual([1, 2]);
    expect(list.meta.pagination.total).toBe(2);
    expect((await api.del('/thing')).data).toBeNull();
  });
});

describe('apiClient errors', () => {
  it('normalises API errors with code, details and requestId', async () => {
    installFakeApi({
      'POST /v': fail(422, 'VALIDATION_ERROR', 'Invalid request', [
        { path: 'email', message: 'bad' },
      ]),
    });
    const err = await make()
      .post('/v', {})
      .catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.details[0].path).toBe('email');
    expect(err.requestId).toBe('req-test-err');
  });

  it('turns a non-JSON gateway error into a generic ApiError instead of crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })),
    );
    const err = await make()
      .get('/x')
      .catch((e) => e);
    expect(err.code).toBe('HTTP_502');
    expect(err.message).not.toContain('<html>');
  });

  it('maps network failures to NETWORK_ERROR with a user-friendly message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const err = await make()
      .get('/x')
      .catch((e) => e);
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/connection/i);
  });

  it('lets AbortError through untouched (cancelled requests are not errors)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('aborted', 'AbortError');
      }),
    );
    await expect(make().get('/x')).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('apiClient token refresh', () => {
  const REFRESH = 'POST /api/v1/auth/refresh';

  it('refreshes once on TOKEN_EXPIRED and retries with the new token', async () => {
    let n = 0;
    const fake = installFakeApi({
      'GET /secret': (call) =>
        call.headers.Authorization === 'Bearer fresh' ? ok('data') : fail(401, 'TOKEN_EXPIRED'),
      [REFRESH]: () => {
        n += 1;
        return ok({ accessToken: 'fresh' });
      },
    });
    const api = make();
    api.setAccessToken('stale');
    const { data } = await api.get('/secret');
    expect(data).toBe('data');
    expect(n).toBe(1);
    expect(fake.count('GET /secret')).toBe(2);
    expect(api.getAccessToken()).toBe('fresh');
  });

  it('is single-flight: concurrent expired requests share ONE refresh call', async () => {
    let refreshes = 0;
    installFakeApi({
      'GET /a': (c) =>
        c.headers.Authorization === 'Bearer fresh' ? ok('a') : fail(401, 'TOKEN_EXPIRED'),
      'GET /b': (c) =>
        c.headers.Authorization === 'Bearer fresh' ? ok('b') : fail(401, 'TOKEN_EXPIRED'),
      'GET /c': (c) =>
        c.headers.Authorization === 'Bearer fresh' ? ok('c') : fail(401, 'UNAUTHENTICATED'),
      [REFRESH]: async () => {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 20));
        return ok({ accessToken: 'fresh' });
      },
    });
    const api = make();
    api.setAccessToken('stale');
    const results = await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(results.map((r) => r.data)).toEqual(['a', 'b', 'c']);
    expect(refreshes).toBe(1);
  });

  it('does not loop: a request that still fails after refresh is surfaced', async () => {
    let refreshes = 0;
    installFakeApi({
      'GET /secret': fail(401, 'UNAUTHENTICATED'),
      [REFRESH]: () => {
        refreshes += 1;
        return ok({ accessToken: 'fresh' });
      },
    });
    const api = make();
    await expect(api.get('/secret')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(refreshes).toBe(1);
  });

  it('signals session expiry (and throws) when refresh fails', async () => {
    installFakeApi({
      'GET /secret': fail(401, 'TOKEN_EXPIRED'),
      [REFRESH]: fail(401, 'INVALID_REFRESH_TOKEN'),
    });
    const api = make();
    const expired = vi.fn();
    api.on('sessionExpired', expired);
    api.setAccessToken('stale');
    await expect(api.get('/secret')).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(api.getAccessToken()).toBeNull();
  });

  it('SESSION_REVOKED / ACCOUNT_INACTIVE end the session immediately without a refresh attempt', async () => {
    const fake = installFakeApi({
      'GET /a': fail(401, 'SESSION_REVOKED'),
      'GET /b': fail(403, 'ACCOUNT_INACTIVE'),
    });
    const api = make();
    const expired = vi.fn();
    api.on('sessionExpired', expired);
    await expect(api.get('/a')).rejects.toBeInstanceOf(ApiError);
    await expect(api.get('/b')).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalledTimes(2);
    expect(fake.count(REFRESH)).toBe(0);
  });

  it('does not try to refresh for auth:false calls (e.g. a wrong password at login)', async () => {
    const fake = installFakeApi({ 'POST /api/v1/auth/login': fail(401, 'INVALID_CREDENTIALS') });
    await expect(
      make().post('/api/v1/auth/login', {}, undefined, { auth: false }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(fake.count(REFRESH)).toBe(0);
  });

  it('announces PASSWORD_CHANGE_REQUIRED so the UI can redirect', async () => {
    installFakeApi({ 'GET /x': fail(403, 'PASSWORD_CHANGE_REQUIRED') });
    const api = make();
    const cb = vi.fn();
    api.on('passwordChangeRequired', cb);
    await expect(api.get('/x')).rejects.toBeInstanceOf(ApiError);
    expect(cb).toHaveBeenCalled();
  });

  it('refreshSession stores the new access token in memory only', async () => {
    installFakeApi({ [REFRESH]: ok({ accessToken: 'abc', user: {} }) });
    const api = make();
    await api.refreshSession();
    expect(api.getAccessToken()).toBe('abc');
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('abc');
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain('abc');
  });
});

describe('apiClient resilience', () => {
  afterEach(() => vi.useRealTimers());

  it('gives up on a request that never answers, with a plain message and TIMEOUT code', async () => {
    vi.useFakeTimers();
    // a fetch that only ends when its signal aborts, like the real thing
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            );
          }),
      ),
    );
    const outcome = make()
      .get('/slow')
      .catch((e) => e);
    await vi.advanceTimersByTimeAsync(20_001);
    const err = await outcome;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('TIMEOUT');
    expect(err.message).toMatch(/took too long/);
  });

  it('lets the caller cancel (AbortError is passed through, not turned into a failure)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            );
          }),
      ),
    );
    const controller = new AbortController();
    const outcome = make()
      .get('/x', { signal: controller.signal })
      .catch((e) => e);
    controller.abort();
    expect((await outcome).name).toBe('AbortError');
  });

  it('collapses a double-click: an identical write already in flight is sent once', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const fake = installFakeApi({
      'POST /api/v1/things': async () => {
        await gate;
        return ok({ id: 1 });
      },
    });
    const api = make();
    const a = api.post('/api/v1/things', { name: 'x' });
    const b = api.post('/api/v1/things', { name: 'x' });
    release();
    expect((await a).data).toEqual({ id: 1 });
    expect((await b).data).toEqual({ id: 1 });
    expect(fake.count('POST /api/v1/things')).toBe(1);
    // once it has finished, the same write is a new, legitimate request
    await api.post('/api/v1/things', { name: 'x' });
    expect(fake.count('POST /api/v1/things')).toBe(2);
  });

  it('does not merge writes that differ, and announces successful writes only', async () => {
    const fake = installFakeApi({
      'POST /api/v1/things': ok({}),
      'POST /api/v1/bad': fail(422, 'VALIDATION_ERROR'),
    });
    const api = make();
    const seen = [];
    api.on('mutated', (m) => seen.push(m));
    await Promise.all([api.post('/api/v1/things', { n: 1 }), api.post('/api/v1/things', { n: 2 })]);
    await api.post('/api/v1/bad', {}).catch(() => {});
    expect(fake.count('POST /api/v1/things')).toBe(2);
    expect(seen.map((m) => m.path)).toEqual(['/api/v1/things', '/api/v1/things']);
  });

  it('announces "cleared" when the session is cleared', () => {
    const api = make();
    const cleared = vi.fn();
    api.on('cleared', cleared);
    api.clearSession();
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});
