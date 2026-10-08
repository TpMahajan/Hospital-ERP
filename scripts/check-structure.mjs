#!/usr/bin/env node
/**
 * Guards the repository structure (ADR-0015). Fails if
 *   1. one of the three application boundaries is missing, or the retired `apps/` directory exists;
 *   2. any ACTIVE file (configuration, scripts, workflows, Dockerfiles, compose, current docs) still
 *      references the retired paths apps/web, apps/api or apps/mobile.
 * Historical records (the append-only DEVELOPMENT_HISTORY.md, the Phase 0 report snapshot, ADR-0001 and the
 * structure-migration notes) may mention the old paths on purpose and are allow-listed.
 *
 *   npm run check:structure
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

for (const required of [
  'Backend/package.json',
  'Frontend/Web/package.json',
  'App/pubspec.yaml',
  'packages/shared/package.json',
]) {
  if (!existsSync(resolve(root, required))) problems.push(`missing ${required}`);
}
if (existsSync(resolve(root, 'apps'))) problems.push('the retired apps/ directory exists');

const HISTORICAL = new Set([
  'DEVELOPMENT_HISTORY.md',
  'docs/PHASE0_REPORT.md',
  'docs/PHASE1_REPORT.md',
  'docs/adr/0001-monorepo-and-layout.md',
  'docs/adr/0015-repository-structure.md',
  'scripts/check-structure.mjs',
]);
const OLD = /\bapps\/(web|api|mobile)\b/;
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)
  .filter(
    (f) =>
      existsSync(resolve(root, f)) &&
      !HISTORICAL.has(f) &&
      !/\.(pdf|png|jpg|ico|lock)$/.test(f) &&
      f !== 'package-lock.json',
  );

for (const f of files) {
  let text;
  try {
    text = readFileSync(resolve(root, f), 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    if (OLD.test(line))
      problems.push(`${f}:${i + 1} references a retired path: ${line.trim().slice(0, 100)}`);
  });
}

if (problems.length) {
  console.error('Repository structure problems:');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Structure OK (${files.length} active files checked; no references to apps/*).`);
