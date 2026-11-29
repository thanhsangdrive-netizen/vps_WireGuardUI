'use strict';

// Monitoring: which domains each client looks up (through our DNS server), which addresses and
// ports it connects to (from conntrack), and every public IP a session came from (collector.js).
// Off until an admin turns it on; each client can be left out.
// Also enforces blocking rules (blocking.js): domains in the DNS server, addresses and ports in the
// firewall. Blocking works whether monitoring is on or off, and for clients left out of it.

const fs = require('node:fs');
const ip = require('./ip');
const { splitList } = require('./wireguard');
const { createDnsServer, baseDomain, loggable, canonicalIp } = require('./dns');
const { createFlowWatcher } = require('./flows');
const { compilePolicy, addressRules } = require('./blocking');
const { HttpError } = require('./http');
const { HOUR } = require('./store');

const DEFAULTS = {
  enabled: false,
  dns: true, // log domains
  flows: true, // log connections (address, port, bytes)
  forceDns: true, // redirect every DNS query from the tunnel to our server
  blockEncryptedDns: true, // so browsers and phones fall back to plain, visible DNS
  retentionDays: 30,
  notice: true, // tell people on their share page that the connection is monitored
  noticeText: '',
};
const BOOL_FIELDS = ['enabled', 'dns', 'flows', 'forceDns', 'blockEncryptedDns', 'notice'];
const NAME_TTL_MS = 12 * HOUR; // how long an answer links an address to a domain for the connection log
const RESYNC_MS = 60_000; // re-apply firewall rules this often, in case something moved or flushed them
const MAX_NAMES = 200_000;

const isIp = (s) => ip.parseIPv4(s) !== null || ip.parseIPv6(s) !== null;

/** Resolvers this machine uses itself (fallback upstream). */
function systemResolvers() {
  try {
    return fs.readFileSync('/etc/resolv.conf', 'utf8').split('\n')
      .map((l) => /^\s*nameserver\s+(\S+)/.exec(l)?.[1]).filter((s) => s && isIp(s));
  } catch {
    return [];
  }
}

