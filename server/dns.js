'use strict';

// The DNS server VPN clients use while monitoring or blocking is on (their DNS traffic is
// redirected to it). It forwards every query to the client's own upstream resolver, answers with
// what comes back, and reports which domain each client looked up. It never caches or rewrites
// answers, except for names blocked by an admin's rule (an empty address) and a short list of
// names that switch browsers and phones to encrypted DNS (NXDOMAIN).

const dgram = require('node:dgram');
const net = require('node:net');

const MAX_INFLIGHT = 1000;
const UDP_TIMEOUT_MS = 2000;
const TCP_TIMEOUT_MS = 4000;
const TCP_IDLE_MS = 10_000;
const MAX_TCP_CONNS = 256;

// ------------------------------------------------------------- wire format
const RCODE = { NOERROR: 0, SERVFAIL: 2, NXDOMAIN: 3, REFUSED: 5 };
const QTYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 64: 'SVCB', 65: 'HTTPS' };

/** Read a (possibly compressed) domain name. Returns { name, end } or null if malformed. */
function readName(buf, off) {
  const labels = [];
  let end = -1;
  let jumps = 0;
  let len = 0;
  for (;;) {
    if (off >= buf.length) return null;
    const b = buf[off];
    if (b === 0) { off += 1; break; }
    if ((b & 0xc0) === 0xc0) {
      if (off + 1 >= buf.length || ++jumps > 32) return null;
      if (end < 0) end = off + 2;
      off = ((b & 0x3f) << 8) | buf[off + 1];
      continue;
    }
    if (b & 0xc0) return null; // reserved label types
    if (off + 1 + b > buf.length) return null;
    labels.push(buf.toString('latin1', off + 1, off + 1 + b));
    len += b + 1;
    if (len > 255) return null;
    off += 1 + b;
  }
  return { name: labels.join('.').toLowerCase(), end: end < 0 ? off : end };
}

/** The question of a standard query, or null when this is not one we can read. */
function parseQuery(buf) {
  if (buf.length < 12) return null;
  const flags = buf.readUInt16BE(2);
  const q = {
    id: buf.readUInt16BE(0),
    response: !!(flags & 0x8000),
    opcode: (flags >> 11) & 0xf,
    rd: !!(flags & 0x0100),
    qdcount: buf.readUInt16BE(4),
    name: null, qtype: 0, questionEnd: 12,
  };
  if (q.qdcount !== 1) return q;
  const n = readName(buf, 12);
  if (!n || n.end + 4 > buf.length) return q;
  q.name = n.name;
  q.qtype = buf.readUInt16BE(n.end);
  q.questionEnd = n.end + 4;
  return q;
}

/** IPv6 text in its canonical short form (what conntrack prints). */
function canonicalIp(s) {
  const v = String(s || '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1');
  if (!v.includes(':')) return v;
  try { return new URL(`http://[${v}]`).hostname.slice(1, -1); } catch { return v.toLowerCase(); }
}

/** rcode and the A/AAAA addresses in the answer section of a response. */
function parseAnswers(buf) {
  if (buf.length < 12) return { rcode: -1, ips: [], ttl: 0 };
  const rcode = buf.readUInt16BE(2) & 0xf;
  const qd = buf.readUInt16BE(4);
  const an = buf.readUInt16BE(6);
  let off = 12;
  for (let i = 0; i < qd; i++) {
    const n = readName(buf, off);
    if (!n) return { rcode, ips: [], ttl: 0 };
    off = n.end + 4;
  }
  const ips = [];
  let ttl = 0;
  for (let i = 0; i < an && off < buf.length; i++) {
    const n = readName(buf, off);
    if (!n || n.end + 10 > buf.length) break;
    const type = buf.readUInt16BE(n.end);
    const recTtl = buf.readUInt32BE(n.end + 4);
    const rdlen = buf.readUInt16BE(n.end + 8);
    const rd = n.end + 10;
    if (rd + rdlen > buf.length) break;
    if (type === 1 && rdlen === 4) {
      ips.push(`${buf[rd]}.${buf[rd + 1]}.${buf[rd + 2]}.${buf[rd + 3]}`);
      ttl = Math.max(ttl, recTtl);
    } else if (type === 28 && rdlen === 16) {
      const groups = [];
      for (let g = 0; g < 8; g++) groups.push(buf.readUInt16BE(rd + g * 2).toString(16));
      ips.push(canonicalIp(groups.join(':')));
      ttl = Math.max(ttl, recTtl);
    }
    off = rd + rdlen;
  }
  return { rcode, ips, ttl };
}

