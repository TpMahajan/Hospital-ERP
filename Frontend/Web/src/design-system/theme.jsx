import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const ThemeContext = createContext({ theme: 'system', setTheme: () => {} });
const KEY = 'hms.theme';
const VALID = ['system', 'light', 'dark'];

function readStored() {
  try {
    const v = window.localStorage.getItem(KEY);
    return VALID.includes(v) ? v : 'system';
  } catch {
    return 'system'; // storage can be blocked (private mode); the preference is a convenience only
  }
}

/** Theme preference (light | dark | system). Purely cosmetic, so localStorage is acceptable. */
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readStored);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const value = useMemo(
    () => ({
      theme,
      setTheme: (t) => {
        if (!VALID.includes(t)) return;
        setThemeState(t);
        try {
          window.localStorage.setItem(KEY, t);
        } catch {
          /* ignore */
        }
      },
    }),
    [theme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
