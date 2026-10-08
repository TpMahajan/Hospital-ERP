import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAccessContext } from '../../src/modules/rbac/access.js';
import { holdsInOrganization } from '../../src/modules/rbac/delegation.js';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
}

/**
 * The app runs Mongoose with sanitizeFilter: a hand-written `{ field: { $in: … } }` is silently turned into
 * `{ $eq: { $in: … } }` and fails with a cast error (found twice during Phase 1). Operators we build ourselves
 * must go through core/db/query.js (which marks them trusted).
 */
test('services never hand-write query operators; they use the trusted helpers in core/db/query.js', () => {
  const offenders = [];
  const OPERATOR = /\{\s*\$(in|nin|ne|gt|gte|lt|lte|exists|elemMatch|regex|not|size|all)\s*:/;
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file);
    if (rel === join('core', 'db', 'query.js')) continue;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//')) return;
        // Index definitions (not queries) legitimately use operators in partialFilterExpression.
        if (line.includes('partialFilterExpression')) return;
        if (OPERATOR.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
  }
  assert.deepEqual(offenders, []);
});

/**
 * `aggregate()` does not cast string ids, so scope filters (which carry string ids) match nothing inside a
 * pipeline. Scoped counts must use countDocuments/find, which cast.
 */
test('no pipeline is built from an authorization scope filter', () => {
  const offenders = [];
  for (const file of walk(SRC)) {
    const text = readFileSync(file, 'utf8');
    if (/\.aggregate\(/.test(text) && /scopeFilter|visibleFilter|visibilityFilter/.test(text)) {
      offenders.push(relative(SRC, file));
    }
  }
  assert.deepEqual(offenders, []);
});

test('holdsInOrganization: any level inside the organization counts, other organizations and nothing do not', () => {
  const role = (permissions) =>
    new Map([['r1', { _id: 'r1', key: 'k', status: 'active', permissions }]]);
  const facilityOnly = buildAccessContext(
    'u1',
    [{ roleId: 'r1', scope: { organizationId: 'orgA', facilityIds: ['f1'] } }],
    role(['user.create']),
  );
  assert.equal(holdsInOrganization(facilityOnly, 'user.create', 'orgA'), true);
  assert.equal(holdsInOrganization(facilityOnly, 'user.create', 'orgB'), false);
  assert.equal(holdsInOrganization(facilityOnly, 'user.update', 'orgA'), false);
  // …yet the record-level check is still strict: the organization as a whole is NOT covered.
  assert.equal(facilityOnly.can('user.create', { organizationId: 'orgA' }), false);
  const platform = buildAccessContext(
    'u2',
    [{ roleId: 'r1', scope: { organizationId: null } }],
    role(['user.create']),
  );
  assert.equal(holdsInOrganization(platform, 'user.create', 'anything'), true);
});
