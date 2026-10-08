import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { api } from '../lib/apiClient.js';
import { queryDefaults } from '../lib/queryClient.js';
import { socketStub } from './socketStub.js';

// Read retries are covered by their own tests (queryClient.test.js); everywhere else a failing GET fails at once.
queryDefaults.retryDelays = [];

vi.mock('../lib/socket.js', async () => {
  const { socketStub: stub } = await import('./socketStub.js');
  return { createSocketManager: (opts) => stub.create(opts) };
});

// Node >= 25 ships an experimental global `localStorage` that can shadow jsdom's; make sure tests
// always have a working in-memory Storage (the app itself tolerates missing storage).
class MemoryStorage {
  #m = new Map();
  get length() {
    return this.#m.size;
  }
  key = (i) => [...this.#m.keys()][i] ?? null;
  getItem = (k) => (this.#m.has(String(k)) ? this.#m.get(String(k)) : null);
  setItem = (k, v) => void this.#m.set(String(k), String(v));
  removeItem = (k) => void this.#m.delete(String(k));
  clear = () => this.#m.clear();
}
for (const name of ['localStorage', 'sessionStorage']) {
  let ok = false;
  try {
    ok = typeof window[name]?.getItem === 'function';
  } catch {
    ok = false;
  }
  if (!ok) Object.defineProperty(window, name, { value: new MemoryStorage(), configurable: true });
}

// jsdom's AbortSignal is not Node's, and Node's Request (used by React Router's data router for
// every navigation) rejects foreign signals. Drop signals in tests; cancellation is not under test.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input, init) {
    super(input, init && 'signal' in init ? { ...init, signal: undefined } : init);
  }
};

// jsdom does not implement <dialog> modal behaviour.
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.show ??= function show() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

afterEach(() => {
  cleanup();
  api.clearSession();
  socketStub.reset();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
