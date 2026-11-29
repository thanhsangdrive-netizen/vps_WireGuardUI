'use strict';

// Kernel side of monitoring and blocking: redirect clients' DNS to our DNS server, block encrypted
// DNS so lookups stay visible, block addresses and ports chosen by an admin, and turn on
// per-connection byte counters for the connection log. Each rule set lives in its own chain that
// is rewritten whole, so re-running is always safe.

const fsp = require('node:fs/promises');

const DNS_CHAIN = 'WGUI-DNS'; // nat PREROUTING: DNAT port 53 from the tunnel to our server
const DNS_IN_CHAIN = 'WGUI-DNS-IN'; // filter INPUT: let that redirected traffic in (ufw drops it otherwise)
const DOH_CHAIN = 'WGUI-DOH'; // filter FORWARD: reject DNS over TLS/HTTPS/QUIC to well-known resolvers
const { BLOCK_CHAIN } = require('./blocking'); // filter FORWARD: an admin's address and port rules

// Public resolvers that also answer DNS over HTTPS/QUIC on port 443. Browsers "upgrade" to them
// automatically when the system DNS is one of them; rejecting the connection makes them fall back.
const ENCRYPTED_DNS_V4 = [
  '8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1', '1.1.1.2', '1.0.0.2', '1.1.1.3', '1.0.0.3',
  '9.9.9.9', '149.112.112.112', '9.9.9.10', '149.112.112.10', '9.9.9.11', '149.112.112.11',
  '208.67.222.222', '208.67.220.220', '94.140.14.14', '94.140.15.15', '94.140.14.140', '94.140.14.141',
  '185.228.168.9', '185.228.169.9', '185.228.168.168', '194.242.2.2', '194.242.2.3', '76.76.2.0', '76.76.10.0',
  '45.90.28.0/24', '45.90.30.0/24', '104.16.248.249', '104.16.249.249', '162.159.61.4', '172.64.41.4',
  '162.159.36.1', '162.159.46.1', '223.5.5.5', '223.6.6.6', '1.12.12.12', '120.53.53.53',
  '185.222.222.222', '45.11.45.11', '101.101.101.101', '193.110.81.0', '185.253.5.0',
];
const ENCRYPTED_DNS_V6 = [
  '2001:4860:4860::8888', '2001:4860:4860::8844', '2606:4700:4700::1111', '2606:4700:4700::1001',
  '2606:4700:4700::1112', '2606:4700:4700::1002', '2620:fe::fe', '2620:fe::9', '2620:fe::10', '2620:fe::11',
  '2620:119:35::35', '2620:119:53::53', '2a10:50c0::ad1:ff', '2a10:50c0::ad2:ff', '2a07:a8c0::/32', '2a07:a8c1::/32',
  '2a07:e340::2', '2a07:e340::3',
];

/** Rules, as iptables-restore lines, for our chains. Pure, so it is unit-tested. */
function monitorRules({ redirect = [], blockEncrypted = [], block = null } = {}, family = 4) {
  const v6 = family === 6;
  const nat = [];
  const input = [];
  for (const r of redirect) {
    const to = v6 ? r.v6 : r.v4;
    if (!to) continue;
    const dest = v6 ? `[${to}]:${r.port}` : `${to}:${r.port}`;
    for (const p of ['udp', 'tcp']) {
      nat.push(`-A ${DNS_CHAIN} -i ${r.iface} -p ${p} --dport 53 -j DNAT --to-destination ${dest}`);
      input.push(`-A ${DNS_IN_CHAIN} -i ${r.iface} -d ${to} -p ${p} --dport ${r.port} -j ACCEPT`);
    }
  }
  const doh = [];
  if (blockEncrypted.length) {
    // DNS over TLS / QUIC
    doh.push(`-A ${DOH_CHAIN} -p tcp --dport 853 -j REJECT --reject-with tcp-reset`);
    doh.push(`-A ${DOH_CHAIN} -p udp --dport 853 -j REJECT`);
    for (const ipaddr of v6 ? ENCRYPTED_DNS_V6 : ENCRYPTED_DNS_V4) {
      doh.push(`-A ${DOH_CHAIN} -d ${ipaddr} -p tcp --dport 443 -j REJECT --reject-with tcp-reset`);
      doh.push(`-A ${DOH_CHAIN} -d ${ipaddr} -p udp --dport 443 -j REJECT`);
    }
  }
  const blocks = ((v6 ? block?.v6 : block?.v4) || []).map((r) => `-A ${BLOCK_CHAIN} ${r}`);
  return {
    nat: ['*nat', `:${DNS_CHAIN} - [0:0]`, ...nat, 'COMMIT', ''].join('\n'),
    filter: ['*filter', `:${DNS_IN_CHAIN} - [0:0]`, `:${DOH_CHAIN} - [0:0]`, `:${BLOCK_CHAIN} - [0:0]`, ...input, ...doh, ...blocks, 'COMMIT', ''].join('\n'),
  };
}

