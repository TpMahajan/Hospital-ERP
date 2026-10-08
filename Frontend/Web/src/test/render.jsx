import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { App } from '../app/App.jsx';
import { routes } from '../app/routes.jsx';
import { api } from '../lib/apiClient.js';

/** Render the whole app on a memory router at `path`. */
export function renderApp({ path = '/', extraRoutes } = {}) {
  const router = createMemoryRouter(extraRoutes ?? routes, { initialEntries: [path] });
  const utils = render(<App router={router} api={api} />);
  return { router, ...utils };
}
