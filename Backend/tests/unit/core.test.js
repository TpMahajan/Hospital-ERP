import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { z, ZodError } from 'zod';
import mongoose from 'mongoose';
import { loadConfig, ConfigError } from '../../src/config/index.js';
import { createPasswordHasher } from '../../src/core/crypto/password.js';
import { normalizeError } from '../../src/core/http/error-handler.js';
import { AppError } from '../../src/core/errors/app-error.js';
import { redactSensitive } from '../../src/core/security/redact.js';
import { listQuery, paginationMeta } from '../../src/core/http/validate.js';
import { parseCookies } from '../../src/core/security/http-security.js';
import { checkPasswordPolicy } from '../../src/modules/auth/password-policy.js';
import { createTokenService } from '../../src/modules/auth/token.service.js';
import { createLogger, REDACT_PATHS } from '../../src/core/logging/logger.js';
import { testEnv } from '../helpers/harness.js';

const base = (o = {}) => ({
  MONGODB_URI: 'mongodb://db.internal:27017/x',
  JWT_ACCESS_SECRET: 'q'.repeat(48),
  STORAGE_PROVIDER: 'memory',
  ...o,
});

describe('configuration', () => {
  test('boots with minimal valid env and safe defaults', () => {
    const c = loadConfig(base());
    assert.equal(c.env, 'development');
    assert.equal(c.redis.enabled, false);
    assert.equal(c.cache.enabled, false);
    assert.equal(c.auth.accessTokenTtlSeconds, 900);
    assert.equal(c.auth.password.scrypt.N, 131072);
    assert.equal(c.rateLimit.enabled, true);
    assert.ok(Object.isFrozen(c));
  });

  test('fails fast, listing every problem', () => {
    assert.throws(
      () => loadConfig({ PORT: 'abc' }),
      (e) =>
        e instanceof ConfigError &&
        /MONGODB_URI/.test(e.message) &&
        /JWT_ACCESS_SECRET/.test(e.message) &&
        /PORT/.test(e.message),
    );
  });

  test('rejects short JWT secrets', () => {
    assert.throws(() => loadConfig(base({ JWT_ACCESS_SECRET: 'short' })), ConfigError);
  });

  test('production hardening refuses insecure settings', () => {
    const prod = {
      APP_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://u:p@cluster.example.net/db',
      JWT_ACCESS_SECRET: 'Zk3j9vQp2LmW8xRtYb6NcHdFsAeUgIoP4',
      CORS_ALLOWED_ORIGINS: 'https://erp.example.org',
      S3_BUCKET: 'bucket',
      STORAGE_PROVIDER: 's3',
    };
    assert.doesNotThrow(() => loadConfig(prod));
    const bad = (patch) =>
      assert.throws(() => loadConfig({ ...prod, ...patch }), ConfigError, JSON.stringify(patch));
    bad({ JWT_ACCESS_SECRET: 'change-me-change-me-change-me-change-me' });
    bad({ CORS_ALLOWED_ORIGINS: '' });
    bad({ CORS_ALLOWED_ORIGINS: '*' });
    bad({ CORS_ALLOWED_ORIGINS: 'http://erp.example.org' });
    bad({ COOKIE_SECURE: 'false' });
    bad({ RATE_LIMIT_ENABLED: 'false' });
    bad({ AUDIT_ENABLED: 'false' });
    bad({ MONGODB_TRANSACTIONS_ENABLED: 'false' });
    bad({ STORAGE_PROVIDER: 'memory' });
    bad({ PASSWORD_SCRYPT_N: '16384' });
    bad({ API_DOCS_ENABLED: 'true' });
    bad({ LOG_PRETTY: 'true' });
    bad({ MONGODB_URI: 'mongodb://localhost:27017/db' });
  });

  test('staging gets the same hardening as production', () => {
    assert.throws(() => loadConfig({ APP_ENV: 'staging', ...base() }), ConfigError);
  });

  test('Redis disabled is a first-class mode; cache/queue without Redis only warn', () => {
    const c = loadConfig(
      base({ CACHE_ENABLED: 'true', QUEUE_ENABLED: 'true', REDIS_ENABLED: 'false' }),
    );
    assert.equal(c.cache.enabled, false);
    assert.equal(c.queue.enabled, false);
    assert.equal(c.rateLimit.store, 'memory');
    assert.equal(c.warnings.length, 2);
  });

  test('REDIS_ENABLED=true requires a URL and switches the rate-limit store', () => {
    assert.throws(() => loadConfig(base({ REDIS_ENABLED: 'true' })), ConfigError);
    const c = loadConfig(
      base({ REDIS_ENABLED: 'true', REDIS_URL: 'redis://x:6379', CACHE_ENABLED: 'true' }),
    );
    assert.equal(c.cache.enabled, true);
    assert.equal(c.rateLimit.store, 'redis');
  });

  test('refresh idle TTL cannot exceed the absolute TTL; S3 keys must be paired', () => {
    assert.throws(
      () =>
        loadConfig(
          base({ REFRESH_TOKEN_IDLE_TTL_DAYS: '40', REFRESH_TOKEN_ABSOLUTE_TTL_DAYS: '30' }),
        ),
      ConfigError,
    );
    assert.throws(() => loadConfig(base({ S3_ACCESS_KEY_ID: 'a' })), ConfigError);
  });
});