/** A reply with only the question and an error code (NXDOMAIN for blocked names, SERVFAIL...). */
function errorReply(query, rcode) {
  const q = parseQuery(query);
  const end = q && q.name !== null ? q.questionEnd : 12;
  const out = Buffer.alloc(end);
  query.copy(out, 0, 0, end);
  const rd = query.readUInt16BE(2) & 0x0100;
  out.writeUInt16BE(0x8000 | ((q ? q.opcode : 0) << 11) | rd | 0x0080 | rcode, 2); // QR, RD copied, RA
  out.writeUInt16BE(q && q.name !== null ? 1 : 0, 4);
  out.writeUInt32BE(0, 6); // ANCOUNT, NSCOUNT
  out.writeUInt16BE(0, 10); // ARCOUNT
  return out;
}

/**
 * The answer for a name blocked by a rule: 0.0.0.0 for A, :: for AAAA (apps fail at once instead
 * of trying another resolver) and an empty answer for every other type. Short TTL, so lifting a
 * rule takes effect within a minute.
 */
function blockedReply(query, ttl = 60) {
  const q = parseQuery(query);
  if (!q || q.name === null) return errorReply(query, RCODE.REFUSED);
  const head = errorReply(query, RCODE.NOERROR);
  const size = q.qtype === 1 ? 4 : q.qtype === 28 ? 16 : 0;
  if (!size) return head;
  const rr = Buffer.alloc(12 + size); // name pointer, type, class, TTL, length, zero address
  rr.writeUInt16BE(0xc00c, 0);
  rr.writeUInt16BE(q.qtype, 2);
  rr.writeUInt16BE(1, 4);
  rr.writeUInt32BE(ttl, 6);
  rr.writeUInt16BE(size, 10);
  head.writeUInt16BE(1, 6); // ANCOUNT
  return Buffer.concat([head, rr]);
}

// ----------------------------------------------------------------- names
// Names that turn on encrypted DNS or relays, which would hide lookups from the log. Browsers and
// phones fall back to normal DNS when these do not resolve (use-application-dns.net is Firefox's
// documented canary; mask.icloud.com is Apple's for iCloud Private Relay).
const ENCRYPTED_DNS_NAMES = [
  'use-application-dns.net', 'mask.icloud.com', 'mask-h2.icloud.com', 'mask-api.icloud.com',
  'dns.google', 'dns.google.com', 'dns64.dns.google', 'cloudflare-dns.com', 'one.one.one.one',
  'cloudflare-gateway.com', 'dns.quad9.net', 'dns9.quad9.net', 'dns10.quad9.net', 'dns11.quad9.net',
  'doh.opendns.com', 'doh.familyshield.opendns.com', 'dns.nextdns.io', 'dns.adguard.com',
  'dns.adguard-dns.com', 'adguard-dns.com', 'doh.cleanbrowsing.org', 'dns.mullvad.net', 'doh.mullvad.net',
  'dns.controld.com', 'freedns.controld.com', 'doh.dns.sb', 'dns.alidns.com', 'doh.pub', 'dns.pub',
  'dns.twnic.tw', 'ordns.he.net', 'doh.libredns.gr', 'dns.switch.ch', 'dns0.eu', 'doh.ffmuc.net',
];

function isEncryptedDnsName(name) {
  return ENCRYPTED_DNS_NAMES.some((d) => name === d || name.endsWith(`.${d}`));
}

// Public suffixes with two labels, so "vnexpress.net" and "tuoitre.vn" group as one site, but
// "shopee.vn", "thegioididong.com.vn" and "bbc.co.uk" keep their own name.
const TWO_LABEL_SUFFIXES = new Set([
  'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn', 'ac.vn', 'info.vn', 'biz.vn', 'name.vn', 'pro.vn', 'health.vn', 'int.vn', 'id.vn', 'io.vn',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'com.tw', 'com.sg', 'edu.sg', 'gov.sg', 'com.my', 'com.ph', 'co.th', 'in.th', 'co.id', 'or.id', 'ac.id', 'go.id',
  'com.br', 'com.mx', 'com.ar', 'co.in', 'net.in', 'org.in', 'co.za', 'com.tr', 'com.sa', 'com.eg', 'com.ng', 'com.kh', 'com.la',
  // hosting platforms where each customer gets a subdomain
  'github.io', 'blogspot.com', 'appspot.com', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev',
  'cloudfront.net', 'azurewebsites.net', 'firebaseapp.com', 'web.app', 'fly.dev', 'onrender.com', 'ngrok.io', 'ngrok-free.app',
]);

/** The site a name belongs to: "r3---sn-8pxuuxa-i5o6.googlevideo.com" -> "googlevideo.com". */
function baseDomain(name) {
  const n = String(name || '').toLowerCase().replace(/\.$/, '');
  if (!n.includes('.') || /^[\d.]+$/.test(n) || n.includes(':')) return n;
  const labels = n.split('.');
  if (labels.length <= 2) return n;
  const last2 = labels.slice(-2).join('.');
  return TWO_LABEL_SUFFIXES.has(last2) ? labels.slice(-3).join('.') : last2;
}

