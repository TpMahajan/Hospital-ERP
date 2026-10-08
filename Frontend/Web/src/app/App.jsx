import { RouterProvider } from 'react-router';
import { ThemeProvider } from '../design-system/theme.jsx';
import { ToastProvider, ErrorBoundary } from '../design-system/components/index.js';
import { AuthProvider } from '../features/auth/AuthProvider.jsx';

/** Provider stack. `router` is injected so tests can use a memory router with the same routes. */
export function App({ router, api }) {
  return (
    <ThemeProvider>
      <ErrorBoundary>
        <ToastProvider>
          <AuthProvider api={api}>
            <RouterProvider router={router} />
          </AuthProvider>
        </ToastProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
