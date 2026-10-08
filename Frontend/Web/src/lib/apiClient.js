import { config } from '../config/env.js';

/**
 * API client. Responsibilities:
 *  - attach the in-memory access token and `X-Client-Type: web`;
 *  - send the HttpOnly refresh cookie (credentials: 'include') to /auth/* only where needed;
 *  - on 401 TOKEN_EXPIRED / UNAUTHENTICATED: refresh ONCE (single-flight — N concurrent
 *    requests share one refresh) and retry; if refresh fails, signal session expiry;
 *  - normalise every failure into ApiError { status, code, message, details, requestId };
 *  - bound every request with a timeout (a spinner must never spin forever);
 *  - collapse an identical mutation that is already in flight (double-click / double-tap) into ONE request;
 *  - emit `mutated` (after a successful write) and `cleared` (session ended) so the query cache can invalidate / drop data.
 *
 * The access token lives only in this module's memory (never localStorage/sessionStorage):
 * XSS cannot read a persisted token, and a page reload recovers the session via the cookie.
 */
export class ApiError extends Error {
  constructor({ status, code, message, details = [], requestId }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

// Reads give up after 20 s, writes after 30 s, raw file uploads after 2 min. Callers can override with `timeoutMs`.
const TIMEOUT_MS = { read: 20_000, write: 30_000, upload: 120_000 };

const RECOVERABLE = new Set(['TOKEN_EXPIRED', 'UNAUTHENTICATED']);
const TERMINAL = new Set(['SESSION_REVOKED', 'ACCOUNT_INACTIVE']);

const timeoutError = () =>
  new ApiError({
    status: 0,
    code: 'TIMEOUT',
    message: 'The server took too long to respond. Please try again.',
  });

function buildQuery(query) {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function createApiClient({
  baseUrl = config.apiBaseUrl,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  let accessToken = null;
  let refreshPromise = null;
  const listeners = {
    sessionExpired: new Set(),
    passwordChangeRequired: new Set(),
    mutated: new Set(),
    cleared: new Set(),
  };
  const inFlightWrites = new Map(); // "METHOD path body" → Promise (see request())

  const emit = (name, ...args) => listeners[name].forEach((fn) => fn(...args));

  async function send(
    path,
    { method = 'GET', body, rawBody, query, headers = {}, signal, timeoutMs } = {},
    withAuth = true,
  ) {
    const h = { Accept: 'application/json', 'X-Client-Type': 'web', ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    // A file/blob is sent as the request body itself, with the file's own Content-Type (the server re-verifies it).
    if (rawBody !== undefined) h['Content-Type'] = rawBody.type || 'application/octet-stream';
    if (withAuth && accessToken) h.Authorization = `Bearer ${accessToken}`;
    // One controller carries both the caller's cancellation and our own deadline.
    const controller = new AbortController();
    let timedOut = false;
    const limit =
      timeoutMs ??
      (rawBody !== undefined
        ? TIMEOUT_MS.upload
        : method === 'GET'
          ? TIMEOUT_MS.read
          : TIMEOUT_MS.write);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, limit);
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', () => controller.abort(), { once: true });
    try {
      let res;
      try {
        res = await fetchImpl(`${baseUrl}${path}${buildQuery(query)}`, {
          method,
          headers: h,
          body:
            rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
          credentials: 'include',
          signal: controller.signal,
        });
      } catch (err) {
        if (timedOut) throw timeoutError();
        if (err?.name === 'AbortError') throw err;
        throw new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Cannot reach the server. Check your connection and try again.',
        });
      }
      if (res.status === 204) return { data: null, meta: undefined };
      let json = null;
      try {
        json = await res.json();
      } catch {
        if (timedOut) throw timeoutError();
        /* non-JSON body (proxy error page, etc.) */
      }
      if (res.ok && json?.success !== false)
        return { data: json?.data ?? null, meta: json?.meta, requestId: json?.requestId };
      throw new ApiError({
        status: res.status,
        code: json?.error?.code ?? `HTTP_${res.status}`,
        message: json?.error?.message ?? 'The server returned an unexpected response.',
        details: json?.error?.details ?? [],
        requestId: json?.requestId ?? res.headers?.get?.('x-request-id') ?? undefined,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Single-flight refresh. Resolves with the new session payload or throws ApiError. */
  function refreshSession() {
    refreshPromise ??= send('/api/v1/auth/refresh', { method: 'POST' }, false)
      .then(({ data }) => {
        accessToken = data.accessToken;
        return data;
      })
      .catch((err) => {
        accessToken = null;
        throw err;
      })
      .finally(() => {
        refreshPromise = null;
      });
    return refreshPromise;
  }

  async function perform(path, options = {}, { auth = true, retried = false } = {}) {
    try {
      return await send(path, options, auth);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (auth && TERMINAL.has(err.code)) {
        accessToken = null;
        emit('cleared');
        emit('sessionExpired', err);
        throw err;
      }
      if (err.code === 'PASSWORD_CHANGE_REQUIRED') emit('passwordChangeRequired');
      if (auth && !retried && err.status === 401 && RECOVERABLE.has(err.code)) {
        try {
          await refreshSession();
        } catch (refreshErr) {
          emit('cleared');
          emit('sessionExpired', refreshErr);
          throw err;
        }
        return perform(path, options, { auth, retried: true });
      }
      throw err;
    }
  }

  /**
   * Every request goes through here. A write identical to one already in flight (same method, path and body — i.e. a
   * double-click) shares that request's promise instead of creating a second record. Reads are never merged here (the
   * query cache owns read de-duplication); uploads are never merged.
   */
  function request(path, options = {}, flags = {}) {
    const method = options.method ?? 'GET';
    if (method === 'GET' || options.rawBody !== undefined) return perform(path, options, flags);
    const key = `${method} ${path} ${options.body === undefined ? '' : JSON.stringify(options.body)}`;
    const shared = inFlightWrites.get(key);
    if (shared) return shared;
    const promise = perform(path, options, flags)
      .then((result) => {
        emit('mutated', { method, path });
        return result;
      })
      .finally(() => inFlightWrites.delete(key));
    inFlightWrites.set(key, promise);
    return promise;
  }

  return {
    request,
    get: (path, options) => request(path, { ...options, method: 'GET' }),
    post: (path, body, options, flags) =>
      request(path, { ...options, method: 'POST', body }, flags),
    patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
    put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
    del: (path, options) => request(path, { ...options, method: 'DELETE' }),
    /** Upload a File/Blob as the raw request body (e.g. patient documents). */
    upload: (path, file, options) =>
      perform(path, { ...options, method: 'POST', rawBody: file }).then((result) => {
        emit('mutated', { method: 'POST', path });
        return result;
      }),
    refreshSession,
    setAccessToken: (token) => {
      accessToken = token;
    },
    getAccessToken: () => accessToken,
    clearSession: () => {
      accessToken = null;
      emit('cleared');
    },
    on(name, fn) {
      listeners[name].add(fn);
      return () => listeners[name].delete(fn);
    },
  };
}

/** App-wide singleton. Tests build their own with createApiClient({ fetchImpl }). */
export const api = createApiClient();