/** Lookups not worth logging: reverse lookups, bare host names and broken names. */
function loggable(name, qtype) {
  if (!name || name.length > 253 || !name.includes('.')) return false;
  if (qtype === 12 || name.endsWith('.arpa')) return false;
  return /^[a-z0-9_.-]+$/.test(name);
}

// ------------------------------------------------------------- upstream
function forwardUdp(msg, servers, port, timeoutMs = UDP_TIMEOUT_MS) {
  const id = msg.readUInt16BE(0);
  return new Promise((resolve, reject) => {
    let i = 0;
    const next = () => {
      if (i >= servers.length) { reject(new Error('No upstream DNS server answered')); return; }
      const server = servers[i++];
      const sock = dgram.createSocket(server.includes(':') ? 'udp6' : 'udp4');
      let done = false;
      const finish = (err, reply) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.close();
        if (err) next(); else resolve(reply);
      };
      const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs);
      sock.on('error', (err) => finish(err));
      sock.on('message', (reply, rinfo) => {
        // Only the server we asked, with our query id: anything else is noise or spoofing
        if (canonicalIp(rinfo.address) !== canonicalIp(server) || rinfo.port !== port) return;
        if (reply.length < 12 || reply.readUInt16BE(0) !== id) return;
        finish(null, reply);
      });
      sock.send(msg, port, server, (err) => { if (err) finish(err); });
    };
    next();
  });
}

function forwardTcp(msg, servers, port, timeoutMs = TCP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let i = 0;
    const next = () => {
      if (i >= servers.length) { reject(new Error('No upstream DNS server answered')); return; }
      const server = servers[i++];
      const sock = net.connect({ host: server, port });
      let buf = Buffer.alloc(0);
      let done = false;
      const finish = (err, reply) => {
        if (done) return;
        done = true;
        sock.destroy();
        if (err) next(); else resolve(reply);
      };
      sock.setTimeout(timeoutMs, () => finish(new Error('timeout')));
      sock.on('error', (err) => finish(err));
      sock.on('connect', () => {
        const len = Buffer.alloc(2);
        len.writeUInt16BE(msg.length);
        sock.write(Buffer.concat([len, msg]));
      });
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) finish(null, buf.subarray(2, 2 + buf.readUInt16BE(0)));
        else if (buf.length > 70_000) finish(new Error('reply too large'));
      });
      sock.on('end', () => finish(new Error('closed')));
    };
    next();
  });
}

// ---------------------------------------------------------------- server
/**
 * @param {object} o
 * @param {(ip: string) => ({ upstream: string[], filter?: (name: string) => ({ id, action } | null) } | null)} o.route
 *   who is asking (null drops the query); filter returns the blocking rule that decides for a name
 * @param {(info: object) => void} o.onQuery  called once per answered query
 * @param {() => boolean} o.blockEncrypted  answer NXDOMAIN for ENCRYPTED_DNS_NAMES
 */
