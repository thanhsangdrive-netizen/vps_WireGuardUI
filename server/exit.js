'use strict';

// Internet exit: a client (usually another server) that chosen devices on the same network send
// their internet traffic through, so they appear on the internet with its address.
//
// The server's own traffic never changes. Each chosen device gets two source-based routing rules:
// the first looks up the main table but ignores its default route (so the VPN, the sites behind
// clients and the server's other networks are reached as before), the second sends what is left
// (the internet) to the exit's table, whose only route is the WireGuard interface. WireGuard then
// hands it to the exit, the one peer that also owns 0.0.0.0/0.
//
// 0.0.0.0/0 is never written into the config file: wg-quick would route the whole server through
// the exit. It is added to the running peer after every start and sync instead.
//
// The exit is IPv4 only. IPv6 to the internet is refused for its devices (so they use IPv4 through
// the exit instead of IPv6 straight from this server), and the exit's own host needs no IPv6.

const ip = require('./ip');
const { isCutOff, peerAllowedIps, splitList } = require('./wireguard');

const TABLE_BASE = 51900; // routing table of interface id N: TABLE_BASE + N
const PRIO_BASE = 21000; // rule priorities of interface id N: PRIO_BASE + 2N and PRIO_BASE + 2N + 1
const OFFLINE_MS = 180_000; // no handshake for this long: the session is gone (used before the first poll)
const SILENT_MS = 60_000; // the exit sends a keepalive every 25 s: nothing for a minute means it is gone
const RESYNC_MS = 60_000; // re-apply even when nothing changed (repairs an interface restarted by hand)
const TICK_MS = 10_000;

/** exit_for: null (not an exit), 'all' (every device on its network) or "g:1,c:7" (groups, clients). */
function parseExitFor(v) {
  if (v === null || v === undefined) return null;
  const out = { all: v === 'all', groups: new Set(), clients: new Set() };
  if (out.all) return out;
  for (const t of String(v).split(',')) {
    const m = /^([gc]):(\d+)$/.exec(t.trim());
    if (m) (m[1] === 'g' ? out.groups : out.clients).add(Number(m[2]));
  }
  return out;
}

function formatExitFor(who) {
  if (who.all) return 'all';
  return [...[...who.groups].sort((a, b) => a - b).map((id) => `g:${id}`), ...[...who.clients].sort((a, b) => a - b).map((id) => `c:${id}`)].join(',');
}

const isExit = (c) => c.exit_for !== null && c.exit_for !== undefined;

/** The exit of interface s (if any), the clients that use it and their source networks. */
function exitPlan(s, clients, now = Date.now()) {
  const mine = clients.filter((c) => c.interface_id === s.id);
  const exit = mine.find(isExit);
  if (!exit) return null;
  const who = parseExitFor(exit.exit_for);
  const users = mine.filter((c) => c.id !== exit.id && !isCutOff(c, now)
    && (who.all || who.clients.has(c.id) || (c.group_id && who.groups.has(c.group_id))));
  const sources = [...new Set(users.flatMap(peerAllowedIps).map(ip.canonicalCidr).filter(Boolean))];
  return {
    exit,
    who,
    users,
    active: !isCutOff(exit, now),
    v4: sources.filter((x) => !x.includes(':')),
    v6: sources.filter((x) => x.includes(':')),
  };
}

const slotOf = (s) => ({ table: TABLE_BASE + s.id, prio: PRIO_BASE + 2 * s.id });

/**
 * Is the exit reachable? l is the collector's live entry. Its keepalives (every 25 seconds) show
 * within a minute that it is gone, much sooner than the 3 minutes a handshake takes to expire.
 */
function exitOnline(c, l, now = Date.now()) {
  if (!c.enabled) return false;
  if (l && l.heardAt !== undefined) return !!l.heardAt && now - l.heardAt < SILENT_MS;
  const hs = (l && l.handshake) || c.last_handshake || 0;
  return hs > 0 && now - hs < OFFLINE_MS;
}

/**
 * What the server must set up for interface s: null removes everything (no exit, exit cut off,
 * or exit offline with fallback on, so its devices go out directly from this server).
 */
function routeSpec(s, plan, { online }) {
  if (!plan || !plan.active) return null;
  const strict = !plan.exit.exit_fallback;
  if (!online && !strict) return null;
  return {
    peer: plan.exit.public_key,
    allowed: [...peerAllowedIps(plan.exit), '0.0.0.0/0'],
    strict,
    v4: plan.v4,
    v6: plan.v6,
  };
}

