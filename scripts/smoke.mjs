#!/usr/bin/env node
/**
 * Post-deploy smoke test. Dependency-free (Node >= 18 fetch). Exit code 0 = healthy.
 *
 *   node scripts/smoke.mjs http://api-host:4000                  # the API itself
 *   node scripts/smoke.mjs https://staging.example.org --edge    # the PUBLIC url (web proxy / ALB)
 *   SMOKE_EMAIL=… SMOKE_PASSWORD=… node scripts/smoke.mjs <url> [--edge] --auth
 *
 * Checks (in order; stops at the first failure):
 *   1. GET /health                 liveness            (skipped with --edge: the web proxy serves the SPA there)
 *   2. GET /ready                  MongoDB reachable   (skipped with --edge; Redis may be "disabled"/"degraded")
 *   2e. (--edge) GET /             the SPA shell is served as HTML
 *   3. GET /api/v1                 API version endpoint responds
 *   4. unauthenticated GET /api/v1/roles → 401   (authorization is actually enforced)
 *   5. (--auth) login → /auth/me → logout using SMOKE_EMAIL / SMOKE_PASSWORD (a dedicated,
 *      least-privilege smoke account — never a real user's credentials)
 *
 * The retry loop gives a freshly started container time to become ready.
 */
const [, , baseArg, ...flags] = process.argv;
const base = (baseArg ?? process.env.SMOKE_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const withAuth = flags.includes('--auth');
const edge = flags.includes('--edge');
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 60_000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const pass = (m) => console.log(`  ok   ${m}`);
const fail = (m) => {
  console.error(`  FAIL ${m}`);
  failed = true;
};

async function get(path, init) {
  const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  return { res, body };
}

async function waitReady() {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const { res, body } = await get('/ready');
      if (res.status === 200) return body;
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err.message;
    }
    await sleep(2000);
  }
  throw new Error(`not ready after ${timeoutMs} ms (${last})`);
}

console.log(`Smoke test → ${base}`);
try {
  if (edge) {
    // Through the public entry point the web proxy answers /health with the SPA; probe the shell and
    // wait for the API behind it via /api/v1 instead.
    const root = await fetch(`${base}/`, { signal: AbortSignal.timeout(10_000) });
    const html = await root.text();
    root.status === 200 && /<div id="root"/.test(html)
      ? pass('/ (SPA shell)')
      : fail(`/ → ${root.status} (no SPA shell)`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        const r = await get('/api/v1');
        if (r.res.status === 200) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline)
        throw new Error(`API behind the proxy not reachable after ${timeoutMs} ms`);
      await sleep(2000);
    }
  } else {
    const health = await get('/health');
    health.res.status === 200 && health.body?.data?.status === 'ok'
      ? pass('/health')
      : fail(`/health → ${health.res.status}`);

    const ready = await waitReady();
    pass(`/ready (${ready.data.status}; ${JSON.stringify(ready.data.checks)})`);
  }

  const info = await get('/api/v1');
  info.res.status === 200 && info.body?.data?.apiVersion === 'v1'
    ? pass(`/api/v1 (version ${info.body.data.version})`)
    : fail(`/api/v1 → ${info.res.status}`);

  const unauth = await get('/api/v1/roles');
  unauth.res.status === 401
    ? pass('unauthenticated /api/v1/roles → 401')
    : fail(`unauthenticated /api/v1/roles → ${unauth.res.status} (expected 401)`);

  if (withAuth) {
    const { SMOKE_EMAIL: email, SMOKE_PASSWORD: password } = process.env;
    if (!email || !password) throw new Error('--auth needs SMOKE_EMAIL and SMOKE_PASSWORD');
    const headers = { 'Content-Type': 'application/json', 'X-Client-Type': 'mobile' };
    const login = await get('/api/v1/auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password }),
    });
    if (login.res.status !== 200)
      throw new Error(`login → ${login.res.status} ${login.body?.error?.code ?? ''}`);
    pass('login');
    const token = login.body.data.accessToken;
    const me = await get('/api/v1/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    me.res.status === 200 ? pass('/auth/me') : fail(`/auth/me → ${me.res.status}`);
    await get('/api/v1/auth/logout', {
      method: 'POST',
      headers,
      body: JSON.stringify({ refreshToken: login.body.data.refreshToken }),
    });
    pass('logout');
  }
} catch (err) {
  fail(err.message);
}

console.log(failed ? 'SMOKE FAILED' : 'SMOKE PASSED');
process.exit(failed ? 1 : 0);
