import { useId, useRef } from 'react';

/**
 * In-page tabs (WAI-ARIA tabs pattern: arrow keys move, Home/End jump, only the selected tab is in the tab order).
 * For route-level tabs the app uses NavLink lists; this is for views that share one URL, like the consultation sections.
 *
 *   <TabList label="Consultation" tabs={[{key,label,badge?}]} value={key} onChange={setKey}>
 *     {(key) => panel}
 *   </TabList>
 */
export function TabList({ label, tabs, value, onChange, children }) {
  const base = useId();
  const refs = useRef({});
  const move = (index) => {
    const t = tabs[(index + tabs.length) % tabs.length];
    onChange(t.key);
    refs.current[t.key]?.focus();
  };
  const onKeyDown = (e, i) => {
    if (e.key === 'ArrowRight') move(i + 1);
    else if (e.key === 'ArrowLeft') move(i - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(tabs.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <div className="tablist">
      <div role="tablist" aria-label={label} className="tablist__bar">
        {tabs.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[t.key] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${t.key}`}
            aria-selected={value === t.key}
            aria-controls={`${base}-panel-${t.key}`}
            tabIndex={value === t.key ? 0 : -1}
            className="tablist__tab"
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.badge !== undefined && t.badge !== null && (
              <span className="tablist__badge" aria-label={`${t.badge} items`}>
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel-${value}`}
        aria-labelledby={`${base}-tab-${value}`}
        tabIndex={0}
        className="tablist__panel"
      >
        {children(value)}
      </div>
    </div>
  );
}
