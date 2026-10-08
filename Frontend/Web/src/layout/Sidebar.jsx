import { NavLink } from 'react-router';
import { NAV_SECTIONS, visibleNav } from '../config/navigation.js';
import { config } from '../config/env.js';
import { useAuth } from '../features/auth/auth-context.js';
import { Icon } from '../design-system/Icon.jsx';
import { preloadRoute } from '../app/preload.js';

/** Role-aware navigation: built from the user's permissions, never from a static menu. */
export function Sidebar({ open, onNavigate }) {
  const { canAny } = useAuth();
  const sections = visibleNav(NAV_SECTIONS, { canAny, showPlanned: config.showPlannedNav });

  return (
    <aside className={`sidebar${open ? ' sidebar--open' : ''}`}>
      <div className="sidebar__brand">{config.appName}</div>
      <nav aria-label="Main">
        {sections.map((section) => (
          <div key={section.key} className="sidebar__section">
            <p className="sidebar__heading">{section.label}</p>
            <ul>
              {section.items.map((item) => (
                <li key={item.key}>
                  <NavLink
                    to={item.path}
                    end={item.end}
                    className={({ isActive }) =>
                      `sidebar__link${isActive ? ' sidebar__link--active' : ''}`
                    }
                    onClick={onNavigate}
                    onMouseEnter={() => preloadRoute(item.path)}
                    onFocus={() => preloadRoute(item.path)}
                    onTouchStart={() => preloadRoute(item.path)}
                  >
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                    {item.planned && (
                      <span className="sidebar__soon">Phase {item.planned.phase}</span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
