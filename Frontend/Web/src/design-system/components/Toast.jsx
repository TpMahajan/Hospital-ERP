import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from './Button.jsx';

const ToastContext = createContext(null);
let nextId = 1;

/**
 * Toast system. `show({ title, message, tone, duration })` — tone: success | error | info | warning.
 * Errors persist until dismissed (they carry information the user must read); others auto-dismiss.
 * The region is an aria-live area so screen readers announce new toasts.
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const show = useCallback(
    ({ title, message, tone = 'info', duration }) => {
      const id = nextId++;
      setToasts((t) => [...t.slice(-4), { id, title, message, tone }]);
      const ms = duration ?? (tone === 'error' ? 0 : 5000);
      if (ms > 0)
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), ms),
        );
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const current = timers.current;
    return () => current.forEach(clearTimeout);
  }, []);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.tone}`}>
            <div className="toast__row">
              <span className="toast__title">{t.title}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
              >
                ✕
              </Button>
            </div>
            {t.message && <span className="toast__message">{t.message}</span>}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
