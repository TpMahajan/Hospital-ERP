import { useEffect, useId, useRef } from 'react';
import { Button } from '../components/Button.jsx';

/**
 * Side panel on the native <dialog>: focus trap, Escape, inert background and focus return come from the platform.
 * Used for editing in context (schedules, quick views) where a centred modal would hide the list the user is working from.
 */
export function Drawer({ open, onClose, title, children, footer, width = '34rem' }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="drawer"
      style={{ '--drawer-width': width }}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      {open && (
        <div className="drawer__panel">
          <header className="drawer__header">
            <h2 id={titleId} className="drawer__title">
              {title}
            </h2>
            <Button variant="ghost" size="sm" icon onClick={onClose} aria-label="Close panel">
              ✕
            </Button>
          </header>
          <div className="drawer__body">{children}</div>
          {footer && <footer className="drawer__footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
