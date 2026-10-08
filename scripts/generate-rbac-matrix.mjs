#!/usr/bin/env node
/**
 * Generates docs/RBAC_MATRIX.md from the code that actually seeds roles
 * (packages/shared: permission catalog + role templates). The document can therefore never drift
 * from the implementation:
 *
 *   npm run docs:rbac          rewrite the file
 *   npm run docs:rbac:check    exit 1 if the committed file is stale (used in CI)
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PERMISSIONS,
  ROLE_TEMPLATES,
  expandPermissionPatterns,
} from '../packages/shared/src/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'docs/RBAC_MATRIX.md');

const domains = [...new Set(PERMISSIONS.map((p) => p.domain))];
const totalByDomain = Object.fromEntries(
  domains.map((d) => [d, PERMISSIONS.filter((p) => p.domain === d).length]),
);
const roles = ROLE_TEMPLATES.map((t) => ({
  ...t,
  perms: new Set(expandPermissionPatterns(t.patterns)),
}));

const cell = (role, domain) => {
  const n = [...role.perms].filter((c) => c.startsWith(`${domain}.`)).length;
  if (n === 0) return '·';
  return n === totalByDomain[domain] ? '●' : `${n}/${totalByDomain[domain]}`;
};

const lines = [];
const out = (s = '') => lines.push(s);

out('# RBAC Matrix');
out();
out('> **Generated** by `npm run docs:rbac` from `packages/shared/src/permissions.js` and');
out('> `packages/shared/src/role-templates.js`. Do not edit by hand — CI fails if it is stale.');
out('>');
out(
  '> These are **proposed starting templates** pending product sign-off (see `docs/DECISIONS_PENDING.md`).',
);
out('> Hospitals customise by cloning a template into an organization-owned custom role.');
out();
out('## How to read it');
out();
out('- `●` the role holds **every** permission in that domain · `n/m` holds n of m · `·` none.');
out(
  '- Permissions are granted **per assignment scope** (platform / organization / facility / department),',
);
out(
  '  so the same role can apply to one facility for one user and a whole organization for another.',
);
out(
  '- **Active** permissions are enforced by an endpoint that exists in Phase 0; **reserved** ones are in the',
);
out('  catalog so roles can be composed now and are enforced when the owning module ships.');
out();
out(
  `Catalog: **${PERMISSIONS.length}** permissions in **${domains.length}** domains · **${ROLE_TEMPLATES.length}** system role templates.`,
);
out();
out('## Role × domain');
out();
out(`| Role | Default scope | ${domains.join(' | ')} |`);
out(`|---|---|${domains.map(() => ':-:').join('|')}|`);
for (const r of roles)
  out(
    `| **${r.name}** (\`${r.key}\`) | ${r.defaultScope} | ${domains.map((d) => cell(r, d)).join(' | ')} |`,
  );
out();
out('## Permission catalog');
out();
out('| Permission | Status | Phase | Roles that hold it |');
out('|---|---|:-:|---|');
for (const p of PERMISSIONS) {
  const holders = roles
    .filter((r) => r.perms.has(p.code) && r.key !== 'super_admin')
    .map((r) => `\`${r.key}\``);
  out(
    `| \`${p.code}\` | ${p.status === 'active' ? '**active**' : 'reserved'} | ${p.phase} | ${holders.length ? holders.join(', ') : '_super_admin only_'} |`,
  );
}
out();
out('## Role details');
for (const r of roles) {
  out();
  out(`### ${r.name} (\`${r.key}\`)`);
  out();
  out(`${r.description}`);
  out();
  out(`Default scope: **${r.defaultScope}** · ${r.perms.size} permissions`);
  out();
  const byDomain = new Map();
  for (const code of [...r.perms].sort()) {
    const d = code.split('.')[0];
    byDomain.set(d, [...(byDomain.get(d) ?? []), code]);
  }
  if (r.key === 'super_admin') {
    out('_Holds every permission in the catalog (platform-wide scope only)._');
  } else {
    for (const [d, codes] of byDomain)
      out(`- **${d}**: ${codes.map((c) => `\`${c}\``).join(', ')}`);
  }
}
out();

const content = `${lines.join('\n')}`;
if (process.argv.includes('--check')) {
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (current !== content) {
    console.error('docs/RBAC_MATRIX.md is stale. Run: npm run docs:rbac');
    process.exit(1);
  }
  console.log('docs/RBAC_MATRIX.md is up to date');
} else {
  writeFileSync(target, content);
  console.log(`wrote ${target}`);
}
