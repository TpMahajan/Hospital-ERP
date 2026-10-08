import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../lib/apiClient.js';
import { createSocketManager } from '../lib/socket.js';
import { useAuth } from '../features/auth/auth-context.js';

const RealtimeContext = createContext({
  status: 'idle',
  notifications: [],
  unread: 0,
  markAllRead() {},
  clear() {},
  subscribe: () => () => {},
});

/**
 * Connects the socket while a user is signed in, keeps the in-memory notification list and lets screens subscribe to
 * the OPD signals (`queue.entry.changed`, `appointment.status.changed`, `encounter.status.changed`) with
 * `useRealtimeEvent`. Signals carry ids and statuses only — a subscriber refetches through the REST API, so a socket can
 * never reveal anything the user could not already read.
 */
export function RealtimeProvider({ children, managerFactory = createSocketManager }) {
  const { status: authStatus, mustChangePassword } = useAuth();
  const [status, setStatus] = useState('idle');
  const [notifications, setNotifications] = useState([]);
  const managerRef = useRef(null);
  const subscribers = useRef(new Map()); // event name → Set<handler>

  const onEvent = useCallback((name, payload) => {
    subscribers.current.get(name)?.forEach((fn) => {
      try {
        fn(payload);
      } catch {
        /* a failing subscriber must not break the others */
      }
    });
    if (name === 'notification.created') {
      setNotifications((n) =>
        [
          {
            id: payload?.id ?? crypto.randomUUID(),
            read: false,
            receivedAt: new Date().toISOString(),
            ...payload,
          },
          ...n,
        ].slice(0, 50),
      );
    }
  }, []);

  const subscribe = useCallback((name, handler) => {
    const set = subscribers.current.get(name) ?? new Set();
    set.add(handler);
    subscribers.current.set(name, set);
    return () => set.delete(handler);
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated' || mustChangePassword) return undefined;
    const manager = managerFactory({ api, onStatus: setStatus, onEvent });
    managerRef.current = manager;
    manager.start();
    return () => {
      manager.stop();
      managerRef.current = null;
    };
  }, [authStatus, mustChangePassword, managerFactory, onEvent]);

  const value = useMemo(
    () => ({
      status,
      notifications,
      unread: notifications.filter((n) => !n.read).length,
      markAllRead: () => setNotifications((n) => n.map((x) => ({ ...x, read: true }))),
      clear: () => setNotifications([]),
      subscribe,
    }),
    [status, notifications, subscribe],
  );
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);

/**
 * Run `handler(payload)` whenever the server signals `eventName`. The latest handler is always used (no resubscribing on
 * every render). Returns the connection status so a screen can show whether it is live.
 */
export function useRealtimeEvent(eventName, handler) {
  const { subscribe, status } = useRealtime();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => subscribe(eventName, (p) => latest.current?.(p)), [subscribe, eventName]);
  return status;
}
