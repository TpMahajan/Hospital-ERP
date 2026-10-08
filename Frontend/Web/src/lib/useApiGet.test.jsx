import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createApiClient } from './apiClient.js';
import { useApiGet } from './useApiGet.js';
import { installFakeApi, ok } from '../test/fakeApi.js';

const make = () => createApiClient({ baseUrl: '' });
const ID = 'a'.repeat(24);

describe('useApiGet', () => {
  it('loading is only the first load; reload keeps the content and flags refreshing', async () => {
    let version = 1;
    installFakeApi({ 'GET /api/v1/list': () => ok({ v: version }) });
    const api = make();
    const { result } = renderHook(() => useApiGet('/api/v1/list', undefined, { api }));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ v: 1 }));
    expect(result.current.loading).toBe(false);

    version = 2;
    act(() => result.current.reload());
    // never blank while the new copy is on its way
    expect(result.current.data).toEqual({ v: 1 });
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ v: 2 }));
    expect(result.current.refreshing).toBe(false);
  });

  it('shows cached data immediately for a later mount of the same list, and refreshes quietly', async () => {
    let version = 1;
    const fake = installFakeApi({ 'GET /api/v1/list': () => ok({ v: version }) });
    const api = make();
    const first = renderHook(() => useApiGet('/api/v1/list', undefined, { api }));
    await waitFor(() => expect(first.result.current.data).toEqual({ v: 1 }));
    first.unmount();

    version = 2;
    const second = renderHook(() => useApiGet('/api/v1/list', undefined, { api }));
    expect(second.result.current.data).toEqual({ v: 1 }); // instant, from the cache
    expect(second.result.current.loading).toBe(false);
    await waitFor(() => expect(second.result.current.data).toEqual({ v: 2 }));
    expect(fake.count('GET /api/v1/list')).toBe(2);
  });

  it('two widgets asking for the same resource at once cause one request', async () => {
    const fake = installFakeApi({ 'GET /api/v1/profile': ok({ name: 'Ana' }) });
    const api = make();
    const both = renderHook(() => ({
      a: useApiGet('/api/v1/profile', undefined, { api }),
      b: useApiGet('/api/v1/profile', undefined, { api }),
    }));
    await waitFor(() => expect(both.result.current.b.data).toEqual({ name: 'Ana' }));
    expect(both.result.current.a.data).toEqual({ name: 'Ana' });
    expect(fake.count('GET /api/v1/profile')).toBe(1);
  });

  it('a single record (feeds an editor) is NOT shown from the cache as current on mount', async () => {
    let version = 1;
    installFakeApi({ [`GET /api/v1/patients/${ID}`]: () => ok({ v: version }) });
    const api = make();
    const first = renderHook(() => useApiGet(`/api/v1/patients/${ID}`, undefined, { api }));
    await waitFor(() => expect(first.result.current.data).toEqual({ v: 1 }));
    first.unmount();

    version = 2;
    const second = renderHook(() => useApiGet(`/api/v1/patients/${ID}`, undefined, { api }));
    expect(second.result.current.data).toBeNull(); // waits for the fresh copy
    expect(second.result.current.loading).toBe(true);
    await waitFor(() => expect(second.result.current.data).toEqual({ v: 2 }));
  });

  it('keepPrevious holds the old page while the next page loads', async () => {
    const gate = { release: null };
    installFakeApi({
      'GET /api/v1/rows': async ({ query }) => {
        if (query.page === '2') await new Promise((r) => (gate.release = r));
        return ok([`page ${query.page}`]);
      },
    });
    const api = make();
    const { result, rerender } = renderHook(
      ({ page }) => useApiGet('/api/v1/rows', { page }, { api, keepPrevious: true }),
      { initialProps: { page: 1 } },
    );
    await waitFor(() => expect(result.current.data).toEqual(['page 1']));
    rerender({ page: 2 });
    expect(result.current.data).toEqual(['page 1']);
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(true);
    expect(result.current.placeholder).toBe(true); // these rows are from page 1
    await waitFor(() => expect(gate.release).not.toBeNull());
    act(() => gate.release());
    await waitFor(() => expect(result.current.data).toEqual(['page 2']));
  });

  it('a disabled query does nothing', () => {
    const fake = installFakeApi({});
    const api = make();
    const { result } = renderHook(() => useApiGet('/api/v1/x', undefined, { api, enabled: false }));
    expect(result.current).toMatchObject({ data: null, loading: false, error: null });
    expect(fake.calls).toHaveLength(0);
  });
});
