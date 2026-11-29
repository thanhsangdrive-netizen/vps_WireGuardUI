'use strict';

// Per-client firewall: a client with rules may only reach the destinations listed.
//
// One entry per line or comma:
//   192.168.1.0/24          the whole network, any protocol
//   192.168.1.10:443        TCP and UDP port 443 on one host
//   192.168.1.10:443/tcp    TCP only
//   10.0.0.5:8000-8100/udp  a port range
//   192.168.1.1/icmp        ping
//   any:443/tcp             port 443 anywhere (the internet included)
//   [fd00::5]:22/tcp        IPv6 needs [brackets] when a port is given
//
// Rules live in a chain per interface (WGUI-wg0) that FORWARD and INPUT jump to for
// traffic coming out of the tunnel. Allowed traffic RETURNs to the normal rules
// (metadata block, isolation, NAT still apply); anything else from a restricted
// client is dropped. Replies to connections the client did not start always pass.

const ip = require('./ip');

const PROTOS = new Set(['tcp', 'udp', 'icmp']);
const chainName = (iface) => `WGUI-${iface}`;

function fail(entry, why) {
  const err = new Error(`"${entry}": ${why}`);
  err.firewallEntry = entry;
  throw err;
}

function parsePorts(entry, text) {
  const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(text);
  if (!m) fail(entry, 'ports must be a number like 443 or a range like 8000-8100');
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  if (a < 1 || b > 65535 || a > b) fail(entry, 'ports must be between 1 and 65535');
  return a === b ? String(a) : `${a}:${b}`;
}

function parseDest(entry, text) {
  if (text === 'any' || text === '*') return { cidr: null, family: null };
  const withPrefix = text.includes('/') ? text : `${text}/${text.includes(':') ? 128 : 32}`;
  const c = ip.parseCidr(withPrefix);
  if (!c) fail(entry, 'not an IP address or network');
  return { cidr: ip.canonicalCidr(withPrefix), family: c.version };
}

/** One rule entry -> { cidr|null, family: 4|6|null, proto: tcp|udp|icmp|null, ports: '443'|'8000:8100'|null }. */
function parseEntry(raw) {
  const entry = String(raw).trim();
  let rest = entry.toLowerCase();
  let proto = null;
  const pm = /\/(tcp|udp|icmp)$/.exec(rest);
  if (pm) {
    proto = pm[1];
    rest = rest.slice(0, -pm[0].length);
  }
  let dest = rest;
  let ports = null;
  const bracket = /^\[([0-9a-f:.]+(?:\/\d{1,3})?)\]:(.+)$/.exec(rest);
  if (bracket) {
    dest = bracket[1];
    ports = parsePorts(entry, bracket[2]);
  } else if (!rest.includes('::') && (rest.match(/:/g) || []).length === 1) {
    // IPv4 or "any" with a port
    const i = rest.lastIndexOf(':');
    dest = rest.slice(0, i);
    ports = parsePorts(entry, rest.slice(i + 1));
  }
  if (!dest) fail(entry, 'missing destination');
  const d = parseDest(entry, dest);
  if (ports && proto === 'icmp') fail(entry, 'ICMP has no ports');
  if (proto && !PROTOS.has(proto)) fail(entry, 'protocol must be tcp, udp or icmp');
  if (!d.cidr && !ports && !proto) fail(entry, '"any" needs a port or protocol, e.g. any:443/tcp (leave the list empty to allow everything)');
  return { cidr: d.cidr, family: d.family, proto, ports };
}

/** Entry back to its canonical text form. */
function formatEntry(e) {
  let dest = e.cidr === null ? 'any' : e.cidr.replace(e.family === 6 ? /\/128$/ : /\/32$/, '');
  if (e.ports && e.family === 6) dest = `[${dest}]`;
  return `${dest}${e.ports ? `:${e.ports.replace(':', '-')}` : ''}${e.proto ? `/${e.proto}` : ''}`;
}

/** User text -> canonical "a, b, c" (or null when empty). Throws a readable error on bad entries. */
function normalizeRules(text) {
  const items = String(text || '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  if (!items.length) return null;
  if (items.length > 200) throw new Error('At most 200 rules per client');
  const out = [...new Set(items.map((x) => formatEntry(parseEntry(x))))];
  return out.join(', ');
}

const parseRules = (text) => String(text || '').split(/,\s*/).map((s) => s.trim()).filter(Boolean).map(parseEntry);

/**
 * iptables arguments (without the chain) for every restricted client of an interface.
 * `dns(c)` returns the DNS servers the client uses: those stay reachable on port 53.
 */
function clientRules(clients, { dns = () => [] } = {}) {
  const v4 = ['-m conntrack --ctstate RELATED,ESTABLISHED -j RETURN'];
  const v6 = ['-m conntrack --ctstate RELATED,ESTABLISHED -j RETURN'];
  let restricted = 0;
  for (const c of clients) {
    if (!c.enabled || !c.firewall) continue;
    let rules;
    try { rules = parseRules(c.firewall); } catch { rules = []; } // stored rules were validated; never fail open
    restricted++;
    const src4 = ip.stripPrefix(c.address);
    const src6 = c.address6 ? ip.stripPrefix(c.address6) : null;
    const dnsRules = dns(c).map((d) => ({ cidr: `${d}/${d.includes(':') ? 128 : 32}`, family: d.includes(':') ? 6 : 4, proto: null, ports: '53' }));
    for (const r of [...dnsRules, ...rules]) {
      for (const fam of r.family ? [r.family] : [4, 6]) {
        const src = fam === 4 ? src4 : src6;
        if (!src) continue;
        const list = fam === 4 ? v4 : v6;
        const d = r.cidr ? ` -d ${r.cidr}` : '';
        const protos = r.proto ? [r.proto] : r.ports ? ['tcp', 'udp'] : [null];
        for (const p of protos) {
          const proto = p === 'icmp' && fam === 6 ? 'ipv6-icmp' : p;
          list.push(`-s ${src}${d}${proto ? ` -p ${proto}` : ''}${r.ports ? ` --dport ${r.ports}` : ''} -j RETURN`);
        }
      }
    }
    v4.push(`-s ${src4} -j DROP`);
    if (src6) v6.push(`-s ${src6} -j DROP`);
  }
  return { v4: restricted ? v4 : [], v6: restricted ? v6 : [], restricted };
}

module.exports = { parseEntry, formatEntry, normalizeRules, parseRules, clientRules, chainName };
