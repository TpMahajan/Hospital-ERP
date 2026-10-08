import { useId, useState } from 'react';
import { Button } from './Button.jsx';

/**
 * FormField wires label ↔ control ↔ hint ↔ error with ids so screen readers announce them.
 * `children` is a render function receiving the aria props to spread onto the control.
 */
export function FormField({ label, hint, error, required, children }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {required && (
          <span className="field__required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && !error && (
        <span id={hintId} className="field__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="field__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, required, className = '', ...input }) {
  return (
    <FormField label={label} hint={hint} error={error} required={required}>
      {(aria) => (
        <input className={`input ${className}`} required={required} {...aria} {...input} />
      )}
    </FormField>
  );
}

export function TextAreaField({ label, hint, error, required, rows = 3, ...input }) {
  return (
    <FormField label={label} hint={hint} error={error} required={required}>
      {(aria) => (
        <textarea
          className="input input--multiline"
          rows={rows}
          required={required}
          {...aria}
          {...input}
        />
      )}
    </FormField>
  );
}

/** A single checkbox with its label. `value` is a boolean (use `checked` from useFormState.field). */
export function CheckboxField({ label, hint, checked, ...input }) {
  const id = useId();
  return (
    <div className="field field--check">
      <input id={id} type="checkbox" checked={Boolean(checked)} {...input} />
      <label htmlFor={id}>
        {label}
        {hint && <span className="field__hint"> — {hint}</span>}
      </label>
    </div>
  );
}

export function PasswordField({ label, hint, error, required, ...input }) {
  const [visible, setVisible] = useState(false);
  return (
    <FormField label={label} hint={hint} error={error} required={required}>
      {(aria) => (
        <div className="input-group">
          <input
            className="input"
            type={visible ? 'text' : 'password'}
            required={required}
            {...aria}
            {...input}
          />
          <Button
            variant="ghost"
            size="sm"
            className="input-group__action"
            onClick={() => setVisible((v) => !v)}
            aria-pressed={visible}
          >
            {visible ? 'Hide' : 'Show'}
          </Button>
        </div>
      )}
    </FormField>
  );
}

export function SelectField({ label, hint, error, required, options, placeholder, ...select }) {
  return (
    <FormField label={label} hint={hint} error={error} required={required}>
      {(aria) => (
        <select className="input" required={required} {...aria} {...select}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
}

/**
 * Minimal form state: values, field errors, submit handling, and mapping of API
 * VALIDATION_ERROR details (`path`) back onto fields.
 *
 *   const form = useFormState({ email: '' });
 *   <TextField {...form.field('email')} />
 */
export function useFormState(initial, { mapPath } = {}) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const field = (name) => ({
    name,
    value: values[name] ?? '',
    error: errors[name],
    onChange: (e) => {
      const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      setValues((v) => ({ ...v, [name]: value }));
      if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
    },
  });

  /** Returns a submit handler. `validate(values)` → { field: message }; `run(values)` may throw ApiError. */
  const handleSubmit = (validate, run) => async (event) => {
    event?.preventDefault();
    setFormError(null);
    const local = validate ? validate(values) : {};
    const hasLocal = Object.values(local).some(Boolean);
    setErrors(local);
    if (hasLocal) return;
    setSubmitting(true);
    try {
      await run(values);
    } catch (err) {
      applyApiError(err);
    } finally {
      setSubmitting(false);
    }
  };

  function applyApiError(err) {
    if (
      (err?.code === 'VALIDATION_ERROR' || err?.code === 'CONFLICT') &&
      Array.isArray(err.details) &&
      err.details.length
    ) {
      const next = {};
      let unmapped = null;
      for (const d of err.details) {
        const key = mapPath ? mapPath(d.path) : d.path;
        if (key && key in values) next[key] = d.message;
        else unmapped = d.message;
      }
      setErrors(next);
      if (Object.keys(next).length === 0) setFormError(unmapped ?? err.message);
      return;
    }
    setFormError(err?.message ?? 'Something went wrong. Please try again.');
  }

  return {
    values,
    errors,
    formError,
    submitting,
    field,
    handleSubmit,
    setFormError,
    setValues,
    setFieldError: (name, message) => setErrors((er) => ({ ...er, [name]: message })),
  };
}

export function FormError({ children }) {
  if (!children) return null;
  return (
    <div className="form-error" role="alert">
      {children}
    </div>
  );
}
