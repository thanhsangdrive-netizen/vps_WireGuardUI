'use strict';

// Small IPv4/IPv6 helpers used for validating settings and allocating client addresses.

function parseIPv4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s).trim());
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

function formatIPv4(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function parseIPv6(s) {
  s = String(s).trim();
  if (!s || s.includes('.') || !/^[0-9a-fA-F:]+$/.test(s)) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (halves.length === 2 && head.length + tail.length > 7) return null;
  const groups = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  let v = 0n;
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    v = (v << 16n) | BigInt(Number.parseInt(g, 16));
  }
  return v;
}

function formatIPv6(v) {
  const groups = [];
  for (let i = 7; i >= 0; i--) groups.push(Number((v >> BigInt(i * 16)) & 0xffffn));
  // Find the longest run of zero groups (length >= 2) to compress with "::"
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > bestLen && j - i >= 2) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestStart < 0) return hex.join(':');
  const left = hex.slice(0, bestStart).join(':');
  const right = hex.slice(bestStart + bestLen).join(':');
  return `${left}::${right}`;
}

/** Parse "10.8.0.1/24" or "fd42::1/64". Returns { version, ip, prefix } or null. */
function parseCidr(s) {
  const [addr, pfx, extra] = String(s || '').trim().split('/');
  if (extra !== undefined || pfx === undefined || !/^\d{1,3}$/.test(pfx)) return null;
  const prefix = Number(pfx);
  const v4 = parseIPv4(addr);
  if (v4 !== null) return prefix <= 32 ? { version: 4, ip: v4, prefix } : null;
  const v6 = parseIPv6(addr);
  if (v6 !== null) return prefix <= 128 ? { version: 6, ip: v6, prefix } : null;
  return null;
}

function v4Network(cidr) {
  const mask = cidr.prefix === 0 ? 0 : (0xffffffff << (32 - cidr.prefix)) >>> 0;
  const network = (cidr.ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return { network, broadcast, mask };
}

function v6Network(cidr) {
  const bits = 128n - BigInt(cidr.prefix);
  const hostMask = (1n << bits) - 1n;
  return { network: cidr.ip & ~hostMask & ((1n << 128n) - 1n), hostMask };
}

/** "10.8.0.0/24" for a server address "10.8.0.1/24" */
function networkCidr(s) {
  const c = parseCidr(s);
  if (!c) return null;
  if (c.version === 4) return `${formatIPv4(v4Network(c).network)}/${c.prefix}`;
  return `${formatIPv6(v6Network(c).network)}/${c.prefix}`;
}

/** Validate a comma-separated list of CIDRs (e.g. AllowedIPs). Returns normalized string or null. */
function normalizeCidrList(s, { allowEmpty = false } = {}) {
  const items = String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!items.length) return allowEmpty ? '' : null;
  for (const it of items) if (!parseCidr(it)) return null;
  return items.join(', ');
}

/** Validate comma-separated list of IPs (DNS servers). Hostnames/search domains are allowed too. */
function normalizeDnsList(s) {
  const items = String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const it of items) {
    if (parseIPv4(it) === null && parseIPv6(it) === null && !/^[a-zA-Z0-9.-]{1,253}$/.test(it)) return null;
  }
  return items.join(', ');
}

function stripPrefix(addr) {
  return String(addr || '').split('/')[0];
}

/**
 * Allocate the next free host address in the server subnet.
 * @param {string} serverAddress e.g. "10.8.0.1/24"
 * @param {Iterable<string>} used client addresses ("10.8.0.2/32" or "10.8.0.2")
 * @returns {{ ip: string, index: number }} index = offset from network address
 */
function allocateIPv4(serverAddress, used) {
  const c = parseCidr(serverAddress);
  if (!c || c.version !== 4) throw new Error('Server address must be an IPv4 CIDR like 10.8.0.1/24');
  const { network, broadcast } = v4Network(c);
  const taken = new Set();
  for (const u of used) {
    const n = parseIPv4(stripPrefix(u));
    if (n !== null) taken.add(n);
  }
  for (let a = network + 1; a < broadcast; a++) {
    if (a !== c.ip && !taken.has(a)) return { ip: formatIPv4(a), index: a - network };
  }
  throw new Error('No free addresses left in the VPN subnet');
}

/** Host `index` inside the IPv6 subnet of `serverAddress6` (e.g. fd42::1/64 + 5 -> fd42::5). */
function ipv6AtIndex(serverAddress6, index) {
  const c = parseCidr(serverAddress6);
  if (!c || c.version !== 6) return null;
  const { network } = v6Network(c);
  return formatIPv6(network + BigInt(index));
}

/** Offset of an IPv4 address inside the server subnet (or -1 if outside). */
function ipv4Index(serverAddress, addr) {
  const c = parseCidr(serverAddress);
  const n = parseIPv4(stripPrefix(addr));
  if (!c || c.version !== 4 || n === null) return -1;
  const { network, broadcast } = v4Network(c);
  return n > network && n < broadcast ? n - network : -1;
}

function ipv4AtIndex(serverAddress, index) {
  const c = parseCidr(serverAddress);
  if (!c || c.version !== 4) return null;
  const { network, broadcast } = v4Network(c);
  const a = network + index;
  return a > network && a < broadcast ? formatIPv4(a) : null;
}

function isIPv6Literal(host) {
  return parseIPv6(String(host).replace(/^\[|\]$/g, '')) !== null;
}

/** First and last address of a CIDR as BigInt, plus its IP version. */
function cidrRange(s) {
  const c = parseCidr(s);
  if (!c) return null;
  const bits = c.version === 4 ? 32n : 128n;
  const ipv = BigInt(c.ip);
  const host = (1n << (bits - BigInt(c.prefix))) - 1n;
  const start = ipv & ~host & ((1n << bits) - 1n);
  return { version: c.version, start, end: start | host };
}

function cidrsOverlap(a, b) {
  const x = cidrRange(a);
  const y = cidrRange(b);
  return !!x && !!y && x.version === y.version && x.start <= y.end && y.start <= x.end;
}

/** True when `inner` lies completely inside `outer`. */
function cidrContains(outer, inner) {
  const x = cidrRange(outer);
  const y = cidrRange(inner);
  return !!x && !!y && x.version === y.version && x.start <= y.start && y.end <= x.end;
}

/** Normalize "192.168.1.7/24" to its network form "192.168.1.0/24". */
function canonicalCidr(s) {
  return networkCidr(String(s).trim());
}

module.exports = {
  parseIPv4,
  formatIPv4,
  parseIPv6,
  formatIPv6,
  parseCidr,
  networkCidr,
  normalizeCidrList,
  normalizeDnsList,
  stripPrefix,
  allocateIPv4,
  ipv6AtIndex,
  ipv4Index,
  ipv4AtIndex,
  isIPv6Literal,
  cidrRange,
  cidrsOverlap,
  cidrContains,
  canonicalCidr,
};
