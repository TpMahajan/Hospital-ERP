import { useEffect, useRef } from 'react';

/**
 * Run `callback` every `ms` while the tab is visible. A hidden tab does no work (battery, server load); when the tab
 * comes back and the last run is older than `ms`, it runs once straight away so the screen is never stale on return.
 * The latest `callback` is always used (no re-subscribing on every render) and the timer is always cleaned up.
 */
export function usePolling(callback, ms) {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    let timer = null;
    let last = Date.now();
    const tick = () => {
      last = Date.now();
      latest.current();
    };
    const stop = () => {
      clearInterval(timer);
      timer = null;
    };
    const start = () => {
      stop();
      timer = setInterval(tick, ms);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - last >= ms) tick();
        start();
      } else stop();
    };
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ms]);
}