describe('password hashing', () => {
  const hasher = createPasswordHasher({ N: 1024, r: 8, p: 1 });

  test('hash/verify round trip with per-hash salt', async () => {
    const a = await hasher.hash('correct horse battery');
    const b = await hasher.hash('correct horse battery');
    assert.notEqual(a, b);
    assert.match(a, /^scrypt\$1024\$8\$1\$/);
    assert.equal(await hasher.verify('correct horse battery', a), true);
    assert.equal(await hasher.verify('correct horse batterz', a), false);
    assert.equal(await hasher.verify('', a), false);
  });

  test('malformed stored hashes verify as false and request a rehash', async () => {
    for (const bad of [undefined, '', 'plaintext', 'scrypt$x$y$z$a$b', 'bcrypt$1$2$3$4$5']) {
      assert.equal(await hasher.verify('x', bad), false);
      assert.equal(hasher.needsRehash(bad), true);
    }
  });

  test('cost upgrades: old hashes still verify and are flagged for rehash', async () => {
    const old = createPasswordHasher({ N: 1024, r: 8, p: 1 });
    const stronger = createPasswordHasher({ N: 2048, r: 8, p: 1 });
    const h = await old.hash('pw-pw-pw-pw-pw');
    assert.equal(await stronger.verify('pw-pw-pw-pw-pw', h), true);
    assert.equal(stronger.needsRehash(h), true);
    assert.equal(old.needsRehash(h), false);
  });

  test('unicode normalisation: composed and decomposed forms are the same password', async () => {
    const h = await hasher.hash('café-password');
    assert.equal(await hasher.verify('café-password', h), true);
  });

  test('verifyDummy spends comparable work and returns false', async () => {
    assert.equal(await hasher.verifyDummy('anything'), false);
  });
});

describe('password policy', () => {
  test('length, whitespace, reuse and email-name rules', () => {
    assert.deepEqual(checkPasswordPolicy('a-long-enough-passphrase', { minLength: 12 }), []);
    assert.ok(checkPasswordPolicy('short', { minLength: 12 }).length);
    assert.ok(checkPasswordPolicy(' '.repeat(20), { minLength: 12 }).length);
    assert.ok(checkPasswordPolicy('x'.repeat(129), { minLength: 12 }).length);
    assert.ok(
      checkPasswordPolicy('contains-jane.doe-inside', { email: 'jane.doe@x.org', minLength: 12 })
        .length,
    );
    assert.ok(
      checkPasswordPolicy('same-passphrase-1', {
        currentPassword: 'same-passphrase-1',
        minLength: 12,
      }).length,
    );
  });
});

describe('token service', () => {
  const config = loadConfig(testEnv());
  const t = createTokenService(config);

  test('access token round trip carries only sub and sid', async () => {
    const token = await t.signAccessToken({ userId: 'u1', sessionId: 's1' });
    const claims = await t.verifyAccessToken(token);
    assert.equal(claims.userId, 'u1');
    assert.equal(claims.sessionId, 's1');
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    assert.deepEqual(Object.keys(payload).sort(), ['aud', 'exp', 'iat', 'iss', 'sid', 'sub']);
  });

  test('refresh tokens: only the hash is derivable; parse rejects malformed input', () => {
    const sessionId = 'a'.repeat(24);
    const { token, hash } = t.newRefreshToken(sessionId);
    const parsed = t.parseRefreshToken(token);
    assert.equal(parsed.sessionId, sessionId);
    assert.equal(parsed.hash, hash);
    assert.ok(!hash.includes(token.split('.')[1]));
    for (const bad of [
      null,
      undefined,
      42,
      '',
      'a.b',
      `${sessionId}.`,
      `zz.${'x'.repeat(40)}`,
      `${sessionId}.${'x'.repeat(40)}.extra`,
      'x'.repeat(500),
    ]) {
      assert.equal(t.parseRefreshToken(bad), null, String(bad));
    }
  });

  test('two refresh tokens are never equal', () => {
    const s = 'b'.repeat(24);
    assert.notEqual(t.newRefreshToken(s).token, t.newRefreshToken(s).token);
  });
});

describe('error normalisation', () => {
  test('AppError passes through; zod errors become 422 VALIDATION_ERROR with details', () => {
    const app = new AppError('FORBIDDEN');
    assert.equal(normalizeError(app), app);
    let zerr;
    try {
      z.object({ a: z.string() }).parse({});
    } catch (e) {
      zerr = e;
    }
    assert.ok(zerr instanceof ZodError);
    const n = normalizeError(zerr);
    assert.equal(n.status, 422);
    assert.equal(n.details[0].path, 'a');
  });

  test('body-parser, mongoose and mongo duplicate-key errors map to stable codes', () => {
    assert.equal(normalizeError({ type: 'entity.parse.failed' }).code, 'BAD_REQUEST');
    assert.equal(normalizeError({ type: 'entity.too.large' }).code, 'PAYLOAD_TOO_LARGE');
    assert.equal(normalizeError({ code: 11000 }).code, 'CONFLICT');
    const cast = new mongoose.Error.CastError('ObjectId', 'x', 'id');
    assert.equal(normalizeError(cast).status, 422);
  });

  test('anything else is unknown (→ 500 without leaking its message)', () => {
    assert.equal(normalizeError(new Error('secret detail')), null);
    assert.equal(normalizeError('string'), null);
  });

  test('every AppError code resolves to a status', () => {
    assert.equal(new AppError('RATE_LIMITED').status, 429);
    assert.throws(() => new AppError('NOPE'));
  });
});