/** The jumps into our chains, per parent chain, as `iptables -S` prints them (without "-A PARENT"). */
function monitorJumps({ redirect = [], blockEncrypted = [], block = null } = {}) {
  const forward = [];
  for (const iface of new Set([...blockEncrypted, ...redirect.map((r) => r.iface)])) forward.push(`-i ${iface} -j ${DOH_CHAIN}`);
  for (const iface of new Set(block?.ifaces || [])) forward.push(`-i ${iface} -j ${BLOCK_CHAIN}`);
  return [
    { table: 'nat', parent: 'PREROUTING', ours: [DNS_CHAIN], wanted: [`-j ${DNS_CHAIN}`] },
    { table: '', parent: 'INPUT', ours: [DNS_IN_CHAIN], wanted: [`-j ${DNS_IN_CHAIN}`] },
    { table: '', parent: 'FORWARD', ours: [DOH_CHAIN, BLOCK_CHAIN], wanted: forward },
  ];
}

/**
 * `iptables -S PARENT` -> the commands that put our jumps first in that chain, exactly once, and
 * drop our jumps that are no longer wanted. Empty when everything is in place already.
 * They must come first: wg-quick inserts its own ACCEPT rules at the top whenever an interface
 * (re)starts, and traffic accepted there would never reach our chains.
 */
function jumpFixes(listing, { parent, ours, wanted }) {
  const prefix = `-A ${parent} `;
  const lines = String(listing).split('\n').map((l) => l.trim()).filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
  const isOurs = (l) => ours.some((c) => l.endsWith(` -j ${c}`) || l === `-j ${c}`);
  const top = lines.slice(0, wanted.length);
  const inPlace = top.length === wanted.length && wanted.every((w) => top.includes(w))
    && lines.filter(isOurs).length === wanted.length;
  if (inPlace) return [];
  const fixes = lines.filter(isOurs).map((l) => ['-D', parent, ...l.split(/\s+/)]);
  for (const w of [...wanted].reverse()) fixes.push(['-I', parent, '1', ...w.split(/\s+/)]);
  return fixes;
}

function createMonitorNet({ run, log }) {
  return {
    /**
     * redirect: [{ iface, v4, v6, port }] for interfaces whose DNS server is listening.
     * blockEncrypted: interface names to block encrypted DNS on ([] = off).
     * block: { ifaces, v4, v6 } address rules from blocking.js (null = none).
     * Safe to call again at any time: it also puts our jumps back on top if something moved them.
     */
    async sync({ redirect = [], blockEncrypted = [], block = null }) {
      const spec = { redirect, blockEncrypted, block };
      for (const [bin, restore, fam] of [['iptables', 'iptables-restore', 4], ['ip6tables', 'ip6tables-restore', 6]]) {
        try {
          for (const [table, chain] of [['nat', DNS_CHAIN], ['', DNS_IN_CHAIN], ['', DOH_CHAIN], ['', BLOCK_CHAIN]]) {
            await run(bin, ['-w', ...(table ? ['-t', table] : []), '-N', chain]).catch(() => {}); // exists already
          }
          // Fill the chains first, then make sure traffic is sent to them
          const rules = monitorRules(spec, fam);
          await run(restore, ['-w', '--noflush'], { input: rules.nat });
          await run(restore, ['-w', '--noflush'], { input: rules.filter });
          for (const j of monitorJumps(spec)) {
            const t = j.table ? ['-t', j.table] : [];
            const fixes = jumpFixes(await run(bin, ['-w', ...t, '-S', j.parent]), j);
            for (const args of fixes) {
              await run(bin, ['-w', ...t, ...args]).catch((err) => { if (args[0] !== '-D') throw err; });
            }
          }
        } catch (err) {
          // Without IPv4 rules DNS would not reach us: report it. IPv6 may simply be missing.
          if (fam === 4) throw new Error(`Monitoring firewall rules could not be applied: ${err.message}`);
          if (redirect.some((r) => r.v6) || block?.v6?.length) log.warn(`IPv6 monitoring rules: ${err.message}`);
        }
      }
    },

    /** Byte counters per connection (needed for the connection log) and start timestamps. */
    async enableAccounting() {
      for (const key of ['nf_conntrack_acct', 'nf_conntrack_timestamp']) {
        try {
          await fsp.writeFile(`/proc/sys/net/netfilter/${key}`, '1\n');
        } catch (err) {
          log.warn(`Could not turn on ${key}: ${err.message}`);
        }
      }
    },
  };
}

/** Stand-in used in mock and demo mode: records what would have been applied. */
function createMockMonitorNet() {
  const calls = [];
  return {
    calls,
    async sync(spec) { calls.push(['sync', JSON.parse(JSON.stringify(spec))]); },
    async enableAccounting() { calls.push(['accounting']); },
  };
}

module.exports = {
  createMonitorNet, createMockMonitorNet, monitorRules, monitorJumps, jumpFixes,
  ENCRYPTED_DNS_V4, ENCRYPTED_DNS_V6, DNS_CHAIN, DNS_IN_CHAIN, DOH_CHAIN, BLOCK_CHAIN,
};
