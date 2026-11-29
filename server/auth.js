'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
// 2^15 × r=8 uses 32 MiB per hash. Older hashes keep the parameters stored with them.
const N = 32768;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 96 * 1024 * 1024;

const COOKIE = 'wgui_session';

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(String(password), Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM,
  });
  return crypto.timingSafeEqual(expected, actual);
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function randomPassword(len = 16) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** Rate-limit key for an address: IPv4 as is, IPv6 grouped by /64 (one subscriber). */
function ipKey(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (!a.includes(':')) return a;
  const { parseIPv6 } = require('./ip');
  const v = parseIPv6(a.split('%')[0]);
  return v === null ? a : `${(v >> 64n).toString(16)}::/64`;
}

/**
 * Brute-force protection for sign-in.
 * - Every attempt is counted per address *before* the slow password hash, so a burst of
 *   parallel requests cannot slip past the limit.
 * - Only a few sign-ins are verified at the same time (each hash costs ~32 MiB).
 * - Repeated failures for one username add a growing delay instead of a hard lock,
 *   so attackers can't lock the real admin out.
 */
function createLoginGuard({ maxPerAddress = 10, windowMs = 15 * 60_000, maxConcurrent = 4 } = {}) {
  const addresses = new Map(); // key -> { count, resetAt }
  const users = new Map(); // lower-case username -> { fails, resetAt }
  let inFlight = 0;
  const prune = (now) => {
    for (const [k, v] of addresses) if (v.resetAt <= now) addresses.delete(k);
    for (const [k, v] of users) if (v.resetAt <= now) users.delete(k);
  };
  return {
    /** Register an attempt. Returns { blocked, retryAfter } or { key, attempt, delayMs }. */
    attempt(addr, username) {
      const now = Date.now();
      prune(now);
      const key = ipKey(addr);
      let h = addresses.get(key);
      if (h && h.count >= maxPerAddress) return { blocked: true, retryAfter: Math.ceil((h.resetAt - now) / 1000) };
      if (!h) { h = { count: 0, resetAt: now + windowMs }; addresses.set(key, h); }
      h.count++;
      const u = users.get(String(username).toLowerCase());
      const fails = u ? u.fails : 0;
      return { key, attempt: h.count, last: h.count >= maxPerAddress, delayMs: fails > 5 ? Math.min(10_000, (fails - 5) * 1000) : 0 };
    },
    acquire() {
      if (inFlight >= maxConcurrent) return false;
      inFlight++;
      return true;
    },
    release() {
      inFlight = Math.max(0, inFlight - 1);
    },
    succeeded(key, username) {
      addresses.delete(key);
      users.delete(String(username).toLowerCase());
    },
    failed(username) {
      const now = Date.now();
      const k = String(username).toLowerCase();
      const u = users.get(k);
      if (!u || u.resetAt <= now) users.set(k, { fails: 1, resetAt: now + windowMs });
      else u.fails++;
    },
  };
}

function sessionCookie(token, { maxAgeSec, secure }) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

module.exports = {
  COOKIE,
  hashPassword,
  verifyPassword,
  sha256,
  randomToken,
  randomPassword,
  createLoginGuard,
  ipKey,
  sessionCookie,
};
