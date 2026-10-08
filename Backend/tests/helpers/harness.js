import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/index.js';
import { start } from '../../src/bootstrap.js';
import { createLogger } from '../../src/core/logging/logger.js';
import { createPasswordHasher } from '../../src/core/crypto/password.js';
import { syncPermissions, syncSystemRoles } from '../../src/modules/seed/seed.service.js';
import { User, Credential } from '../../src/modules/users/user.model.js';
import { Role } from '../../src/modules/rbac/rbac.models.js';
import {
  Organization,
  Facility,
  Department,
} from '../../src/modules/organizations/organization.model.js';

export const WEB_ORIGIN = 'http://localhost:5173';
export const TEST_PASSWORD = 'Correct-Horse-Battery-9';

const MONGO_BASE = process.env.TEST_MONGODB_URL ?? 'mongodb://localhost:27017';

/** Baseline env for tests; every test file gets its own database, dropped on stop(). */
export function testEnv(overrides = {}) {
  const dbName = `hospital_erp_test_${randomBytes(5).toString('hex')}`;
  return {
    APP_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    MONGODB_URI: `${MONGO_BASE}/${dbName}?directConnection=true`,
    MONGODB_AUTO_INDEX: 'true',
    JWT_ACCESS_SECRET: randomBytes(32).toString('base64url'),
    PASSWORD_SCRYPT_N: '1024', // fast hashing in tests only
    COOKIE_SECURE: 'false',
    CORS_ALLOWED_ORIGINS: WEB_ORIGIN,
    STORAGE_PROVIDER: 'memory',
    RATE_LIMIT_MAX: '100000',
    RATE_LIMIT_AUTH_MAX: '100000',
    ...overrides,
  };
}

export const testConfig = (overrides) => loadConfig(testEnv(overrides));

/** Boot the real API on an ephemeral port against an isolated database. */
export async function startTestApp(overrides = {}, { logSink } = {}) {
  const config = testConfig(overrides);
  const app = await start(config, { logger: createLogger(config, logSink) });
  await app.container.db.syncIndexes();
  await syncPermissions();
  await syncSystemRoles();
  const base = `http://127.0.0.1:${app.port}`;
  return {
    ...app,
    config,
    base,
    hasher: app.container.hasher,
    client: (opts) => new TestClient(base, opts),
    stopServer: app.stop, // without dropping the database (shutdown tests)
    async dropDatabase() {
      try {
        await mongoose.connection.dropDatabase();
      } catch {
        /* database may already be gone */
      }
    },
    async stop() {
      try {
        await mongoose.connection.dropDatabase();
      } catch {
        /* database may already be gone */
      }
      await app.stop();
    },
  };
}

/** Minimal fetch wrapper with a cookie jar, bearer token and per-client type header. */
export class TestClient {
  constructor(base, { clientType = 'web', origin = WEB_ORIGIN } = {}) {
    this.base = base;
    this.clientType = clientType;
    this.origin = origin;
    this.cookies = new Map();
    this.token = undefined;
    this.refreshToken = undefined;
  }

  async request(method, path, { body, headers = {}, token = this.token, raw } = {}) {
    const h = { 'X-Client-Type': this.clientType, ...headers };
    if (this.origin && !('Origin' in h)) h.Origin = this.origin;
    if (token) h.Authorization = `Bearer ${token}`;
    if (this.cookies.size) {
      h.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) {
      h['Content-Type'] ??= 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${this.base}${path}`, { method, headers: h, body: payload });
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (/;\s*expires=Thu, 01 Jan 1970/i.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, body: json, text };
  }

  get = (path, opts) => this.request('GET', path, opts);
  post = (path, body, opts) => this.request('POST', path, { body, ...opts });
  patch = (path, body, opts) => this.request('PATCH', path, { body, ...opts });
  put = (path, body, opts) => this.request('PUT', path, { body, ...opts });
  delete = (path, opts) => this.request('DELETE', path, opts);

  async login(email, password = TEST_PASSWORD, extra = {}) {
    const res = await this.post('/api/v1/auth/login', { email, password, ...extra });
    if (res.status === 200) {
      this.token = res.body.data.accessToken;
      this.refreshToken = res.body.data.refreshToken;
    }
    return res;
  }
}

// -------------------------------------------------------------------- fixtures

export async function createOrg(code, name = `Org ${code}`) {
  const org = await Organization.create({ name, code });
  const facility = await Facility.create({
    organizationId: org._id,
    name: `${name} Main`,
    code: 'MAIN',
  });
  const facility2 = await Facility.create({
    organizationId: org._id,
    name: `${name} North`,
    code: 'NORTH',
  });
  const dept = await Department.create({
    organizationId: org._id,
    facilityId: facility._id,
    name: 'General',
    code: 'GEN',
  });
  return { org, facility, facility2, dept };
}

/**
 * Create a user + credential with a system role at the given scope.
 * scope: { organizationId|null, facilityIds?, departmentIds? }
 */
export async function createUser(
  hasher,
  {
    email,
    password = TEST_PASSWORD,
    roleKey,
    scope = { organizationId: null },
    organizationId = scope.organizationId ?? null,
    status = 'active',
    mustChangePassword = false,
    userType = 'staff',
  },
) {
  const assignments = [];
  if (roleKey) {
    const role = await Role.findOne({ organizationId: null, key: roleKey });
    assignments.push({ roleId: role._id, scope });
  }
  const user = await User.create({
    email,
    name: { first: 'Test', last: email.split('@')[0] },
    organizationId,
    status,
    userType,
    roleAssignments: assignments,
  });
  await Credential.create({
    userId: user._id,
    passwordHash: await hasher.hash(password),
    mustChangePassword,
  });
  return user;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export { createPasswordHasher };
