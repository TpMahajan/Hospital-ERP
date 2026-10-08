/**
 * Read cache for the web app (server state). One client per API client instance.
 *
 *  - STALE-WHILE-REVALIDATE: a screen that mounts with a cached answer renders it immediately and refreshes quietly;
 *    only the first load of a key shows a skeleton.
 *  - ONE REQUEST PER KEY: widgets asking for the same resource at the same time share one in-flight request.
 *  - LATEST WINS: a newer fetch of a key aborts and supersedes the older one, so a burst of realtime signals costs one
 *    response and an old response can never overwrite a newer one.
 *  - BOUNDED RETRY for transient read failures only (network, timeout, 502/503/504). Writes are never retried here.
 *  - REVALIDATE on tab focus / network recovery, only for entries a mounted screen is using and only when old enough.
 *  - INVALIDATION: a successful write marks the entries of the same resource stale; admin/reference writes also mark
 *    long-lived reference entries stale. Nothing is refetched blindly — screens refetch what they show.
 *  - SECURITY: data lives in memory only and is dropped when the session ends (api `cleared`). Nothing is persisted.
 */

export const queryDefaults = {
  staleTime: 0, // ms a successful result counts as fresh when a screen mounts
  gcTime: 5 * 60_000, // unused entries older than this are dropped
  maxEntries: 300,
  retryDelays: [400, 1200], // bounded: at most two retries
  focusMinAge: 15_000, // don't refetch on focus if the data is younger than this
};

/** How long lookup data (facilities, departments, roles, form options…) counts as fresh. Writes to these invalidate it. */
export const REFERENCE_TTL = 5 * 60_000;

const RETRYABLE_STATUS = new Set([502, 503, 504]);
export const isTransient = (err) =>
  err?.code === 'NETWORK_ERROR' || err?.code === 'TIMEOUT' || RETRYABLE_STATUS.has(err?.status);

const EMPTY = Object.freeze({
  data: null,
  meta: null,
  hasData: false,
  error: null,
  refreshError: null,
  fetching: false,
  updatedAt: 0,
  invalid: false,
});

