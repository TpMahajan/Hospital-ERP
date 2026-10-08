import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePolling } from './usePolling.js';

const setVisibility = (state) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('usePolling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('runs on the interval while the tab is visible and stops on unmount', () => {
    const cb = vi.fn();
    const { unmount } = renderHook(() => usePolling(cb, 1000));
    act(() => vi.advanceTimersByTime(3500));
    expect(cb).toHaveBeenCalledTimes(3);
    unmount();
    act(() => vi.advanceTimersByTime(5000));
    expect(cb).toHaveBeenCalledTimes(3); // no orphan interval
  });

  it('does no work while the tab is hidden, and catches up once when it returns', () => {
    const cb = vi.fn();
    renderHook(() => usePolling(cb, 1000));
    act(() => setVisibility('hidden'));
    act(() => vi.advanceTimersByTime(10_000));
    expect(cb).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));
    expect(cb).toHaveBeenCalledTimes(1); // stale on return → one immediate refresh
    act(() => vi.advanceTimersByTime(1000));
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('does not refresh on return when the last run was recent', () => {
    const cb = vi.fn();
    renderHook(() => usePolling(cb, 1000));
    act(() => vi.advanceTimersByTime(1000));
    expect(cb).toHaveBeenCalledTimes(1);
    act(() => setVisibility('hidden'));
    act(() => vi.advanceTimersByTime(200));
    act(() => setVisibility('visible'));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('always calls the latest callback without restarting the timer', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ cb }) => usePolling(cb, 1000), {
      initialProps: { cb: first },
    });
    rerender({ cb: second });
    act(() => vi.advanceTimersByTime(1000));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
