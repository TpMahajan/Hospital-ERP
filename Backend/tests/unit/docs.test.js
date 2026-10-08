import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENV_VARIABLES } from '../../src/config/index.js';
import { PERMISSION_CODES, AUDIT_EVENT_NAMES, ERROR_CODES } from '@hospital-erp/shared';

// Documentation must not silently drift from the implementation. These tests make the docs that
// enumerate code-level facts fail CI when the code changes and the docs do not.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

test('docs/ENVIRONMENT.md documents every environment variable the API reads', () => {
  const doc = read('docs/ENVIRONMENT.md');
  const missing = ENV_VARIABLES.filter((name) => !doc.includes(`\`${name}\``));
  assert.deepEqual(missing, [], `undocumented variables: ${missing.join(', ')}`);
});

test('.env.example lists every variable that has no safe default (the required ones)', () => {
  const example = read('.env.example');
  for (const name of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'CORS_ALLOWED_ORIGINS']) {
    assert.match(example, new RegExp(`^${name}=`, 'm'), name);
  }
  assert.doesNotMatch(
    example,
    /JWT_ACCESS_SECRET=\S+/,
    '.env.example must not contain a secret value',
  );
});

test('docs/API_CONVENTIONS.md lists every error code', () => {
  const doc = read('docs/API_CONVENTIONS.md');
  const missing = Object.keys(ERROR_CODES).filter((c) => !doc.includes(`\`${c}\``));
  assert.deepEqual(missing, [], `undocumented error codes: ${missing.join(', ')}`);
});

test('docs/SECURITY.md lists every audit event', () => {
  const doc = read('docs/SECURITY.md');
  const missing = AUDIT_EVENT_NAMES.filter((e) => !doc.includes(`\`${e}\``));
  assert.deepEqual(missing, [], `audit events missing from SECURITY.md: ${missing.join(', ')}`);
});

test('docs/RBAC_MATRIX.md mentions every permission (regenerate with npm run docs:rbac)', () => {
  const doc = read('docs/RBAC_MATRIX.md');
  const missing = PERMISSION_CODES.filter((c) => !doc.includes(`\`${c}\``));
  assert.deepEqual(missing, []);
});

test('every ADR has a status and a decision', () => {
  const dir = resolve(root, 'docs/adr');
  const adrs = readdirSync(dir).filter((f) => /^\d{4}-.+\.md$/.test(f));
  assert.ok(adrs.length >= 10, 'expected the Phase 0 ADRs');
  for (const f of adrs) {
    const text = readFileSync(resolve(dir, f), 'utf8');
    assert.match(text, /\*\*Status:\*\* (Accepted|Proposed|Superseded)/, `${f} needs a Status`);
    assert.match(text, /## Decision/, `${f} needs a Decision section`);
  }
});

test('PRODUCT_BACKLOG.md items have the required fields', () => {
  const backlog = read('PRODUCT_BACKLOG.md');
  const items = backlog
    .split(/^### /m)
    .slice(1)
    .filter((b) => /^BL-/.test(b));
  assert.ok(items.length > 20, 'backlog should be populated');
  for (const item of items) {
    const id = item.split('\n')[0];
    for (const field of [
      'Domain',
      'Priority',
      'Status',
      'Discovered',
      'Depends on',
      'Acceptance criteria',
    ]) {
      assert.ok(item.includes(`**${field}:**`), `${id} is missing "${field}"`);
    }
  }
});
