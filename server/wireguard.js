'use strict';

// Pure WireGuard helpers: key generation, config rendering and `wg show dump` parsing.
// Nothing in here touches the system, so it is fully unit-testable.

const crypto = require('node:crypto');
const { networkCidr, isIPv6Literal, stripPrefix } = require('./ip');
const { clientRules } = require('./firewall');

// PKCS#8 DER prefix for a raw X25519 private key (RFC 8410)
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function clamp(d) {
  d[0] &= 248;
  d[31] = (d[31] & 127) | 64;
  return d;
}

function generateKeyPair() {
  const { privateKey } = crypto.generateKeyPairSync('x25519');
  const jwk = privateKey.export({ format: 'jwk' });
  const priv = clamp(Buffer.from(jwk.d, 'base64url'));
  // X25519 clamps internally, so the public key derived from the unclamped
  // scalar is identical to the one for the clamped scalar.
  const pub = Buffer.from(jwk.x, 'base64url');
  return { privateKey: priv.toString('base64'), publicKey: pub.toString('base64') };
}

function publicKeyFromPrivate(privateKeyB64) {
  const raw = Buffer.from(String(privateKeyB64), 'base64');
  if (raw.length !== 32) throw new Error('Invalid private key');
  const key = crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8',
  });
  const jwk = crypto.createPublicKey(key).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url').toString('base64');
}

function generatePresharedKey() {
  return crypto.randomBytes(32).toString('base64');
}

function isValidKey(k) {
  if (typeof k !== 'string' || k.length !== 44) return false;
  const buf = Buffer.from(k, 'base64');
  return buf.length === 32 && buf.toString('base64') === k;
}

function formatEndpoint(host, port) {
  const h = String(host || '').trim();
  if (!h) return '';
  const bare = h.replace(/^\[|\]$/g, '');
  return isIPv6Literal(bare) ? `[${bare}]:${port}` : `${h}:${port}`;
}

const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

/**
 * Default NAT/forwarding rules for the server interface.
 *
 * wg-quick runs hooks with `set -e`, so every command must be safe to run twice:
 * PostUp first removes a stale copy of each rule, then adds it; PostDown never fails.
 * That keeps the rule set exact even after crashes or partial cleanups.
 */
function firewallRules(s, others = [], clientChain = { v4: [], v6: [] }, { exitInternal = null } = {}) {
  const wan = s.wanIface || 'eth0';
  const up = [];
  const down = [];
  const downTail = [];
  const rule = (bin, table, op, chain, spec) => {
    const t = table ? `-t ${table} ` : '';
    up.push(`${bin} -w ${t}-D ${chain} ${spec} 2>/dev/null || true`);
    up.push(`${bin} -w ${t}${op} ${chain} ${spec}`);
    down.push(`${bin} -w ${t}-D ${chain} ${spec} 2>/dev/null || true`);
  };
  const families = [['iptables', s.address]];
  if (s.address6) families.push(['ip6tables', s.address6]);
  for (const [bin, addr] of families) {
    const net = networkCidr(addr);
    if (!net) continue;
    rule(bin, '', '-I', 'INPUT', `-p udp --dport ${s.port} -j ACCEPT`);
    // Rules are inserted at the top, so the last one added ends up first in the chain.
    rule(bin, '', '-I', 'FORWARD', '-i %i -j ACCEPT');
    rule(bin, '', '-I', 'FORWARD', '-o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT');
    // Each interface is its own network: clients can't open connections into the others
    if (!s.crossInterface) {
      for (const o of others) {
        if (o !== s.iface) rule(bin, '', '-I', 'FORWARD', `-i %i -o ${o} -m conntrack --ctstate NEW -j DROP`);
      }
    }
    if (s.clientIsolation) {
      // With an internet exit on this interface, its devices' internet traffic also goes in and
      // out of it: isolate the clients from each other and the sites, not from the internet
      if (exitInternal && bin === 'iptables') for (const n of exitInternal) rule(bin, '', '-I', 'FORWARD', `-i %i -o %i -d ${n} -j DROP`);
      else rule(bin, '', '-I', 'FORWARD', '-i %i -o %i -j DROP');
    }
    // Never let VPN clients reach the cloud provider's metadata service
    if (bin === 'iptables') rule(bin, '', '-I', 'FORWARD', '-i %i -d 169.254.0.0/16 -j DROP');
    // Per-client rules: fill the WGUI-<iface> chain, then jump to it before everything else
    const chain = 'WGUI-%i';
    up.push(`${bin} -w -N ${chain} 2>/dev/null || true`, `${bin} -w -F ${chain}`);
    for (const r of bin === 'iptables' ? clientChain.v4 : clientChain.v6) up.push(`${bin} -w -A ${chain} ${r}`);
    rule(bin, '', '-I', 'INPUT', `-i %i -j ${chain}`);
    rule(bin, '', '-I', 'FORWARD', `-i %i -j ${chain}`);
    downTail.push(`${bin} -w -F ${chain} 2>/dev/null || true`, `${bin} -w -X ${chain} 2>/dev/null || true`);
    rule(bin, 'nat', '-A', 'POSTROUTING', `-s ${net} -o ${wan} -j MASQUERADE`);
  }
  return { up: up.join('; '), down: [...down, ...downTail].join('; ') };
}

