/** Ordered progress indicator for multi-step flows. The current step is exposed with aria-current. */
export function Stepper({ steps, current, onStepClick }) {
  return (
    <ol className="stepper" aria-label="Progress">
      {steps.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        const clickable = onStepClick && i < current;
        return (
          <li
            key={s.key ?? s.label}
            className={`stepper__step stepper__step--${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {clickable ? (
              <button type="button" className="stepper__btn" onClick={() => onStepClick(i)}>
                <span className="stepper__dot">{i + 1}</span>
                <span className="stepper__label">{s.label}</span>
              </button>
            ) : (
              <span className="stepper__btn">
                <span className="stepper__dot">{state === 'done' ? '✓' : i + 1}</span>
                <span className="stepper__label">{s.label}</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
