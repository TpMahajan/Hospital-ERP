/**
 * Build-time configuration (Vite `VITE_*`). Only NON-secret values belong here: everything in a
 * browser bundle is public. See docs/ENVIRONMENT.md.
 *
 *   VITE_API_BASE_URL       '' (default) → same-origin /api via the dev proxy / nginx. Set an absolute
 *                           URL only when the API lives on another origin (then CORS + cookies need
 *                           deliberate configuration).
 *   VITE_SHOW_PLANNED_NAV   'true' shows navigation entries for modules that are not built yet
 *                           (default: only in `vite dev`).
 */
const env = import.meta.env ?? {};

export const config = Object.freeze({
  apiBaseUrl: (env.VITE_API_BASE_URL ?? '').replace(/\/$/, ''),
  showPlannedNav: env.VITE_SHOW_PLANNED_NAV === 'true' || (env.DEV === true && env.MODE !== 'test'),
  appName: 'Hospital ERP',
});
