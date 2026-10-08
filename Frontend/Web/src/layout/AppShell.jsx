import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigation } from 'react-router';
import { ErrorBoundary } from '../design-system/components/index.js';
import { Button } from '../design-system/components/index.js';
import { Icon } from '../design-system/Icon.jsx';
import { RealtimeProvider } from './realtime.jsx';
import { preloadRoute } from '../app/preload.js';
import { NAV_SECTIONS, visibleNav } from '../config/navigation.js';
import { useAuth } from '../features/auth/auth-context.js';
import { Sidebar } from './Sidebar.jsx';
import { NotificationCenter } from './NotificationCenter.jsx';
import { UserMenu } from './UserMenu.jsx';

/** Authenticated application frame: sidebar, top bar, content area with an error boundary. */
export function AppShell() {
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();
  const navigation = useNavigation();
  const { canAny } = useAuth();

  // Once the first screen is up and the browser is idle, fetch the code of the areas this user can open, so clicking a
  // link never waits for a download. Only permitted areas; nothing is fetched for screens the user cannot see.
  useEffect(() => {
    const paths = visibleNav(NAV_SECTIONS, { canAny, showPlanned: false }).flatMap((s) =>
      s.items.map((i) => i.path),
    );
    const run = () => paths.forEach(preloadRoute);
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(run, 2000);
    return () => clearTimeout(id);
  }, [canAny]);

  return (
    <RealtimeProvider>
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      {navigation.state !== 'idle' && (
        <div className="nav-progress" role="progressbar" aria-label="Loading page" />
      )}
      <div className="shell">
        <Sidebar open={navOpen} onNavigate={() => setNavOpen(false)} />
        {navOpen && (
          <div className="shell__scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
        )}
        <div className="shell__main">
          <header className="topbar">
            <Button
              variant="ghost"
              icon
              className="topbar__menu"
              onClick={() => setNavOpen((o) => !o)}
              aria-label="Toggle navigation"
              aria-expanded={navOpen}
            >
              <Icon name="menu" />
            </Button>
            <div className="topbar__spacer" />
            <NotificationCenter />
            <UserMenu />
          </header>
          <main id="main" className="content" tabIndex={-1}>
            <ErrorBoundary resetKey={location.pathname}>
              <Outlet />
            </ErrorBoundary>
          </main>
        </div>
      </div>
    </RealtimeProvider>
  );
}
