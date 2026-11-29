'use strict';

// Blocking: rules that keep clients away from a website (by its domain name, answered by our DNS
// server) or from an address and port (in the firewall). A rule applies to every client, to a
// group or to one client, and either blocks or lets through: "allow" makes an exception to a
// wider block, for example everyone is blocked from youtube.com except the Marketing group.
//
// Which rule decides: the narrowest scope with a matching rule (the client, then its group, then
// everyone). Within one scope the most specific entry wins (mail.google.com over google.com, a
// single host over a network), and on the same entry an allow beats a block.

const { domainToASCII } = require('node:url');
const ip = require('./ip');
const { parseEntry, formatEntry } = require('./firewall');
const { peerAllowedIps } = require('./wireguard');
const { HttpError } = require('./http');

const SCOPES = ['all', 'group', 'client'];
const ACTIONS = ['block', 'allow'];
const MAX_RULES = 5000;
const MAX_PER_REQUEST = 500;
const BLOCK_CHAIN = 'WGUI-BLOCK'; // filter FORWARD, per tunnel interface

/**
 * "https://www.Example.com/page" -> "example.com". A bare top-level domain needs a dot in front
 * ("*.xyz" or ".xyz") so a typo like "facebook" is not taken as a rule. Null when not a name.
 */
function normalizeDomain(raw) {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // scheme
  s = s.replace(/[/?#].*$/, ''); // path and query
  s = s.replace(/^[^@]*@/, ''); // user:password@
  s = s.replace(/:\d{1,5}$/, ''); // port
  const wildcard = /^(\*\.|\.)/.test(s);
  s = s.replace(/^\*\./, '').replace(/^\.+/, '').replace(/\.+$/, '');
  if (!s || s.length > 253) return null;
  const ascii = domainToASCII(s);
  if (!ascii || ip.parseIPv4(ascii) !== null) return null;
  const labels = ascii.split('.');
  if (labels.some((l) => !/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(l))) return null;
  if (labels.length === 1 && !wildcard) return null;
  // www.example.com means the site: block example.com and everything under it
  if (labels.length > 2 && labels[0] === 'www') labels.shift();
  return labels.join('.');
}

/** One line typed by an admin -> { kind: 'domain'|'address', value } (canonical). Throws a readable error. */
function parseBlockValue(raw) {
  const text = String(raw || '').trim();
  if (/^(any|\*)$/i.test(text)) throw new Error(`"${text}" needs a port, e.g. any:25/tcp`);
  try {
    return { kind: 'address', value: formatEntry(parseEntry(text)) };
  } catch (addressError) {
    const name = normalizeDomain(text);
    if (name) return { kind: 'domain', value: name };
    const looksLikeAddress = /^[\d[]|^(any|\*)[:/]|^[0-9a-f]*:[0-9a-f:]*(\/\d+)?$/i.test(text);
    if (looksLikeAddress) throw addressError;
    if (/^[a-z0-9-]+$/i.test(text)) throw new Error(`"${text}" is missing its ending, e.g. ${text.toLowerCase()}.com`);
    throw new Error(`"${text}" is not a website, IP address or port`);
  }
}

/** API body -> { scope, targetId, action, note, items: [{ kind, value }] }. */
function parseRuleInput(body, { store }) {
  const b = body || {};
  const scope = SCOPES.includes(b.scope) ? b.scope : null;
  if (!scope) throw new HttpError(400, 'Choose who the rule applies to', { field: 'scope' });
  let targetId = 0;
  if (scope === 'group') {
    const g = store.getGroup(b.targetId);
    if (!g) throw new HttpError(404, 'Group not found', { field: 'scope' });
    targetId = g.id;
  } else if (scope === 'client') {
    const c = store.getClient(b.targetId);
    if (!c) throw new HttpError(404, 'Client not found', { field: 'scope' });
    targetId = c.id;
  }
  const action = b.action === undefined ? 'block' : ACTIONS.includes(b.action) ? b.action : null;
  if (!action) throw new HttpError(400, 'The action must be block or allow', { field: 'action' });
  const lines = (Array.isArray(b.values) ? b.values.map(String) : String(b.values ?? b.value ?? '').split(/[\n,;\s]+/))
    .map((s) => s.trim()).filter(Boolean);
  if (!lines.length) throw new HttpError(400, 'Enter at least one website, address or port', { field: 'values' });
  if (lines.length > MAX_PER_REQUEST) throw new HttpError(400, `At most ${MAX_PER_REQUEST} entries at a time`, { field: 'values' });
  const items = new Map();
  for (const line of lines) {
    let item;
    try {
      item = parseBlockValue(line);
    } catch (err) {
      throw new HttpError(400, err.message, { field: 'values' });
    }
    items.set(`${item.kind}|${item.value}`, item);
  }
  const note = String(b.note || '').trim().slice(0, 200);
  return { scope, targetId, action, note, items: [...items.values()] };
}

// ------------------------------------------------------------- deciding
/** Domain rules -> { decide(who, name), domainRules }. `who` is { id, groupId } or null. */
function compilePolicy(rules) {
  const all = new Map();
  const groups = new Map();
  const clients = new Map();
  let domainRules = 0;
  for (const r of rules) {
    if (r.kind !== 'domain') continue;
    let m = all;
    if (r.scope === 'group' || r.scope === 'client') {
      const bucket = r.scope === 'group' ? groups : clients;
      m = bucket.get(r.target_id);
      if (!m) bucket.set(r.target_id, (m = new Map()));
    }
    const cur = m.get(r.value);
    if (!cur || r.action === 'allow') m.set(r.value, { id: r.id, action: r.action });
    domainRules++;
  }
  // The rule for the name itself or the closest parent domain (a.b.example.com, b.example.com, ...)
  const match = (m, name) => {
    if (!m || !m.size) return null;
    let n = name;
    for (;;) {
      const hit = m.get(n);
      if (hit) return hit;
      const i = n.indexOf('.');
      if (i < 0) return null;
      n = n.slice(i + 1);
    }
  };
  return {
    domainRules,
    /** The deciding rule ({ id, action }) or null when no rule matches. */
    decide(who, name) {
      if (!domainRules || !name) return null;
      const scopes = [who && who.id != null ? clients.get(who.id) : null, who && who.groupId ? groups.get(who.groupId) : null, all];
      for (const m of scopes) {
        const hit = match(m, name);
        if (hit) return hit;
      }
      return null;
    },
  };
}

/** How narrow an address entry is, so a host rule is checked before a network rule. */
function specificity(e) {
  const prefix = e.cidr ? Number(e.cidr.split('/')[1]) : 0;
  return prefix * 4 + (e.ports ? 2 : 0) + (e.proto ? 1 : 0);
}

/**
 * Address rules -> iptables arguments for the WGUI-BLOCK chain: { v4: [...], v6: [...] }.
 * Exceptions RETURN (the normal rules, a client's own allow-list included, still apply);
 * blocks REJECT so apps fail at once instead of waiting for a timeout.
 */
function addressRules(rules, clients) {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const byGroup = new Map();
  for (const c of clients) {
    if (!c.group_id) continue;
    if (!byGroup.has(c.group_id)) byGroup.set(c.group_id, []);
    byGroup.get(c.group_id).push(c);
  }
  const rank = { client: 0, group: 1, all: 2 };
  const list = [];
  for (const r of rules) {
    if (r.kind !== 'address') continue;
    try { list.push({ r, e: parseEntry(r.value) }); } catch { /* validated when saved */ }
  }
  list.sort((a, b) => rank[a.r.scope] - rank[b.r.scope]
    || specificity(b.e) - specificity(a.e)
    || (a.r.action === 'allow' ? 0 : 1) - (b.r.action === 'allow' ? 0 : 1)
    || a.r.id - b.r.id);

  const sources = (r) => {
    if (r.scope === 'all') return [null];
    const members = r.scope === 'group' ? byGroup.get(r.target_id) || [] : [byId.get(r.target_id)].filter(Boolean);
    return members.flatMap(peerAllowedIps).map((a) => ip.canonicalCidr(a.includes('/') ? a : `${a}/${a.includes(':') ? 128 : 32}`)).filter(Boolean);
  };
  const v4 = [];
  const v6 = [];
  for (const { r, e } of list) {
    for (const src of sources(r)) {
      const srcFamily = src ? (src.includes(':') ? 6 : 4) : null;
      for (const fam of e.family ? [e.family] : [4, 6]) {
        if (srcFamily && srcFamily !== fam) continue;
        const out = fam === 4 ? v4 : v6;
        for (const p of e.proto ? [e.proto] : e.ports ? ['tcp', 'udp'] : [null]) {
          const proto = p === 'icmp' && fam === 6 ? 'ipv6-icmp' : p;
          const jump = r.action === 'allow' ? '-j RETURN' : p === 'tcp' ? '-j REJECT --reject-with tcp-reset' : '-j REJECT';
          out.push(`${src ? `-s ${src} ` : ''}${e.cidr ? `-d ${e.cidr} ` : ''}${proto ? `-p ${proto} ` : ''}${e.ports ? `--dport ${e.ports} ` : ''}${jump}`);
        }
      }
    }
  }
  return { v4, v6 };
}

module.exports = {
  normalizeDomain, parseBlockValue, parseRuleInput, compilePolicy, addressRules,
  SCOPES, ACTIONS, MAX_RULES, BLOCK_CHAIN,
};
