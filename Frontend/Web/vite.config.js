import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Dev: the SPA is served by Vite on :5173 and proxies /api and /socket.io to the API on :4000,
// so the browser sees ONE origin — the HttpOnly SameSite=Strict refresh cookie works without
// any cross-origin configuration. Production serves the SPA and proxies /api the same way
// (infrastructure/docker/nginx.conf.template).
const API_TARGET = process.env.VITE_DEV_API_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: false },
      '/socket.io': { target: API_TARGET, ws: true, changeOrigin: false },
    },
  },
  build: { sourcemap: true, target: 'es2022' },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    css: false,
    restoreMocks: true,
    // Node >= 25's experimental global localStorage shadows jsdom's and emits a warning.
    pool: 'forks',
    poolOptions: { forks: { execArgv: ['--no-experimental-webstorage'] } },
  },
});
