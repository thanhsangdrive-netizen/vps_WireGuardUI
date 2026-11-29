'use strict';

// Internet exit: who goes through it, the routing the server sets up, the exit's own config,
// the rules around it (one per network, no data limit, isolation) and backups.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDb } = require('../server/db');
const { createStore } = require('../server/store');
const { createVpn } = require('../server/vpn');
const { createMockController } = require('../server/demo');
const wg = require('../server/wireguard');
const { exitPlan, routeSpec, exitHooks, parseExitFor, formatExitFor, createExitRouting, exitOnline, TABLE_BASE, PRIO_BASE } = require('../server/exit');

const silent = { info() {}, warn() {}, error() {} };

async function setup({ address6 = '', clientIsolation = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-exit-'));
  const store = createStore(openDb(dir));
  const controller = createMockController({ log: silent });
  const config = {
    defaults: { iface: 'wg0', host: 'vpn.test', port: 51820, address: '10.8.0.1/24', address6, dns: '1.1.1.1', mtu: null, keepalive: 25, allowedIps: '0.0.0.0/0, ::/0', wanIface: 'eth0' },
    pollMs: 5000,
  };
  const vpn = createVpn({ config, store, controller, log: silent });
  await vpn.init();
  const main = vpn.ifaces()[0];
  if (clientIsolation) {
    await vpn.updateSettings(main.id, { clientIsolation: true }, 'test');
  }
  // The collector's view of who is online, set by the tests
  const live = new Map();
  const collector = { live: (id) => live.get(id) || null };
  const exits = createExitRouting({ store, vpn, controller, collector, log: silent });
  return { dir, store, controller, vpn, main, live, exits };
}

test('who goes through an exit, and what the server routes for them', () => {
  assert.equal(parseExitFor(null), null);
  assert.deepEqual(formatExitFor(parseExitFor('c:7,g:2,junk,c:3')), 'g:2,c:3,c:7');
  const s = { id: 2, address: '10.9.0.1/24', address6: 'fd42::1/64' };
  const base = { interface_id: 2, enabled: 1, exit_for: null };
  const clients = [
    { ...base, id: 1, name: 'US', exit_for: 'g:5,c:3', exit_fallback: 1, public_key: 'K', address: '10.9.0.9/32', address6: 'fd42::9/128' },
    { ...base, id: 2, group_id: 5, address: '10.9.0.2/32', address6: 'fd42::2/128', routed_ips: '192.168.1.0/24' },
    { ...base, id: 3, address: '10.9.0.3/32' },
    { ...base, id: 4, address: '10.9.0.4/32' }, // not chosen
    { ...base, id: 5, enabled: 0, group_id: 5, address: '10.9.0.5/32' }, // chosen but disabled
    { ...base, id: 6, interface_id: 1, group_id: 5, address: '10.8.0.6/32' }, // another network
  ];
  const plan = exitPlan(s, clients);
  assert.deepEqual(plan.users.map((u) => u.id), [2, 3]);
  assert.deepEqual(plan.v4, ['10.9.0.2/32', '192.168.1.0/24', '10.9.0.3/32'], 'sites behind a chosen client go too');
  assert.deepEqual(plan.v6, ['fd42::2/128']);

  const spec = routeSpec(s, plan, { online: true });
  assert.deepEqual(spec.allowed, ['10.9.0.9/32', 'fd42::9/128', '0.0.0.0/0'], 'IPv4 only: no ::/0');
  assert.equal(spec.strict, false);
  assert.equal(routeSpec(s, plan, { online: false }), null, 'offline with fallback: devices go out directly');
  const strict = exitPlan(s, clients.map((c) => (c.id === 1 ? { ...c, exit_fallback: 0 } : c)));
  assert.equal(routeSpec(s, strict, { online: false }).strict, true, 'offline without fallback: keep routing (no internet)');
  const off = exitPlan(s, clients.map((c) => (c.id === 1 ? { ...c, enabled: 0 } : c)));
  assert.equal(routeSpec(s, off, { online: true }), null, 'a disabled exit routes nothing');

  // Everyone on the network, but never the exit itself
  const all = exitPlan(s, clients.map((c) => (c.id === 1 ? { ...c, exit_for: 'all' } : c)));
  assert.deepEqual(all.users.map((u) => u.id), [2, 3, 4]);

  // The exit's own hooks: safe to run twice, masquerade each network out of its internet interface
  const h = exitHooks(['10.9.0.0/24', '192.168.1.0/24']);
  assert.match(h.up, /^sysctl -q -w net\.ipv4\.ip_forward=1; WAN=\$\(ip -4 route show default \| awk '\{print \$5; exit\}'\); /);
  assert.ok(h.up.includes('iptables -w -t nat -D POSTROUTING -s 10.9.0.0/24 -o "$WAN" -j MASQUERADE 2>/dev/null || true; iptables -w -t nat -A POSTROUTING -s 10.9.0.0/24 -o "$WAN" -j MASQUERADE'));
  assert.ok(h.up.includes('iptables -w -D FORWARD -i %i -j ACCEPT 2>/dev/null || true; iptables -w -I FORWARD -i %i -j ACCEPT'));
  assert.ok(!h.down.includes(' -A ') && !h.down.includes(' -I '), 'PostDown only removes');
  assert.ok(!h.up.includes('#'), 'wg-quick would cut the line at a #');
});

test('an exit: its config, the server config, routing that follows its state', async () => {
  const { store, controller, vpn, main, live, exits } = await setup();
  const phone = vpn.createClient({ name: 'Phone' }, 'test');
  const laptop = vpn.createClient({ name: 'Laptop' }, 'test');
  const exit = vpn.createClient({ name: 'US server', exit: { for: [`c:${phone.id}`, 'c:999'], fallback: true } }, 'test');
  assert.equal(exit.exit_for, `c:${phone.id}`, 'unknown clients are dropped');
  await vpn.apply();

  // Its own config: routes back only the VPN, keeps its own DNS, forwards and masquerades
  const text = vpn.clientConfig(exit.id).text;
  assert.match(text, /AllowedIPs = 10\.8\.0\.0\/24\n/);
  assert.doesNotMatch(text, /^DNS =/m);
  assert.match(text, /PersistentKeepalive = 25/);
  vpn.updateClient(exit.id, { keepalive: 120 }, 'test');
  assert.match(vpn.clientConfig(exit.id).text, /PersistentKeepalive = 25\n/, 'an exit always keeps 25 seconds');
  assert.match(text, /^PostUp = sysctl -q -w net\.ipv4\.ip_forward=1; /m);
  assert.match(text, /^PostDown = /m);
  // The server config never gives it 0.0.0.0/0 (wg-quick would route the whole server through it)
  const server = controller.readConfig('wg0');
  assert.match(server, new RegExp(`# US server \\(id ${exit.id}\\)\\n\\[Peer\\]\\nPublicKey = .+\\nPresharedKey = .+\\nAllowedIPs = 10\\.8\\.0\\.4/32\\n`));

  // Never connected: its devices keep going out directly
  await exits.tick();
  assert.equal(controller.exitSpecs.get('wg0'), null);
  // Online: the phone's address goes to the exit's table, the laptop's does not
  live.set(exit.id, { online: true, handshake: Date.now() - 5000, heardAt: Date.now() - 3000 });
  await exits.tick();
  const spec = controller.exitSpecs.get('wg0');
  assert.deepEqual(spec.v4, [phone.address]);
  assert.equal(spec.table, TABLE_BASE + main.id);
  assert.equal(spec.prio, PRIO_BASE + 2 * main.id);
  assert.deepEqual(spec.allowed, [exit.address, '0.0.0.0/0']);
  // Nothing heard for over a minute (the handshake is still recent): back to direct, and the admin is told
  live.set(exit.id, { online: true, handshake: Date.now() - 90_000, heardAt: Date.now() - 65_000 });
  await exits.tick();
  assert.equal(controller.exitSpecs.get('wg0'), null);
  assert.ok(store.listEvents({ limit: 5 }).some((e) => e.message === 'Internet exit "US server" is offline: its devices go out directly from this server'));
  // No fallback: routing stays (strict), so the devices never use this server's address
  vpn.updateClient(exit.id, { exit: { for: 'all', fallback: false } }, 'test');
  await vpn.apply();
  const strict = controller.exitSpecs.get('wg0');
  assert.equal(strict.strict, true);
  assert.deepEqual(strict.v4.sort(), [phone.address, laptop.address].sort());
  // Removing the exit removes the routing
  vpn.updateClient(exit.id, { exit: null }, 'test');
  await vpn.apply();
  assert.equal(controller.exitSpecs.get('wg0'), null);
  assert.equal(store.getClient(exit.id).exit_for, null);
});

test('an exit counts as offline a minute after its keepalives stop', () => {
  const now = Date.now();
  const c = { enabled: 1, last_handshake: now - 10_000 };
  assert.equal(exitOnline(c, null, now), true, 'before the first poll: the last handshake decides');
  assert.equal(exitOnline({ ...c, last_handshake: now - 200_000 }, null, now), false);
  assert.equal(exitOnline(c, { handshake: now - 10_000, heardAt: now - 20_000 }, now), true);
  assert.equal(exitOnline(c, { handshake: now - 30_000, heardAt: now - 61_000 }, now), false, 'silent for a minute: gone, even with a recent handshake');
  assert.equal(exitOnline(c, { handshake: null, heardAt: null }, now), false);
  assert.equal(exitOnline({ ...c, enabled: 0 }, { heardAt: now }, now), false);
});

test('one exit per network, no data limit, deleted targets are dropped', async () => {
  const { store, vpn } = await setup();
  const a = vpn.createClient({ name: 'A' }, 'test');
  const g = vpn.createGroup({ name: 'Guests', kind: 'guests', color: 'blue' }, 'test');
  const exit = vpn.createClient({ name: 'Exit', exit: { for: [`c:${a.id}`, `g:${g.id}`] } }, 'test');
  assert.throws(() => vpn.createClient({ name: 'Exit 2', exit: { for: 'all' } }, 'test'), /"Exit" is already the internet exit of wg0/);
  assert.throws(() => vpn.updateClient(exit.id, { quotaBytes: 1e9 }, 'test'), /cannot have a data limit/);
  assert.throws(() => vpn.createClient({ name: 'Q', quotaBytes: 1e9, exit: { for: 'all' } }, 'test'), /already the internet exit|cannot have a data limit/);
  vpn.deleteClient(a.id, 'test');
  vpn.deleteGroup(g.id, 'test');
  assert.equal(store.getClient(exit.id).exit_for, '', 'still an exit, for nobody now');
});

test('client isolation still lets an exit\'s devices reach the internet', async () => {
  const { controller, vpn } = await setup({ clientIsolation: true });
  const site = vpn.createClient({ name: 'Office', routedIps: '192.168.7.0/24' }, 'test');
  await vpn.apply();
  assert.match(controller.readConfig('wg0'), /iptables -w -I FORWARD -i %i -o %i -j DROP/);
  vpn.createClient({ name: 'Exit', exit: { for: 'all' } }, 'test');
  await vpn.apply();
  const conf = controller.readConfig('wg0');
  assert.doesNotMatch(conf, /iptables -w -I FORWARD -i %i -o %i -j DROP/);
  assert.match(conf, /iptables -w -I FORWARD -i %i -o %i -d 10\.8\.0\.0\/24 -j DROP/);
  assert.match(conf, /iptables -w -I FORWARD -i %i -o %i -d 192\.168\.7\.0\/24 -j DROP/);
  assert.ok(site.id);
  // Only the hooks count for the restart check, not the per-client rules
  const a = wg.hookSignature('PostUp = a; iptables -w -A WGUI-%i -s 10.8.0.2 -j DROP; b\nPeer = x');
  assert.equal(a, 'PostUp = a; b');
});

test('backup keeps the exit and who goes through it', async () => {
  const { store, vpn } = await setup();
  const g = vpn.createGroup({ name: 'Travel', kind: 'people', color: 'green' }, 'test');
  const a = vpn.createClient({ name: 'A', groupId: g.id }, 'test');
  const b = vpn.createClient({ name: 'B' }, 'test');
  vpn.createClient({ name: 'Exit', exit: { for: [`g:${g.id}`, `c:${b.id}`], fallback: false } }, 'test');
  const backup = vpn.exportBackup();
  const saved = backup.interfaces[0].clients.find((c) => c.name === 'Exit').exit;
  assert.deepEqual(saved, { for: [{ group: 'Travel' }, { client: b.public_key }], fallback: false });
  await vpn.importBackup(JSON.parse(JSON.stringify(backup)), 'test');
  const restored = store.listClients();
  const exit = restored.find((c) => c.name === 'Exit');
  const g2 = store.listGroups().find((x) => x.name === 'Travel');
  const b2 = restored.find((c) => c.name === 'B');
  assert.equal(exit.exit_for, `g:${g2.id},c:${b2.id}`);
  assert.equal(exit.exit_fallback, 0);
  assert.ok(a.id);
});
