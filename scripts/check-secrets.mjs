#!/usr/bin/env node
/**
 * Lightweight secret scan for files that are (or would be) committed. Complements — does not
 * replace — a dedicated scanner (gitleaks runs in CI too). Exit 1 on any finding.
 *
 *   npm run check:secrets
 *
 * Suppress a reviewed false positive on a line with:   // secret-scan:allow
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)
  .filter((f) => existsSync(resolve(root, f)));

const BINARY = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.pdf',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.jks',
  '.keystore',
  '.lock',
  '.apk',
]);
const RULES = [
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['Private key block', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  [
    'Database URI with embedded password',
    /\bmongodb(?:\+srv)?:\/\/[^\s:/@'"]+:(?!<|\$|\{|%7B|password|\*+)[^\s@'"]{4,}@/i,
  ],
  [
    'Hard-coded credential assignment',
    /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\b\s*[:=]\s*['"][A-Za-z0-9+/=_\-.]{24,}['"]/i,
  ],
];

const findings = [];

// A tracked/untracked-not-ignored env file is always a finding (templates *.example are fine).
for (const f of files) {
  const base = f.split('/').pop();
  if (/^\.env(\..+)?$/.test(base) && !base.endsWith('.example'))
    findings.push([f, 0, 'Environment file is not git-ignored']);
}

for (const f of files) {
  if (BINARY.has(extname(f).toLowerCase()) || f === 'package-lock.json') continue;
  let text;
  try {
    text = readFileSync(resolve(root, f), 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\u0000')) continue;
  text.split('\n').forEach((line, i) => {
    if (line.includes('secret-scan:allow')) return;
    for (const [name, re] of RULES) if (re.test(line)) findings.push([f, i + 1, name]);
  });
}

if (findings.length) {
  console.error('Potential secrets found:');
  for (const [f, line, name] of findings) console.error(`  ${f}${line ? `:${line}` : ''}  ${name}`);
  process.exit(1);
}
console.log(`No secrets detected in ${files.length} files.`);