/** Rules for the client firewall chain of an interface (clients that are cut off have no peer). */
function clientChainRules(s, clients, now = Date.now()) {
  const live = clients.filter((c) => !isCutOff(c, now));
  // The server's own tunnel address answers DNS when monitoring redirects lookups to it
  const own = [s.address, s.address6].filter(Boolean).map(stripPrefix);
  return clientRules(live, {
    dns: (c) => [...new Set([...splitList(c.dns || s.dns), ...own])].filter((d) => /^[0-9a-fA-F:.]+$/.test(d)),
  });
}

const splitList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const isSet = (v) => v !== null && v !== undefined && v !== '';
const isHoneyInterfaceName = (name) => /^wg-honey-/i.test(String(name || '').trim());
const hasDefaultRouteAllowedIp = (list) => (Array.isArray(list) ? list : splitList(list))
  .some((cidr) => cidr === '0.0.0.0/0' || cidr === '::/0');

/** Everything a peer may send from: its tunnel address(es) plus networks routed behind it. */
function peerAllowedIps(c) {
  return [c.address, c.address6, ...splitList(c.routed_ips), ...(c.honey_default_route ? ['0.0.0.0/0'] : [])].filter(Boolean);
}

const isExitClient = (c) => c.exit_for !== null && c.exit_for !== undefined;

/** With an internet exit on the interface: its IPv4 VPN subnet and the sites behind its clients. */
function exitInternalNets(s, clients) {
  if (!clients.some(isExitClient)) return null;
  const nets = [networkCidr(s.address), ...clients.flatMap((c) => splitList(c.routed_ips)).filter((r) => !r.includes(':') && r !== '0.0.0.0/0')];
  return [...new Set(nets.filter(Boolean))];
}

/** The parts of a server config that only a restart applies (hooks), without the per-client rules. */
function hookSignature(text) {
  return String(text || '').split('\n')
    .filter((l) => /^(PreUp|PreDown|PostUp|PostDown|Table|FwMark)\s*=/.test(l))
    .map((l) => l.split('; ').filter((part) => !/ -A WGUI-%i /.test(part)).join('; '))
    .join('\n');
}

/** Placeholder written into configs for clients whose private key stays on the device. */
const DEVICE_KEY_PLACEHOLDER = '<paste-this-device-private-key-here>';

/** A client that must not be in the server config right now (disabled, expired or over its limit). */
function isCutOff(c, now = Date.now()) {
  return !c.enabled || (c.expires_at && c.expires_at <= now) || (c.quota_bytes && c.quota_used >= c.quota_bytes);
}

// Every value written into a config goes through `one()`: whatever slipped past
// validation can never start a new line (and so never add a directive or hook).
const one = (v) => oneLine(v === null || v === undefined ? '' : String(v));

