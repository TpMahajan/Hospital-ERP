/**
 * Enumerate every route mounted under /api/v1 (method + OpenAPI-style path). Used by a test that fails when an
 * implemented endpoint is missing from the OpenAPI document — "no undocumented endpoints".
 */
export function listApiRoutes(app) {
  const routes = [];
  for (const { path: prefix, router } of app.locals.apiMounts ?? []) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) {
        routes.push({
          method,
          path: `${prefix}${layer.route.path === '/' ? '' : layer.route.path}`.replace(
            /:([A-Za-z]+)/g,
            '{$1}',
          ),
        });
      }
    }
  }
  return routes;
}
