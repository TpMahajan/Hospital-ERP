import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Filters that live in the URL: a refresh, a shared link or the back button restores exactly what the user was looking at,
 * and "clear filters" is one call. Only keys declared in `defaults` are read; empty values are removed from the address.
 */
export function useUrlFilters(defaults) {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => {
    const out = {};
    for (const key of Object.keys(defaults)) out[key] = params.get(key) ?? defaults[key];
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const set = useCallback(
    (patch) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === '' || v === undefined || v === null || v === defaults[k]) next.delete(k);
            else next.set(k, v);
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );
  const clear = useCallback(() => setParams({}, { replace: true }), [setParams]);
  const active = Object.keys(defaults).filter((k) => k !== 'page' && values[k] !== defaults[k]);
  return { values, set, clear, activeCount: active.length };
}
