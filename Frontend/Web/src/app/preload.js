/**
 * Route chunks, by area. Screens are code-split (one chunk per area, loaded on first visit); to keep navigation
 * immediate the chunk is fetched BEFORE the click — on hover / focus / touch of a navigation link, and when the browser
 * is idle for the areas the signed-in user can actually open. `import()` is cached, so repeated calls are free.
 */
export const chunks = {
  admin: () => import('../features/admin/pages.js'),
  patients: () => import('../features/patients/pages.js'),
  appointments: () => import('../features/appointments/pages.js'),
  scheduling: () => import('../features/scheduling/pages.js'),
  opd: () => import('../features/opd/pages.js'),
  encounters: () => import('../features/encounters/pages.js'),
};

const AREAS = [
  ['/admin', 'admin'],
  ['/patients', 'patients'],
  ['/appointments', 'appointments'],
  ['/schedules', 'scheduling'],
  ['/opd', 'opd'],
  ['/workspace', 'encounters'],
  ['/encounters', 'encounters'],
  ['/clinical', 'encounters'],
  ['/prescriptions', 'encounters'],
];

/** Start loading the chunk behind `path` (no-op for eagerly bundled screens). Failures are ignored: navigation retries. */
export function preloadRoute(path) {
  const area = AREAS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  if (area) chunks[area[1]]().catch(() => {});
}
