import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api as defaultApi } from './apiClient.js';
import { getQueryClient, queryKey } from './queryClient.js';

// A path that addresses ONE record (…/<24-hex id>[/…]) is usually the source for an edit form or a clinical workspace.
const SINGLE_RECORD = /\/[a-f\d]{24}(\/|$)/i;

/**
 * GET through the shared query cache (see queryClient.js).
 *
 *  - `loading`     true only while there is NOTHING to show yet (first load of a key) — render a skeleton.
 *  - `refreshing`  true while content is on screen and a newer copy is being fetched — keep the content, show nothing
 *                  or a subtle hint.
 *  - `placeholder` the content shown belongs to the PREVIOUS query (`keepPrevious` while the next page / filter loads)
 *  - `error`       the request failed and there is nothing to show; `refreshError` — a refresh failed but the previous
 *                  content is still shown (stale rather than blank).
 *  - `reload()`    fetch again now; the current content stays visible meanwhile.
 *
 * Options:
 *  - `staleTime`   ms the cached answer counts as fresh on mount (default 0 = always revalidate; reference data such as
 *                  facilities or form options can pass minutes).
 *  - `swr`         show a cached answer immediately on mount. Default true — except for a single-record path, where the
 *                  answer feeds editors/workspaces: there the cached copy is NOT shown as current; the screen waits for
 *                  a fresh copy (later reloads still keep content visible).
 *  - `keepPrevious` while a NEW key loads (next page, new filter), keep showing the previous result instead of a skeleton.
 *
 * `query` is serialised into the key, so callers can pass a fresh object each render.
 */
export function useApiGet(
  path,
  query,
  { enabled = true, api = defaultApi, staleTime, swr, keepPrevious = false } = {},
) {
  const client = getQueryClient(api);
  const key = queryKey(path, query);
  const showCached = swr ?? !SINGLE_RECORD.test(path);
  // Anything older than this screen is not "current" when `swr` is off.
  const [mountedAt] = useState(() => Date.now());

  const subscribe = useCallback(
    (listener) => client.subscribe(key, path, JSON.parse(JSON.stringify(query ?? {})), listener),
    // `key` is the serialisation of path + query
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key],
  );
  const getSnapshot = useCallback(() => client.peek(key), [client, key]);
  const snap = useSyncExternalStore(
    enabled ? subscribe : noSubscribe,
    enabled ? getSnapshot : idle,
  );

  useEffect(() => {
    if (!enabled) return;
    client.ensure(key, path, query, { staleTime });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, enabled, staleTime]);

  const visible = snap.hasData && (showCached || snap.updatedAt >= mountedAt);
  const [kept, setKept] = useState(null);
  if (keepPrevious && visible && kept?.data !== snap.data)
    setKept({ data: snap.data, meta: snap.meta });
  const usePrevious = keepPrevious && !visible && kept !== null;

  const reload = useCallback(
    () => client.refetch(key, path, JSON.parse(JSON.stringify(query ?? {}))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, key],
  );

  if (!enabled)
    return {
      data: null,
      meta: null,
      error: null,
      loading: false,
      refreshing: false,
      placeholder: false,
      refreshError: null,
      reload,
    };
  const shown = visible ? snap : usePrevious ? kept : null;
  const error = visible ? null : snap.error;
  return {
    data: shown ? shown.data : null,
    meta: shown ? shown.meta : null,
    error,
    refreshError: visible ? snap.refreshError : null,
    loading: !shown && !error,
    refreshing: Boolean(shown) && snap.fetching,
    placeholder: usePrevious,
    reload,
  };
}

const noSubscribe = () => () => {};
const idle = () => IDLE;
const IDLE = Object.freeze({
  data: null,
  meta: null,
  hasData: false,
  error: null,
  refreshError: null,
  fetching: false,
  updatedAt: 0,
  invalid: false,
});

export const toSortParam = (sort) =>
  sort ? `${sort.direction === 'desc' ? '-' : ''}${sort.field}` : undefined;