function createDnsServer({ log, port = 53, upstreamPort = 53, route, onQuery = () => {}, blockEncrypted = () => false }) {
  const bound = new Map(); // address -> { udp, tcp, ok, error }
  let inflight = 0;
  let tcpConns = 0;
  const stats = { queries: 0, blocked: 0, failures: 0, dropped: 0 };

  async function answer(msg, from, transport) {
    const q = parseQuery(msg);
    if (!q || q.response) return null;
    const src = canonicalIp(from);
    const who = route(src);
    if (!who) { stats.dropped++; return null; }
    stats.queries++;
    if (q.opcode !== 0 || q.name === null) return errorReply(msg, RCODE.REFUSED);
    if (blockEncrypted() && isEncryptedDnsName(q.name)) {
      stats.blocked++;
      onQuery({ src, name: q.name, qtype: q.qtype, blocked: true, rcode: RCODE.NXDOMAIN, ips: [], ttl: 0 });
      return errorReply(msg, RCODE.NXDOMAIN);
    }
    const rule = who.filter ? who.filter(q.name) : null;
    if (rule && rule.action === 'block') {
      stats.blocked++;
      onQuery({ src, name: q.name, qtype: q.qtype, blocked: true, rule: rule.id, rcode: RCODE.NOERROR, ips: [], ttl: 0 });
      return blockedReply(msg);
    }
    try {
      const reply = transport === 'tcp'
        ? await forwardTcp(msg, who.upstream, upstreamPort)
        : await forwardUdp(msg, who.upstream, upstreamPort);
      const a = parseAnswers(reply);
      onQuery({ src, name: q.name, qtype: q.qtype, blocked: false, rcode: a.rcode, ips: a.ips, ttl: a.ttl });
      return reply;
    } catch {
      stats.failures++;
      onQuery({ src, name: q.name, qtype: q.qtype, blocked: false, rcode: RCODE.SERVFAIL, ips: [], ttl: 0 });
      return errorReply(msg, RCODE.SERVFAIL);
    }
  }

  function listenUdp(address) {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: address.includes(':') ? 'udp6' : 'udp4' });
      const onError = (err) => { sock.close(); reject(err); };
      sock.once('error', onError);
      sock.bind({ address, port, exclusive: true }, () => {
        sock.off('error', onError);
        sock.on('error', (err) => log.warn(`DNS on ${address}: ${err.message}`));
        sock.on('message', (msg, rinfo) => {
          if (msg.length < 12 || msg.length > 4096) return;
          if (inflight >= MAX_INFLIGHT) { stats.dropped++; return; }
          inflight++;
          answer(msg, rinfo.address, 'udp')
            .then((reply) => { if (reply) sock.send(reply, rinfo.port, rinfo.address); })
            .catch(() => {})
            .finally(() => { inflight--; });
        });
        resolve(sock);
      });
    });
  }

  function listenTcp(address) {
    return new Promise((resolve, reject) => {
      const srv = net.createServer((conn) => {
        if (tcpConns >= MAX_TCP_CONNS) { conn.destroy(); return; }
        tcpConns++;
        conn.on('close', () => { tcpConns--; });
        conn.setTimeout(TCP_IDLE_MS, () => conn.destroy());
        conn.on('error', () => {});
        let buf = Buffer.alloc(0);
        conn.on('data', (d) => {
          buf = Buffer.concat([buf, d]);
          if (buf.length > 70_000) { conn.destroy(); return; }
          while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) {
            const msg = buf.subarray(2, 2 + buf.readUInt16BE(0));
            buf = buf.subarray(2 + msg.length);
            if (msg.length < 12) { conn.destroy(); return; }
            answer(msg, conn.remoteAddress, 'tcp').then((reply) => {
              if (!reply || conn.destroyed) return;
              const len = Buffer.alloc(2);
              len.writeUInt16BE(reply.length);
              conn.write(Buffer.concat([len, reply]));
            }).catch(() => {});
          }
        });
      });
      const onError = (err) => { srv.close(); reject(err); };
      srv.once('error', onError);
      srv.listen({ host: address, port, exclusive: true }, () => {
        srv.off('error', onError);
        srv.on('error', (err) => log.warn(`DNS (TCP) on ${address}: ${err.message}`));
        resolve(srv);
      });
    });
  }

  async function bind(address) {
    let udp = null;
    try {
      udp = await listenUdp(address);
      const tcp = await listenTcp(address);
      return { udp, tcp, ok: true, error: null };
    } catch (err) {
      if (udp) udp.close();
      const why = err.code === 'EADDRINUSE' ? `port ${port} is used by another program`
        : err.code === 'EADDRNOTAVAIL' ? 'the interface is not up yet' : err.message;
      return { udp: null, tcp: null, ok: false, error: why };
    }
  }

  function unbind(b) {
    try { b.udp?.close(); } catch { /* already closed */ }
    try { b.tcp?.close(); } catch { /* already closed */ }
  }

  return {
    /** Listen on exactly these addresses (retries the ones that failed before). */
    async setAddresses(addresses) {
      const want = new Set(addresses);
      for (const [addr, b] of bound) {
        if (!want.has(addr)) { unbind(b); bound.delete(addr); }
      }
      for (const addr of want) {
        const b = bound.get(addr);
        if (b && b.ok) continue;
        const next = await bind(addr);
        if (!next.ok && (!b || b.error !== next.error)) log.warn(`DNS server cannot listen on ${addr}:${port}: ${next.error}`);
        if (next.ok && b && !b.ok) log.info(`DNS server listening on ${addr}:${port}`);
        bound.set(addr, next);
      }
    },
    /** Addresses we answer on right now (only these may receive redirected traffic). */
    listening: () => [...bound].filter(([, b]) => b.ok).map(([a]) => a),
    errors: () => Object.fromEntries([...bound].filter(([, b]) => !b.ok).map(([a, b]) => [a, b.error])),
    stats: () => ({ ...stats }),
    close() {
      for (const b of bound.values()) unbind(b);
      bound.clear();
    },
  };
}

module.exports = {
  createDnsServer, parseQuery, parseAnswers, errorReply, blockedReply, readName, baseDomain, loggable,
  isEncryptedDnsName, canonicalIp, ENCRYPTED_DNS_NAMES, QTYPES, RCODE,
};
