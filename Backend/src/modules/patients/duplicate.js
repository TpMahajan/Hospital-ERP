import { MATCH_LEVELS } from '@hospital-erp/shared';
import { nameKey, normalizePhone, normalizeEmail, ageOn, toUtcDate } from './patient.rules.js';

/**
 * Deterministic duplicate scoring (ADR-0021). No machine learning: a weighted sum of explicit signals, every
 * one reported back as a reason so a human can see WHY two records were paired.
 *
 *   signal                                     points
 *   shared non-unique identifier (insurance…)    +40   (a unique identifier is a hard conflict, not a score)
 *   same mobile (alternate phones included)      +30
 *   same e-mail                                  +25
 *   same exact date of birth                     +25   (+10 when only the birth YEAR agrees / one date is approximate
 *                                                      or day and month are transposed — a typo)
 *   clearly different dates of birth             −25
 *   name similarity ≥ .95 / ≥ .85 / ≥ .75        +30 / +20 / +10
 *   same postal code and address line            +10
 *   known genders differ                         −20
 *   given names clearly different (twins, siblings)  −20
 *
 *   level: strong ≥ 75 · possible ≥ 50 · weak ≥ 30 · none otherwise.
 *
 * Names alone can never reach "possible" (max 30 → weak): names are not identifiers. A shared phone alone
 * (families share phones) is also only weak.
 */

// ------------------------------------------------------------------ string similarity

export function jaro(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatch = new Array(a.length).fill(false);
  const bMatch = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(b.length - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (!bMatch[j] && a[i] === b[j]) {
        aMatch[i] = bMatch[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatch[i]) continue;
    while (!bMatch[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  return (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
}

export function jaroWinkler(a, b) {
  const j = jaro(a, b);
  let prefix = 0;
  for (let i = 0; i < Math.min(4, a.length, b.length); i++) {
    if (a[i] === b[i]) prefix++;
    else break;
  }
  return j + prefix * 0.1 * (1 - j);
}

/** Order-insensitive similarity of two person names (first + last; middle names are ignored). */
export function nameSimilarity(a, b) {
  const full = (n) => nameKey([n?.first, n?.last].filter(Boolean).join(' '));
  const swapped = (n) => nameKey([n?.last, n?.first].filter(Boolean).join(' '));
  const a1 = full(a);
  const b1 = full(b);
  if (!a1 || !b1) return 0;
  const tokens = (s) => s.split(' ').sort().join(' ');
  if (tokens(a1) === tokens(b1)) return 1;
  const forms = [a1, swapped(a)];
  // Also compare against the preferred name when one is recorded.
  const targets = [b1, swapped(b)];
  if (b?.preferred) targets.push(nameKey([b.preferred, b.last].filter(Boolean).join(' ')));
  let best = 0;
  for (const x of forms) for (const y of targets) best = Math.max(best, jaroWinkler(x, y));
  return best;
}

// ------------------------------------------------------------------ scoring

/** The comparison features of a patient document OR of a registration input, in one shape. */
export function featuresOf(p) {
  const phones = new Set();
  for (const raw of [p.contact?.mobile, p.contact?.alternatePhone]) {
    const n = normalizePhone(raw);
    if (n) phones.add(n.key);
  }
  return {
    name: p.name ?? {},
    dob: p.dateOfBirth ? toUtcDate(p.dateOfBirth) : null,
    dobPrecision: p.dobPrecision ?? (p.dateOfBirth ? 'exact' : 'unknown'),
    gender: p.gender && p.gender !== 'unknown' ? p.gender : null,
    phones,
    email: normalizeEmail(p.contact?.email),
    postal: nameKey(p.contact?.address?.postalCode ?? ''),
    line1: nameKey(p.contact?.address?.line1 ?? ''),
    // identifier keys: { key, unique }
    identifiers: (p.identifiers ?? [])
      .filter((i) => (i.status ?? 'active') === 'active')
      .map((i) => ({ key: i.key, unique: Boolean(i.uniqueKey ?? i.unique) })),
  };
}

export function levelOf(score) {
  if (score >= MATCH_LEVELS.strong) return 'strong';
  if (score >= MATCH_LEVELS.possible) return 'possible';
  if (score >= MATCH_LEVELS.weak) return 'weak';
  return 'none';
}

/** Score `candidate` (a stored patient) against `input` (registration data). Pure and deterministic. */
export function scoreMatch(input, candidate) {
  const a = featuresOf(input);
  const b = featuresOf(candidate);
  const reasons = [];
  const add = (code, points) => reasons.push({ code, points });

  const bKeys = new Map(b.identifiers.map((i) => [i.key, i]));
  for (const id of a.identifiers) {
    if (bKeys.has(id.key) && !id.unique) add('identifier_match', 40);
  }
  if ([...a.phones].some((p) => b.phones.has(p))) add('mobile_match', 30);
  if (a.email && a.email === b.email) add('email_match', 25);

  if (a.dob && b.dob) {
    const same = a.dob.getTime() === b.dob.getTime();
    const exactBoth = a.dobPrecision === 'exact' && b.dobPrecision === 'exact';
    if (same && exactBoth) add('dob_match', 25);
    else if (a.dob.getUTCFullYear() === b.dob.getUTCFullYear() && !exactBoth)
      add('dob_year_match', 10);
    else if (exactBoth && !same) {
      // Typos are common: same year, or day and month transposed, is a partial match rather than a conflict.
      const swapped =
        a.dob.getUTCFullYear() === b.dob.getUTCFullYear() &&
        a.dob.getUTCMonth() + 1 === b.dob.getUTCDate() &&
        a.dob.getUTCDate() === b.dob.getUTCMonth() + 1;
      if (a.dob.getUTCFullYear() === b.dob.getUTCFullYear() || swapped)
        add('dob_partial_match', 10);
      else add('dob_conflict', -25);
    } else if (!exactBoth && Math.abs(ageOn(a.dob, b.dob).years) > 3 && !same)
      add('dob_conflict', -25);
  }

  const sim = nameSimilarity(a.name, b.name);
  if (sim >= 0.95) add('name_match', 30);
  else if (sim >= 0.85) add('name_similar', 20);
  else if (sim >= 0.75) add('name_resembles', 10);

  // Siblings (twins above all) share phone, address and birth date: clearly different given names are evidence
  // against "same person", whatever else agrees.
  const fa = nameKey(a.name.first ?? '');
  const fb = nameKey(b.name.first ?? '');
  const fbAlt = nameKey(b.name.preferred ?? '');
  if (fa && fb && jaroWinkler(fa, fb) < 0.7 && !(fbAlt && jaroWinkler(fa, fbAlt) >= 0.85)) {
    add('first_name_differs', -20);
  }

  if (a.postal && a.postal === b.postal && a.line1 && a.line1 === b.line1) add('address_match', 10);
  if (a.gender && b.gender && a.gender !== b.gender) add('gender_conflict', -20);

  const score = Math.max(
    0,
    reasons.reduce((n, r) => n + r.points, 0),
  );
  return { score, level: levelOf(score), reasons };
}
