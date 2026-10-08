import { useEffect, useRef, useId } from 'react';
import { Button } from './Button.jsx';

/**
 * Accessible modal built on the native <dialog>: focus is trapped, Escape closes, the page
 * behind is inert, and focus returns to the opener — all provided by the platform.
 */
export function Modal({ open, onClose, title, children, footer }) {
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
      className="modal"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself) closes; clicks inside do not.
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <>
          <div className="modal__header">
            <h2 id={titleId} className="modal__title">
              {title}
            </h2>
            <Button variant="ghost" size="sm" icon onClick={onClose} aria-label="Close dialog">
              ✕
            </Button>
          </div>
          <div className="modal__body">{children}</div>
          {footer && <div className="modal__footer">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

/** Confirmation for destructive/sensitive actions (Project Context §18). */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant={tone} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}
