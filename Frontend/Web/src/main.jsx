import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { PageLoader } from './design-system/components/index.js';
import './design-system/tokens.css';
import './design-system/base.css';
import './design-system/components.css';
import './design-system/clinical.css';
import './layout/layout.css';
import { App } from './app/App.jsx';
import { routes } from './app/routes.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App
      router={createBrowserRouter(routes, {
        hydrateFallbackElement: <PageLoader label="Loading…" />,
      })}
    />
  </StrictMode>,
);