function createMonitor({
  config, store, vpn, net, log,
  dnsPort = 53, upstreamPort = 53, spawn,
  bindAddresses = null, // tests: () => ['127.0.0.1']
  mapSource = (a) => a, // tests: map the source address of a query/flow to a client address
  reconcileMs = 15_000, flushMs = 60_000,
}) {
  let cur = { ...DEFAULTS, ...(store.getSetting('monitoring', {}) || {}) };
  let index = { byIp: new Map(), routed: [], subnets: [], own: new Set(), ifaces: [], policy: compilePolicy([]), block: { v4: [], v6: [] } };
  let dns = null;
  let flows = null;
  let accountingOn = false;
  let lastNetKey = '[]';
  let lastNetSync = 0;
  let lastBlock = null;
  let netError = null;
  let reconciling = null;
  let timers = [];
  const fallbackUpstream = (() => {
    const list = systemResolvers();
    return list.length ? list : ['1.1.1.1', '1.0.0.1'];
  })();

  const dnsPending = new Map();
  const flowPending = new Map();
  const names = new Map(); // `${clientId}|${ip}` -> { name, exp }
  const globalNames = new Map(); // ip -> { name, exp }
  const counters = { dnsLogged: 0, flowsLogged: 0 };
  const hits = new Map(); // rule id -> { n, last }: blocked lookups not saved yet

  // --------------------------------------------------------- who is who
  function rebuild() {
    const ifaces = vpn.ifaces();
    const byId = new Map(ifaces.map((s) => [s.id, s]));
    const own = new Set(ifaces.flatMap((s) => [s.address, s.address6]).filter(Boolean).map((a) => canonicalIp(ip.stripPrefix(a))));
    const upstreamOf = (c, s) => {
      const list = splitList(c.dns || s?.dns).filter(isIp).map(canonicalIp).filter((a) => !own.has(a));
      return list.length ? list : fallbackUpstream.filter((a) => !own.has(a));
    };
    const byIp = new Map();
    const routed = [];
    const clients = store.listClients();
    for (const c of clients) {
      const info = { id: c.id, groupId: c.group_id || null, monitor: !!c.monitor, upstream: upstreamOf(c, byId.get(c.interface_id)) };
      for (const a of [c.address, c.address6]) if (a) byIp.set(canonicalIp(ip.stripPrefix(a)), info);
      for (const cidr of splitList(c.routed_ips)) {
        const n = ip.canonicalCidr(cidr);
        if (n) routed.push({ cidr: n, info });
      }
    }
    const subnets = ifaces.flatMap((s) => [s.address, s.address6]).filter(Boolean).map(ip.networkCidr).filter(Boolean);
    const rules = store.listBlockRules();
    index = {
      byIp, routed, subnets, own, ifaces, defaultUpstream: fallbackUpstream.filter((a) => !own.has(a)),
      policy: compilePolicy(rules), block: addressRules(rules, clients),
    };
    lastRebuild = Date.now();
  }

  const hostCidr = (a) => `${a}/${a.includes(':') ? 128 : 32}`;
  let lastRebuild = 0;
  function lookup(a) {
    const hit = index.byIp.get(a);
    if (hit) return hit;
    for (const r of index.routed) {
      try { if (ip.cidrContains(r.cidr, hostCidr(a))) return r.info; } catch { /* other family */ }
    }
    return null;
  }
  function clientFor(source) {
    const a = canonicalIp(mapSource(source));
    const hit = lookup(a);
    if (hit) return hit;
    // A client created since the last refresh: look again, at most every 2 seconds
    if (insideVpn(source) && Date.now() - lastRebuild > 2000) {
      rebuild();
      return lookup(a);
    }
    return null;
  }
  function insideVpn(source) {
    const a = canonicalIp(mapSource(source));
    return index.subnets.some((n) => { try { return ip.cidrContains(n, hostCidr(a)); } catch { return false; } });
  }

  // ------------------------------------------------------------- recording
  const now = () => Date.now();

  function remember(clientId, name, ips) {
    const exp = now() + NAME_TTL_MS;
    for (const a of ips) {
      const k = `${clientId}|${a}`;
      names.delete(k);
      names.set(k, { name, exp });
      globalNames.delete(a);
      globalNames.set(a, { name, exp });
    }
    for (const m of [names, globalNames]) {
      if (m.size <= MAX_NAMES) continue;
      let drop = Math.ceil(m.size * 0.1);
      for (const k of m.keys()) { m.delete(k); if (--drop <= 0) break; }
    }
  }

  /** The domain a client looked up that answered with this address (for the connection log). */
  function domainFor(clientId, address) {
    const t = now();
    const hit = names.get(`${clientId}|${address}`) || globalNames.get(address);
    return hit && hit.exp > t ? hit.name : null;
  }

  function onQuery(q) {
    if (q.rule) {
      const h = hits.get(q.rule);
      if (h) { h.n++; h.last = now(); } else hits.set(q.rule, { n: 1, last: now() });
    }
    if (!cur.enabled) return; // the DNS server also runs for blocking alone
    const who = clientFor(q.src);
    if (!who || !who.monitor) return;
    if (q.ips.length) remember(who.id, q.name, q.ips);
    if (!cur.dns || !loggable(q.name, q.qtype)) return;
    const t = now();
    const hour = Math.floor(t / HOUR) * HOUR;
    const key = `${who.id}|${hour}|${q.name}`;
    const e = dnsPending.get(key);
    if (e) { e.queries++; e.blocked += q.blocked ? 1 : 0; e.last = t; } else {
      dnsPending.set(key, { clientId: who.id, hour, domain: q.name, base: baseDomain(q.name), queries: 1, blocked: q.blocked ? 1 : 0, first: t, last: t });
    }
  }

  function onFlow(f) {
    if (!cur.enabled || !cur.flows) return;
    const who = clientFor(f.src);
    if (!who || !who.monitor) return;
    if ((f.proto === 'udp' || f.proto === 'tcp') && f.dport === 53) return; // in the DNS log already
    const end = f.ts || now();
    const hour = Math.floor(end / HOUR) * HOUR;
    const key = `${who.id}|${hour}|${f.proto}|${f.dst}|${f.dport}`;
    const e = flowPending.get(key);
    const start = f.duration ? end - f.duration : end;
    if (e) {
      e.conns++; e.up += f.up; e.down += f.down;
      e.first = Math.min(e.first, start); e.last = Math.max(e.last, end);
      e.domain = e.domain || domainFor(who.id, f.dst);
    } else {
      flowPending.set(key, {
        clientId: who.id, hour, proto: f.proto, dst: f.dst, port: f.dport, domain: domainFor(who.id, f.dst),
        conns: 1, up: f.up, down: f.down, first: start, last: end,
      });
    }
  }

  function flush() {
    const d = [...dnsPending.values()];
    const f = [...flowPending.values()];
    const h = new Map(hits);
    dnsPending.clear();
    flowPending.clear();
    hits.clear();
    try {
      if (h.size) store.addBlockHits(h);
      if (d.length) store.addDnsLog(d);
      if (f.length) store.addFlowLog(f);
      counters.dnsLogged += d.reduce((n, e) => n + e.queries, 0);
      counters.flowsLogged += f.reduce((n, e) => n + e.conns, 0);
    } catch (err) {
      log.warn(`Saving the monitoring log failed: ${err.message}`);
    }
  }

  // --------------------------------------------------------------- running
  const ownAddresses = () => (bindAddresses ? bindAddresses() : [...index.own]);

  async function reconcileNow() {
    cur = { ...DEFAULTS, ...(store.getSetting('monitoring', {}) || {}) };
    rebuild();
    const live = !config.mock;
    // The DNS server logs sites when monitoring is on, and answers for blocked domains in any case
    const wantDns = live && ((cur.enabled && cur.dns) || index.policy.domainRules > 0);
    const wantFlows = cur.enabled && cur.flows && live;

    if (wantDns) {
      dns = dns || createDnsServer({
        log, port: dnsPort, upstreamPort, onQuery,
        blockEncrypted: () => cur.blockEncryptedDns, // the server only runs for monitoring or blocking
        route: (src) => {
          const who = clientFor(src);
          if (who) return { upstream: who.upstream, filter: (name) => index.policy.decide(who, name) };
          // A device we cannot place yet (just added): only the rules for everyone apply
          return insideVpn(src) ? { upstream: index.defaultUpstream, filter: (name) => index.policy.decide(null, name) } : null;
        },
      });
      await dns.setAddresses(ownAddresses());
    } else if (dns) {
      dns.close();
      dns = null;
    }

    if (wantFlows) {
      if (!accountingOn) { await net.enableAccounting(); accountingOn = true; }
      flows = flows || createFlowWatcher({ log, onFlow, spawn });
      flows.start();
    } else if (flows) {
      flows.stop();
      flows = null;
    }

    // Redirect DNS only to addresses we really answer on: a redirect to a dead port breaks the internet
    const listening = new Set(dns ? dns.listening() : []);
    const redirect = wantDns && cur.forceDns ? index.ifaces.map((s) => {
      const v4 = canonicalIp(ip.stripPrefix(s.address));
      const v6 = s.address6 ? canonicalIp(ip.stripPrefix(s.address6)) : null;
      return { iface: s.iface, v4: listening.has(v4) ? v4 : null, v6: v6 && listening.has(v6) ? v6 : null, port: dnsPort };
    }).filter((r) => r.v4 || r.v6) : [];
    const blockEncrypted = wantDns && cur.blockEncryptedDns ? index.ifaces.map((s) => s.iface) : [];
    const block = index.block.v4.length || index.block.v6.length
      ? { ifaces: index.ifaces.map((s) => s.iface), v4: index.block.v4, v6: index.block.v6 } : null;
    const key = JSON.stringify({ redirect, blockEncrypted, block });
    const idle = !redirect.length && !blockEncrypted.length && !block;
    if (key !== lastNetKey || (!idle && Date.now() - lastNetSync > RESYNC_MS)) {
      try {
        await net.sync({ redirect, blockEncrypted, block });
        lastNetKey = key;
        lastBlock = block;
        netError = null;
      } catch (err) {
        netError = err.message;
        log.warn(err.message);
      }
      lastNetSync = Date.now();
    }
  }

  /** Bring sockets, conntrack and firewall rules in line with the settings and interfaces. */
  function reconcile() {
    if (!reconciling) {
      reconciling = reconcileNow()
        .catch((err) => { log.warn(`Monitoring: ${err.message}`); })
        .finally(() => { reconciling = null; });
    }
    return reconciling;
  }

  function state() {
    const d = dns ? { listening: dns.listening(), errors: dns.errors(), ...dns.stats() } : null;
    return {
      settings: { ...cur },
      simulated: !!config.mock,
      dns: d,
      flows: flows ? flows.status() : null,
      firewallError: netError,
      logged: { ...counters },
      storage: store.monitorStorage(),
      blocking: {
        domainRules: index.policy.domainRules,
        addressRules: index.block.v4.length + index.block.v6.length,
        dns: !!dns && dns.listening().length > 0,
      },
    };
  }

  function update(input, actor) {
    const next = { ...cur };
    for (const k of BOOL_FIELDS) if (k in input) next[k] = !!input[k];
    if ('retentionDays' in input) {
      const v = Number(input.retentionDays);
      if (!Number.isInteger(v) || v < 1 || v > 3650) throw new HttpError(400, 'Keep the log between 1 and 3650 days', { field: 'retentionDays' });
      next.retentionDays = v;
    }
    if ('noticeText' in input) next.noticeText = String(input.noticeText || '').trim().slice(0, 1000);
    store.setSetting('monitoring', next);
    const msg = next.enabled !== cur.enabled
      ? (next.enabled ? 'Monitoring turned on' : 'Monitoring turned off')
      : 'Monitoring settings changed';
    store.addEvent('monitor.settings', msg, { actor });
    cur = next;
    return reconcile().then(state);
  }

  return {
    start() {
      reconcile();
      timers = [setInterval(reconcile, reconcileMs), setInterval(flush, flushMs)];
      for (const t of timers) t.unref?.();
    },
    async stop() {
      for (const t of timers) clearInterval(t);
      timers = [];
      flush();
      if (dns) { dns.close(); dns = null; }
      if (flows) { flows.stop(); flows = null; }
      // Leave DNS working when the app is not running: drop the redirect. Address blocks stay.
      if (lastNetKey !== '[]' && lastNetKey !== JSON.stringify({ redirect: [], blockEncrypted: [], block: lastBlock })) {
        await net.sync({ redirect: [], blockEncrypted: [], block: lastBlock }).catch(() => {});
      }
      lastNetKey = '[]';
    },
    reconcile,
    flush,
    update,
    state,
    settings: () => ({ ...cur }),
    domainFor,
    /** What people are told on their share page, or null. */
    notice() {
      if (!cur.enabled || !cur.notice || (!cur.dns && !cur.flows)) return null;
      return { domains: !!cur.dns, connections: !!cur.flows, retentionDays: cur.retentionDays, text: cur.noticeText || '' };
    },
    // exposed for tests
    _onFlow: onFlow,
    _onQuery: onQuery,
  };
}

module.exports = { createMonitor, MONITOR_DEFAULTS: DEFAULTS };