function renderServerConfig(s, clients, { others = [] } = {}) {
  const now = Date.now();
  const liveClients = clients.filter((c) => !isCutOff(c, now));
  // Safety guard: if a Honey tunnel or any enabled server-side peer carries 0.0.0.0/0 or ::/0,
  // wg-quick MUST NOT touch the host's main/default routing table (otherwise it hijacks the
  // VPS default route and breaks SSH and all host services). Always enforce Table = off.
  const requiresTableOff = isHoneyInterfaceName(s.iface)
    || liveClients.some((c) => hasDefaultRouteAllowedIp(peerAllowedIps(c)));
  const effectiveTable = requiresTableOff ? 'off' : s.table;

  const lines = [
    '# Managed by WireGuard UI. Manual changes will be overwritten.',
    '[Interface]',
    `PrivateKey = ${one(s.privateKey)}`,
    `Address = ${one([s.address, s.address6].filter(Boolean).join(', '))}`,
    `ListenPort = ${one(s.port)}`,
  ];
  if (s.mtu) lines.push(`MTU = ${one(s.mtu)}`);
  if (isSet(effectiveTable)) lines.push(`Table = ${one(effectiveTable)}`);
  if (isSet(s.fwMark)) lines.push(`FwMark = ${one(s.fwMark)}`);
  if (one(s.preUp)) lines.push(`PreUp = ${one(s.preUp)}`);
  if (one(s.preDown)) lines.push(`PreDown = ${one(s.preDown)}`);
  const fw = firewallRules(s, others, clientChainRules(s, clients), { exitInternal: exitInternalNets(s, clients) });
  const postUp = one(s.postUp) || fw.up;
  const postDown = one(s.postDown) || fw.down;
  if (postUp) lines.push(`PostUp = ${postUp}`);
  if (postDown) lines.push(`PostDown = ${postDown}`);

  for (const c of liveClients) {
    lines.push('', `# ${oneLine(c.name)} (id ${one(c.id)})`, '[Peer]', `PublicKey = ${one(c.public_key)}`);
    if (c.preshared_key) lines.push(`PresharedKey = ${one(c.preshared_key)}`);
    lines.push(`AllowedIPs = ${one(peerAllowedIps(c).join(', '))}`);
    if (c.peer_endpoint) lines.push(`Endpoint = ${one(c.peer_endpoint)}`);
    if (c.peer_keepalive) lines.push(`PersistentKeepalive = ${one(c.peer_keepalive)}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * exit: for a client that is an internet exit, { allowed, postUp, postDown }: it routes only the
 * networks behind this server, keeps its own DNS, forwards and masquerades, and stays connected.
 */
function renderClientConfig(s, c, { exit = null } = {}) {
  const dns = exit ? '' : isSet(c.dns) ? c.dns : s.dns;
  const allowed = exit ? exit.allowed.join(', ') : c.allowed_ips || s.allowedIps;
  // An exit always sends a keepalive every 25 seconds: the server notices within a minute when they stop
  const keepalive = exit ? 25 : Number(isSet(c.keepalive) ? c.keepalive : s.keepalive) || 0;
  const mtu = c.mtu || s.mtu;
  const lines = [`# ${oneLine(c.name)}`];
  if (exit) lines.push('# Internet exit: other VPN devices reach the internet through this server.');
  if (!c.private_key) lines.push('# This device keeps its own private key: replace the placeholder below with it.');
  lines.push(
    '[Interface]',
    `PrivateKey = ${one(c.private_key || DEVICE_KEY_PLACEHOLDER)}`,
    `Address = ${one([c.address, c.address6].filter(Boolean).join(', '))}`,
  );
  if (dns) lines.push(`DNS = ${one(dns)}`);
  if (mtu) lines.push(`MTU = ${one(mtu)}`);
  if (exit) lines.push(`PostUp = ${one(exit.postUp)}`, `PostDown = ${one(exit.postDown)}`);
  lines.push('', '[Peer]', `PublicKey = ${one(s.publicKey)}`);
  if (c.preshared_key) lines.push(`PresharedKey = ${one(c.preshared_key)}`);
  lines.push(`AllowedIPs = ${one(allowed)}`);
  const endpoint = one(formatEndpoint(s.host, s.port));
  if (endpoint) lines.push(`Endpoint = ${endpoint}`);
  if (keepalive > 0) lines.push(`PersistentKeepalive = ${keepalive}`);
  return `${lines.join('\n')}\n`;
}

/** Parse the output of `wg show <iface> dump`. */
function parseDump(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean);
  if (!lines.length) return { iface: null, peers: [] };
  const head = lines[0].split('\t');
  const none = (v) => (v === '(none)' || v === undefined ? null : v);
  return {
    iface: { publicKey: head[1], listenPort: Number(head[2]) || 0 },
    peers: lines.slice(1).map((l) => {
      const f = l.split('\t');
      return {
        publicKey: f[0],
        endpoint: none(f[2]),
        allowedIps: none(f[3]) || '',
        latestHandshake: Number(f[4]) || 0,
        rx: Number(f[5]) || 0,
        tx: Number(f[6]) || 0,
        keepalive: f[7] === 'off' ? 0 : Number(f[7]) || 0,
      };
    }),
  };
}

/**
 * Parse a wg-quick style config (server or client) for importing.
 * Peer names are taken from the comment right above `[Peer]` (e.g. "### Client alice",
 * "# alice (id 3)", "# Name = alice") or the first comment inside the peer section.
 * Repeated keys (Address, AllowedIPs, DNS) are joined with ", ".
 */
function parseConfig(text) {
  const out = { interface: {}, peers: [] };
  let cur = null;
  let pendingName = null;
  // Linear-time helpers only: imported text is untrusted and can be up to 1 MB.
  const cleanName = (s) => {
    let n = s.replace(/^#+/, '').trim().slice(0, 200);
    n = n.replace(/^(client|peer|name|friendly_name)\b[ \t]*[:=]?/i, '').trim();
    if (n.endsWith(')')) {
      const i = n.lastIndexOf('(id ');
      if (i >= 0 && /^\(id \d+\)$/.test(n.slice(i))) n = n.slice(0, i).trim();
    }
    return n;
  };
  for (const raw of String(text || '').split('\n')) {
    if (raw.length > 8192) continue; // no legitimate config line is this long
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const name = cleanName(line);
      if (!name || /^managed by wireguard ui/i.test(name)) continue;
      if (cur && cur !== out.interface && !cur.name && !cur.publickey) cur.name = name;
      else pendingName = name;
      continue;
    }
    if (/^\[interface\]$/i.test(line)) { cur = out.interface; pendingName = null; continue; }
    if (/^\[peer\]$/i.test(line)) {
      cur = {};
      if (pendingName) cur.name = pendingName;
      out.peers.push(cur);
      pendingName = null;
      continue;
    }
    const eq = line.indexOf('=');
    pendingName = null;
    if (eq < 1 || !cur) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    if (!/^[a-z]{1,32}$/.test(key)) continue;
    let val = line.slice(eq + 1);
    const hash = val.indexOf('#');
    if (hash >= 0) val = val.slice(0, hash); // trailing comment
    val = val.trim();
    cur[key] = cur[key] && ['address', 'allowedips', 'dns'].includes(key) ? `${cur[key]}, ${val}` : val;
  }
  return out;
}

module.exports = {
  generateKeyPair,
  publicKeyFromPrivate,
  generatePresharedKey,
  isValidKey,
  formatEndpoint,
  firewallRules,
  clientChainRules,
  isCutOff,
  renderServerConfig,
  renderClientConfig,
  parseDump,
  parseConfig,
  peerAllowedIps,
  exitInternalNets,
  hookSignature,
  splitList,
  isHoneyInterfaceName,
  hasDefaultRouteAllowedIp,
  DEVICE_KEY_PLACEHOLDER,
};