/** Stable cache key: query params sorted, empty values dropped (mirrors the API client's serialisation). */
export function queryKey(path, query) {
  const pairs = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => [k, String(v)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return pairs.length ? `${path}?${new URLSearchParams(pairs)}` : path;
}

// Writes to these resources can change what reference lookups (places, form options, pickers) return.
const REFERENCE_RESOURCES = new Set([
  'facilities',
  'departments',
  'organizations',
  'settings',
  'users',
  'roles',
  'schedules',
]);
const resourceOf = (path) => path.split('/')[3] ?? '';
const resourcePrefix = (path) => path.split('/').slice(0, 4).join('/');

export function createQueryClient(api, overrides = {}) {
  const opts = { ...queryDefaults, ...overrides };
  const entries = new Map();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function commit(entry) {
    const hasData = entry.status === 'success' || entry.data !== null;
    entry.snapshot = Object.freeze({
      data: entry.data,
      meta: entry.meta,
      hasData,
      // A failed refresh must not replace content the user is looking at: it is reported separately.
      error: hasData ? null : entry.error,
      refreshError: hasData ? entry.error : null,
      fetching: entry.fetching,
      updatedAt: entry.updatedAt,
      invalid: entry.invalid,
    });
    entry.listeners.forEach((fn) => fn());
  }

  function gc() {
    if (entries.size <= opts.maxEntries / 2) return;
    const now = Date.now();
    const idle = [...entries.values()]
      .filter((e) => e.listeners.size === 0 && !e.fetching)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const e of idle) {
      if (entries.size <= opts.maxEntries && now - e.lastUsed < opts.gcTime) break;
      entries.delete(e.key);
    }
  }

  function entryFor(key, path, query) {
    let entry = entries.get(key);
    if (!entry) {
      gc();
      entry = {
        key,
        path,
        query,
        data: null,
        meta: null,
        error: null,
        status: 'idle', // idle | success | error
        fetching: false,
        updatedAt: 0,
        invalid: false,
        staleTime: 0,
        gen: 0,
        controller: null,
        listeners: new Set(),
        lastUsed: Date.now(),
        snapshot: EMPTY,
      };
      entries.set(key, entry);
    }
    entry.lastUsed = Date.now();
    return entry;
  }

  /** Start (or supersede) a fetch for the entry. Always the newest request for a key that is allowed to write. */
  async function run(entry) {
    entry.controller?.abort();
    const controller = new AbortController();
    entry.controller = controller;
    const gen = ++entry.gen;
    entry.fetching = true;
    commit(entry);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const { data, meta } = await api.get(entry.path, {
          query: entry.query,
          signal: controller.signal,
        });
        if (gen !== entry.gen) return;
        Object.assign(entry, {
          data,
          meta: meta ?? null,
          error: null,
          status: 'success',
          fetching: false,
          updatedAt: Date.now(),
          invalid: false,
        });
        commit(entry);
        return;
      } catch (err) {
        if (gen !== entry.gen || err?.name === 'AbortError') return; // superseded or cleared
        const delay = opts.retryDelays[attempt];
        if (delay !== undefined && isTransient(err)) {
          await wait(delay);
          if (gen !== entry.gen) return;
          continue;
        }
        Object.assign(entry, { error: err, status: entry.data === null ? 'error' : 'success' });
        entry.fetching = false;
        commit(entry);
        return;
      }
    }
  }

  const isStale = (entry, staleTime) =>
    entry.invalid ||
    entry.status !== 'success' ||
    Date.now() - entry.updatedAt >= staleTime ||
    entry.error !== null;

  const client = {
    peek: (key) => entries.get(key)?.snapshot ?? EMPTY,

    /** Subscribe a consumer; creates the entry so `ensure` has somewhere to put the result. */
    subscribe(key, path, query, listener) {
      const entry = entryFor(key, path, query);
      entry.listeners.add(listener);
      return () => {
        entry.listeners.delete(listener);
        entry.lastUsed = Date.now();
      };
    },

    /** Fetch unless the data is fresh enough or a request for this key is already running (de-duplication). */
    ensure(key, path, query, { staleTime = opts.staleTime } = {}) {
      const entry = entryFor(key, path, query);
      entry.staleTime = Math.max(entry.staleTime, staleTime);
      if (!entry.fetching && isStale(entry, staleTime)) run(entry);
    },

    /** Force a fresh fetch now (after a write the screen knows about, or a realtime signal). */
    refetch(key, path, query) {
      run(entryFor(key, path, query));
    },

    /** Mark entries stale without fetching: they refetch the next time a screen mounts or regains focus. */
    invalidate(predicate) {
      for (const entry of entries.values()) {
        if (!entry.invalid && predicate(entry)) {
          entry.invalid = true;
          commit(entry);
        }
      }
    },

    /** Session ended: abort everything and forget everything (never leak one user's data to the next). */
    clear() {
      for (const entry of entries.values()) {
        entry.gen += 1;
        entry.controller?.abort();
        if (entry.listeners.size === 0) {
          entries.delete(entry.key);
        } else {
          Object.assign(entry, {
            data: null,
            meta: null,
            error: null,
            status: 'idle',
            fetching: false,
            updatedAt: 0,
            invalid: false,
          });
          commit(entry);
        }
      }
    },

    /** Warm the cache for a screen the user is likely to open next. Safe to call repeatedly. */
    prefetch(path, query, options) {
      const key = queryKey(path, query);
      client.ensure(key, path, query, options);
    },

    /** Revalidate what is on screen — called when the tab regains focus or the network returns. */
    revalidateActive() {
      for (const entry of entries.values()) {
        if (entry.listeners.size > 0 && !entry.fetching && isStale(entry, opts.focusMinAge)) {
          run(entry);
        }
      }
    },

    size: () => entries.size,
  };

  // Tests (and any minimal stand-in API) may not emit events; the cache then simply never auto-invalidates.
  const noop = () => {};
  const offMutated = (api.on ?? (() => noop)).call(api, 'mutated', ({ path }) => {
    const prefix = resourcePrefix(path);
    const reference = REFERENCE_RESOURCES.has(resourceOf(path));
    client.invalidate(
      (e) => resourcePrefix(e.path) === prefix || (reference && e.staleTime > opts.focusMinAge),
    );
  });
  const offCleared = (api.on ?? (() => noop)).call(api, 'cleared', () => client.clear());

  let detach = () => {};
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const onVisible = () => document.visibilityState === 'visible' && client.revalidateActive();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', client.revalidateActive);
    detach = () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', client.revalidateActive);
    };
  }
  client.dispose = () => {
    offMutated();
    offCleared();
    detach();
  };
  return client;
}

const clients = new WeakMap();
/** The query client that belongs to an API client (created on first use). */
export function getQueryClient(api) {
  let client = clients.get(api);
  if (!client) {
    client = createQueryClient(api);
    clients.set(api, client);
  }
  return client;
}
