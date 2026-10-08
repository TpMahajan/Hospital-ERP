import { startsWithToken } from './query.js';

/**
 * Index-friendly prefix search without a text index.
 *
 * Each searchable document keeps `searchTokens`: lowercase words taken from the fields that matter
 * (name, code, email, employee id …). A list query `q=car pat` becomes "has a token starting with
 * `car` AND a token starting with `pat`" — an anchored, case-sensitive regex on an indexed multikey
 * array, so it uses the index (a case-insensitive/unanchored regex on the raw fields would not).
 *
 * Tokens are recomputed on `validate`, so every write must go through `doc.save()` (services do);
 * `updateOne` would leave them stale. Bounded: ≤ 24 tokens of ≤ 40 characters per document.
 */
const MAX_TOKENS = 24;
const MAX_TOKEN_LENGTH = 40;
const MAX_QUERY_WORDS = 4;

export function tokenize(...parts) {
  const out = new Set();
  for (const part of parts) {
    if (part === undefined || part === null) continue;
    const words = String(part)
      .normalize('NFKC')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    for (const w of words) {
      out.add(w.slice(0, MAX_TOKEN_LENGTH));
      if (out.size >= MAX_TOKENS) return [...out];
    }
    // Keep a whole-value token for codes/ids/emails so "emp-0001" or "a@b.co" match as typed.
    const whole = String(part).normalize('NFKC').toLowerCase().trim();
    if (whole && whole.length <= MAX_TOKEN_LENGTH && /[^\p{L}\p{N}\s]/u.test(whole)) out.add(whole);
  }
  return [...out].slice(0, MAX_TOKENS);
}

/** Adds `searchTokens` to a schema and keeps it in sync. `sourceFn(doc)` returns the values to index. */
export function searchable(schema, sourceFn) {
  schema.add({ searchTokens: { type: [String], default: [], select: false } });
  schema.pre('validate', function computeSearchTokens() {
    this.searchTokens = tokenize(...sourceFn(this));
  });
}

/** `{}` when there is no query; otherwise an AND of anchored prefix matches, one per word. */
export function searchFilter(q) {
  if (!q) return {};
  const words = tokenize(q.slice(0, 100)).slice(0, MAX_QUERY_WORDS);
  if (words.length === 0) return {};
  return { $and: words.map((w) => ({ searchTokens: startsWithToken(w) })) };
}