/** Networks the exit must send back through the tunnel: the VPN and the sites behind other clients. */
function exitReturnNetworks(s, exit, clients) {
  const nets = [ip.networkCidr(s.address)];
  for (const c of clients) {
    if (c.id === exit.id || c.interface_id !== s.id) continue;
    for (const r of splitList(c.routed_ips)) if (!r.includes(':')) nets.push(ip.canonicalCidr(r));
  }
  return [...new Set(nets.filter(Boolean))];
}

/**
 * PostUp/PostDown for the exit's own config: forward what comes in through the tunnel and
 * masquerade it out of the exit's internet interface. Safe to run twice, like the server's rules.
 */
function exitHooks(nets) {
  const wan = 'WAN=$(ip -4 route show default | awk \'{print $5; exit}\')';
  const up = ['sysctl -q -w net.ipv4.ip_forward=1', wan];
  const down = [wan];
  const rule = (spec) => {
    const add = `iptables -w ${spec}`;
    const del = `${add.replace(/ -[AI] /, ' -D ')} 2>/dev/null || true`;
    up.push(del, add);
    down.push(del);
  };
  for (const n of nets) rule(`-t nat -A POSTROUTING -s ${n} -o "$WAN" -j MASQUERADE`);
  rule('-I FORWARD -i %i -j ACCEPT');
  rule('-I FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT');
  return { up: up.join('; '), down: down.join('; ') };
}

/** Keeps every interface's exit routing in place, and notices exits going offline and back. */
function createExitRouting({ store, vpn, controller, collector, log }) {
  const last = new Map(); // interface id -> { iface, key, online, exitId, at }
  let timer = null;

  const isOnline = (c) => exitOnline(c, collector.live(c.id));

  async function syncIface(s, { force = false } = {}) {
    if (!controller.syncExit) return;
    const plan = exitPlan(s, store.listClients(s.id));
    const online = !!(plan && plan.active && isOnline(plan.exit));
    const prev = last.get(s.id);
    if (plan && plan.active && prev && prev.exitId === plan.exit.id && prev.online !== online) {
      const fallback = plan.exit.exit_fallback ? 'its devices go out directly from this server' : 'its devices have no internet until it is back';
      store.addEvent('client.exit', online
        ? `Internet exit "${plan.exit.name}" is online again: its devices use it`
        : `Internet exit "${plan.exit.name}" is offline: ${fallback}`, { clientId: plan.exit.id });
    }
    const spec = routeSpec(s, plan, { online });
    const key = JSON.stringify(spec);
    const now = Date.now();
    if (!force && prev && prev.key === key && now - prev.at < RESYNC_MS) {
      Object.assign(prev, { online, exitId: plan && plan.exit.id });
      return;
    }
    try {
      await controller.syncExit(s.iface, spec, slotOf(s));
      last.set(s.id, { iface: s.iface, key, online, exitId: plan && plan.exit.id, at: now });
    } catch (err) {
      last.delete(s.id);
      log.warn(`Internet exit routing on ${s.iface}: ${err.message}`);
    }
  }

  /** Remove what is left of interfaces that no longer exist. */
  async function dropGone(present) {
    for (const [id, v] of last) {
      if (present.has(id)) continue;
      last.delete(id);
      await controller.syncExit(v.iface, null, slotOf({ id })).catch(() => {});
    }
  }

  function tick() {
    return vpn.serial(async () => {
      const list = vpn.ifaces();
      for (const s of list) await syncIface(s);
      await dropGone(new Set(list.map((s) => s.id)));
    }).catch((err) => log.warn(`Internet exit routing: ${err.message}`));
  }

  // `wg syncconf` takes 0.0.0.0/0 away from the exit, so put it back right after every apply
  vpn.afterApply((s) => syncIface(s, { force: true }));

  return {
    start() {
      tick();
      timer = setInterval(tick, TICK_MS);
      timer.unref?.();
    },
    stop() { clearInterval(timer); },
    /** Status for the API: online state of each interface's exit. */
    online: (c) => isOnline(c),
    tick,
  };
}

module.exports = {
  parseExitFor, formatExitFor, isExit, exitPlan, routeSpec, exitReturnNetworks, exitHooks, slotOf, exitOnline,
  createExitRouting, TABLE_BASE, PRIO_BASE, OFFLINE_MS, SILENT_MS,
};
