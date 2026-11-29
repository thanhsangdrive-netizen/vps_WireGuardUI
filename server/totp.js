'use strict';

// Time-based one-time passwords (RFC 6238 / RFC 4226) for two-factor sign-in.
// Works with Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Aegis…

const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SEC = 30;
const DIGITS = 6;

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32 secret');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret (160 bits, the RFC 4226 recommendation), base32-encoded. */
const generateSecret = () => base32Encode(crypto.randomBytes(20));

/** HOTP value for one counter (RFC 4226). */
function hotp(secret, counter) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', key).update(msg).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SEC);
const totp = (secret, ms = Date.now()) => hotp(secret, stepAt(ms));

/**
 * Check a 6-digit code, allowing one step of clock drift either way.
 * Returns the matching time step, or null. Codes at or before `lastStep` are
 * refused so a code cannot be replayed.
 */
function verify(secret, code, { now = Date.now(), window = 1, lastStep = null } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c) || !secret) return null;
  const cur = stepAt(now);
  for (let d = -window; d <= window; d++) {
    const step = cur + d;
    if (lastStep !== null && step <= lastStep) continue;
    const expected = hotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

/** otpauth:// URI that authenticator apps read from a QR code. */
function otpauthUri(secret, { account, issuer = 'WireGuard UI' }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  // encodeURIComponent, not URLSearchParams: some apps show "+" instead of a space
  const q = Object.entries({ secret, issuer, algorithm: 'SHA1', digits: DIGITS, period: STEP_SEC })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `otpauth://totp/${label}?${q}`;
}

// ------------------------------------------------------------ recovery codes
const RC_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Ten single-use codes like "k7mp-2xq9", for when the phone is lost. */
function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const bytes = crypto.randomBytes(8);
    const s = Array.from(bytes, (b) => RC_ALPHABET[b % RC_ALPHABET.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

const normalizeRecoveryCode = (code) => String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashRecoveryCode = (code) => crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

module.exports = {
  base32Encode, base32Decode, generateSecret, hotp, totp, verify, otpauthUri, stepAt,
  generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode,
};
