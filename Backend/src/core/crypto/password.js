import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

/**
 * Password hashing with scrypt (Node built-in; no native addon to build or patch).
 * Stored format:  scrypt$N$r$p$<salt b64>$<hash b64>
 * The parameters live in the hash, so cost can be raised later and old hashes still verify;
 * `needsRehash` tells the login flow to upgrade on the next successful login.
 * OWASP minimum for scrypt: N=2^17, r=8, p=1 (the production default here).
 */
export function createPasswordHasher({ N, r, p }) {
  const maxmem = 256 * N * r + 1024 * 1024; // 128*N*r is the working set; leave headroom

  async function derive(password, salt, params) {
    return scryptAsync(password.normalize('NFKC'), salt, KEY_LENGTH, {
      N: params.N,
      r: params.r,
      p: params.p,
      maxmem: Math.max(maxmem, 256 * params.N * params.r + 1024 * 1024),
    });
  }

  async function hash(password) {
    const salt = randomBytes(SALT_LENGTH);
    const derived = await derive(password, salt, { N, r, p });
    return ['scrypt', N, r, p, salt.toString('base64'), derived.toString('base64')].join('$');
  }

  function parse(stored) {
    const parts = typeof stored === 'string' ? stored.split('$') : [];
    if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
    const [, n, rr, pp, salt, hashB64] = parts;
    const params = { N: Number(n), r: Number(rr), p: Number(pp) };
    if (![params.N, params.r, params.p].every(Number.isInteger)) return null;
    return { params, salt: Buffer.from(salt, 'base64'), hash: Buffer.from(hashB64, 'base64') };
  }

  async function verify(password, stored) {
    const parsed = parse(stored);
    if (!parsed) return false;
    const derived = await derive(password, parsed.salt, parsed.params);
    return derived.length === parsed.hash.length && timingSafeEqual(derived, parsed.hash);
  }

  function needsRehash(stored) {
    const parsed = parse(stored);
    if (!parsed) return true;
    return parsed.params.N < N || parsed.params.r < r || parsed.params.p < p;
  }

  // Burn the same CPU when the account doesn't exist so response time doesn't reveal it.
  let dummy;
  async function verifyDummy(password) {
    dummy ??= await hash(randomBytes(16).toString('hex'));
    await verify(password, dummy);
    return false;
  }

  return { hash, verify, needsRehash, verifyDummy };
}

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
