import { useEffect, useId, useRef, useState } from 'react';
import { useDebounced } from '../../lib/useDebounced.js';

/**
 * Searchable, server-backed single select (WAI-ARIA combobox with a listbox popup). Options are fetched with
 * `loadOptions(query)` — never filtered from a pre-loaded list — so it stays fast on large datasets and respects the
 * server's authorization scope. Keyboard: type to search, ↑/↓ to move, Enter to choose, Esc to close.
 */
export function SearchSelect({
  label,
  hint,
  error,
  placeholder = 'Type to search…',
  loadOptions,
  renderOption,
  onSelect,
  minChars = 2,
  disabled = false,
  emptyText = 'No matches',
  autoFocus = false,
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState('');
  const query = useDebounced(text, 250);
  const [state, setState] = useState({ key: '', options: [], error: null });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const needle = query.trim();
  const searching = needle.length >= minChars;
  const loading = searching && state.key !== needle;

  useEffect(() => {
    if (!searching) return undefined;
    let live = true;
    Promise.resolve(loadOptions(needle))
      .then((options) => live && setState({ key: needle, options: options ?? [], error: null }))
      .catch((err) => live && setState({ key: needle, options: [], error: err }));
    return () => {
      live = false;
    };
  }, [needle, searching, loadOptions]);

  useEffect(() => {
    const onDown = (e) => boxRef.current && !boxRef.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const options = searching && state.key === needle ? state.options : [];
  const choose = (option) => {
    onSelect(option);
    setText('');
    setOpen(false);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      setOpen(true);
      setActive((a) => Math.min(options.length - 1, a + 1));
      e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      setActive((a) => Math.max(0, a - 1));
      e.preventDefault();
    } else if (e.key === 'Enter' && open && options[active]) {
      choose(options[active]);
      e.preventDefault();
    } else if (e.key === 'Escape') setOpen(false);
  };
  const showPanel = open && searching;

  return (
    <div className="field searchselect" ref={boxRef}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        type="search"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showPanel && options[active] ? `${id}-opt-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-hint` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {(hint || error) && (
        <span
          id={`${id}-hint`}
          className={error ? 'field__error' : 'field__hint'}
          role={error ? 'alert' : undefined}
        >
          {error ?? hint}
        </span>
      )}
      {showPanel && (
        <ul id={listId} role="listbox" aria-label={label} className="searchselect__list">
          {loading && (
            <li className="searchselect__note" role="status">
              Searching…
            </li>
          )}
          {!loading && state.error && (
            <li className="searchselect__note searchselect__note--error" role="alert">
              Search failed — {state.error.message ?? 'try again'}
            </li>
          )}
          {!loading && !state.error && options.length === 0 && (
            <li className="searchselect__note">{emptyText}</li>
          )}
          {!loading &&
            options.map((o, i) => (
              <li
                key={o.id ?? i}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={`searchselect__option ${i === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
              >
                {renderOption(o)}
              </li>
            ))}
        </ul>
      )}
      {open && text.trim().length > 0 && text.trim().length < minChars && (
        <span className="field__hint">Type at least {minChars} characters.</span>
      )}
    </div>
  );
}