describe('redaction', () => {
  test('sensitive keys are replaced at any depth; non-sensitive data is preserved', () => {
    const out = redactSensitive({
      email: 'a@b.co',
      password: 'p',
      nested: {
        refreshToken: 't',
        accessToken: 'x',
        apiKey: 'k',
        Authorization: 'Bearer z',
        ok: 1,
      },
      list: [{ secret: 's', name: 'n' }],
    });
    assert.equal(out.password, '[REDACTED]');
    assert.equal(out.nested.refreshToken, '[REDACTED]');
    assert.equal(out.nested.accessToken, '[REDACTED]');
    assert.equal(out.nested.apiKey, '[REDACTED]');
    assert.equal(out.nested.Authorization, '[REDACTED]');
    assert.equal(out.list[0].secret, '[REDACTED]');
    assert.equal(out.email, 'a@b.co');
    assert.equal(out.nested.ok, 1);
    assert.equal(out.list[0].name, 'n');
  });

  test('bounds string length, depth, array size and key count', () => {
    assert.ok(redactSensitive('x'.repeat(5000)).length < 2100);
    let deep = {};
    let cur = deep;
    for (let i = 0; i < 20; i++) cur = cur.n = {};
    assert.ok(JSON.stringify(redactSensitive(deep)).includes('[max depth]'));
    assert.ok(redactSensitive(new Array(500).fill(1)).length <= 101);
    assert.ok(
      Object.keys(
        redactSensitive(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]))),
      ).length <= 101,
    );
  });

  test('ObjectIds and dates survive; null/undefined are tolerated', () => {
    const id = new mongoose.Types.ObjectId();
    assert.equal(redactSensitive({ id }).id, id.toHexString());
    const d = new Date();
    assert.equal(redactSensitive({ d }).d, d);
    assert.equal(redactSensitive(null), null);
    assert.equal(redactSensitive(undefined), undefined);
  });

  test('the logger redaction list covers credentials and auth headers', () => {
    for (const p of [
      'password',
      'refreshToken',
      'req.headers.authorization',
      'req.headers.cookie',
      '*.passwordHash',
    ]) {
      assert.ok(REDACT_PATHS.includes(p), p);
    }
  });

  test('the logger really censors secrets in emitted lines', () => {
    const lines = [];
    const logger = createLogger(loadConfig(testEnv({ LOG_LEVEL: 'info' })), {
      write: (l) => lines.push(l),
    });
    logger.info(
      {
        password: 'hunter2',
        user: { accessToken: 'abc' },
        req: { headers: { authorization: 'Bearer zzz' } },
      },
      'x',
    );
    const out = lines.join('');
    assert.ok(!/hunter2|abc|zzz/.test(out), out);
    assert.match(out, /\[REDACTED\]/);
  });
});

describe('list query conventions', () => {
  const schema = listQuery({
    sortable: ['name', 'createdAt'],
    defaultSort: '-createdAt',
    filters: { status: z.enum(['a', 'b']).optional() },
  });

  test('defaults', () => {
    const q = schema.parse({});
    assert.equal(q.page, 1);
    assert.equal(q.limit, 25);
    assert.deepEqual(q.sort, [['createdAt', -1]]);
  });

  test('parses multi-field sort with direction', () => {
    assert.deepEqual(schema.parse({ sort: '-createdAt,name' }).sort, [
      ['createdAt', -1],
      ['name', 1],
    ]);
  });

  test('rejects unknown sort fields, bad bounds, bad filter values', () => {
    for (const bad of [
      { sort: 'password' },
      { sort: '-$where' },
      { limit: '101' },
      { limit: '0' },
      { page: '-1' },
      { status: 'z' },
      { q: '' },
    ]) {
      assert.throws(() => schema.parse(bad), ZodError, JSON.stringify(bad));
    }
  });

  test('pagination meta', () => {
    assert.deepEqual(paginationMeta({ page: 2, limit: 10, total: 25 }), {
      pagination: { page: 2, limit: 10, total: 25, totalPages: 3 },
    });
    assert.equal(paginationMeta({ page: 1, limit: 10, total: 0 }).pagination.totalPages, 1);
  });
});

describe('cookie parsing', () => {
  test('parses, decodes and tolerates junk', () => {
    assert.deepEqual(parseCookies('a=1; b=hello%20world; c'), { a: '1', b: 'hello world' });
    assert.deepEqual(parseCookies(undefined), {});
    assert.deepEqual(parseCookies('bad=%E0%A4%A'), { bad: '%E0%A4%A' });
  });
});
