'use strict';

// Blocking: what counts as a website or an address, which rule wins, the firewall rules and
// jumps, and the DNS server answering blocked names (with monitoring off).

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dns = require('../server/dns');
const { parseBlockValue, parseRuleInput, compilePolicy, addressRules, normalizeDomain } = require('../server/blocking');
const { monitorRules, monitorJumps, jumpFixes, createMockMonitorNet } = require('../server/monitor-net');
const { createMonitor } = require('../server/monitor');
const { openDb } = require('../server/db');
const { createStore } = require('../server/store');

const silent = { info() {}, warn() {}, error() {} };

test('websites, addresses and ports are told apart and cleaned up', () => {
  const v = (s) => { const r = parseBlockValue(s); return `${r.kind}:${r.value}`; };
  assert.equal(v('facebook.com'), 'domain:facebook.com');
  assert.equal(v('https://www.Facebook.com/groups/abc?x=1'), 'domain:facebook.com');
  assert.equal(v('www.example.co.uk'), 'domain:example.co.uk');
  assert.equal(v('*.TikTok.com'), 'domain:tiktok.com');
  assert.equal(v('m.youtube.com:443'), 'domain:m.youtube.com');
  assert.equal(v('bücher.de'), 'domain:xn--bcher-kva.de');
  assert.equal(v('*.xyz'), 'domain:xyz', 'a whole top-level domain needs the dot in front');
  assert.equal(v('1.2.3.4'), 'address:1.2.3.4');
  assert.equal(v('10.0.0.0/8'), 'address:10.0.0.0/8');
  assert.equal(v('any:25/tcp'), 'address:any:25/tcp');
  assert.equal(v('203.0.113.9:6881-6889'), 'address:203.0.113.9:6881-6889');
  assert.equal(v('2606:4700::1111'), 'address:2606:4700::1111');
  assert.throws(() => parseBlockValue('facebook'), /missing its ending, e\.g\. facebook\.com/);
  assert.throws(() => parseBlockValue('any'), /needs a port/);
  assert.throws(() => parseBlockValue('1.2.3.4:99999'), /ports must be/);
  assert.throws(() => parseBlockValue('not a site!'), /not a website, IP address or port/);
  assert.equal(normalizeDomain('192.168.1.1'), null);

  const store = { getGroup: (id) => (id === 7 ? { id: 7 } : null), getClient: (id) => (id === 3 ? { id: 3 } : null) };
  const r = parseRuleInput({ scope: 'group', targetId: 7, values: 'facebook.com\ntiktok.com, facebook.com  any:25/tcp' }, { store });
  assert.equal(r.action, 'block');
  assert.deepEqual(r.items.map((i) => i.value), ['facebook.com', 'tiktok.com', 'any:25/tcp']);
  assert.throws(() => parseRuleInput({ scope: 'group', targetId: 8, values: 'a.com' }, { store }), /Group not found/);
  assert.throws(() => parseRuleInput({ scope: 'nobody', values: 'a.com' }, { store }), /Choose who/);
  assert.throws(() => parseRuleInput({ scope: 'all', values: '  ' }, { store }), /at least one/);
  assert.throws(() => parseRuleInput({ scope: 'all', action: 'maybe', values: 'a.com' }, { store }), /block or allow/);
});

test('the narrowest scope decides, then the most specific name, and allow beats block', () => {
  let id = 0;
  const rule = (scope, target, value, action = 'block') => ({ id: ++id, scope, target_id: target, kind: 'domain', value, action });
  const p = compilePolicy([
    rule('all', 0, 'youtube.com'),
    rule('all', 0, 'google.com'),
    rule('all', 0, 'mail.google.com', 'allow'),
    rule('group', 5, 'youtube.com', 'allow'), // Marketing may use YouTube
    rule('client', 9, 'youtube.com'), // ...except this one laptop
    rule('client', 9, 'news.example', 'block'),
    rule('client', 9, 'news.example', 'allow'), // same entry: the allow wins
  ]);
  const anyone = { id: 1, groupId: null };
  const marketing = { id: 2, groupId: 5 };
  const laptop = { id: 9, groupId: 5 };
  const blocked = (who, name) => p.decide(who, name)?.action === 'block';
  assert.equal(blocked(anyone, 'www.youtube.com'), true);
  assert.equal(blocked(anyone, 'notyoutube.com'), false, 'only the name and names under it');
  assert.equal(blocked(anyone, 'docs.google.com'), true);
  assert.equal(blocked(anyone, 'mail.google.com'), false);
  assert.equal(blocked(anyone, 'x.mail.google.com'), false);
  assert.equal(blocked(marketing, 'youtube.com'), false);
  assert.equal(blocked(marketing, 'google.com'), true, 'a group exception covers only its own entry');
  assert.equal(blocked(laptop, 'm.youtube.com'), true);
  assert.equal(blocked(laptop, 'news.example'), false);
  assert.equal(blocked(null, 'youtube.com'), true, 'an unknown device gets the rules for everyone');
  assert.equal(p.domainRules, 7);
  assert.equal(compilePolicy([]).decide(anyone, 'youtube.com'), null);
});

test('address rules become firewall rules: narrow scopes and exceptions first', () => {
  const clients = [
    { id: 1, address: '10.8.0.2/32', address6: 'fd42::2/128', group_id: 4 },
    { id: 2, address: '10.8.0.3/32', group_id: 4, routed_ips: '192.168.50.0/24' },
    { id: 3, address: '10.8.0.4/32', group_id: null },
  ];
  const rules = [
    { id: 1, scope: 'all', target_id: 0, kind: 'address', value: 'any:25/tcp', action: 'block' },
    { id: 2, scope: 'group', target_id: 4, kind: 'address', value: '203.0.113.0/24', action: 'block' },
    { id: 3, scope: 'client', target_id: 3, kind: 'address', value: 'any:25/tcp', action: 'allow' },
    { id: 4, scope: 'all', target_id: 0, kind: 'address', value: '2001:db8::/32', action: 'block' },
    { id: 5, scope: 'all', target_id: 0, kind: 'domain', value: 'example.com', action: 'block' },
  ];
  const { v4, v6 } = addressRules(rules, clients);
  assert.deepEqual(v4, [
    '-s 10.8.0.4/32 -p tcp --dport 25 -j RETURN',
    '-s 10.8.0.2/32 -d 203.0.113.0/24 -j REJECT',
    '-s 10.8.0.3/32 -d 203.0.113.0/24 -j REJECT',
    '-s 192.168.50.0/24 -d 203.0.113.0/24 -j REJECT',
    '-p tcp --dport 25 -j REJECT --reject-with tcp-reset',
  ]);
  assert.deepEqual(v6, [
    '-d 2001:db8::/32 -j REJECT',
    '-p tcp --dport 25 -j REJECT --reject-with tcp-reset',
  ]);

  const r4 = monitorRules({ block: { ifaces: ['wg0'], v4, v6 } }, 4);
  assert.ok(r4.filter.includes(':WGUI-BLOCK - [0:0]'));
  assert.ok(r4.filter.includes('-A WGUI-BLOCK -s 10.8.0.4/32 -p tcp --dport 25 -j RETURN'));
  assert.ok(!r4.filter.includes('2001:db8'));
  assert.ok(monitorRules({}, 4).filter.includes(':WGUI-BLOCK - [0:0]'), 'emptied when there are no rules');
});

test('our jumps are kept first in their chains, once, and stale ones are removed', () => {
  const spec = { redirect: [{ iface: 'wg0', v4: '10.8.0.1', port: 53 }], blockEncrypted: ['wg0'], block: { ifaces: ['wg0'], v4: [], v6: [] } };
  const forward = monitorJumps(spec).find((j) => j.parent === 'FORWARD');
  assert.deepEqual(forward.wanted, ['-i wg0 -j WGUI-DOH', '-i wg0 -j WGUI-BLOCK']);
  // In place: nothing to do
  const good = ['-P FORWARD DROP', '-A FORWARD -i wg0 -j WGUI-BLOCK', '-A FORWARD -i wg0 -j WGUI-DOH', '-A FORWARD -i wg0 -j ACCEPT'].join('\n');
  assert.deepEqual(jumpFixes(good, forward), []);
  // wg-quick restarted and put its ACCEPT on top: move ours back up
  const moved = ['-P FORWARD DROP', '-A FORWARD -i wg0 -j ACCEPT', '-A FORWARD -i wg0 -j WGUI-wg0', '-A FORWARD -i wg0 -j WGUI-DOH'].join('\n');
  assert.deepEqual(jumpFixes(moved, forward), [
    ['-D', 'FORWARD', '-i', 'wg0', '-j', 'WGUI-DOH'],
    ['-I', 'FORWARD', '1', '-i', 'wg0', '-j', 'WGUI-BLOCK'],
    ['-I', 'FORWARD', '1', '-i', 'wg0', '-j', 'WGUI-DOH'],
  ]);
  // The client allow-list chain (WGUI-wg0) is not ours and is never touched
  assert.ok(!jumpFixes(moved, forward).some((a) => a.includes('WGUI-wg0')));
  // Nothing wanted any more: stale jumps (an old interface) go away
  const none = monitorJumps({}).find((j) => j.parent === 'FORWARD');
  assert.deepEqual(jumpFixes('-A FORWARD -i wg1 -j WGUI-BLOCK\n-A FORWARD -j ACCEPT', none), [['-D', 'FORWARD', '-i', 'wg1', '-j', 'WGUI-BLOCK']]);
  // Duplicates are cleaned up too
  const nat = monitorJumps(spec).find((j) => j.parent === 'PREROUTING');
  assert.equal(jumpFixes('-A PREROUTING -j WGUI-DNS\n-A PREROUTING -j WGUI-DNS', nat).length, 3);
});

test('blocked names get an empty address from the DNS server, even with monitoring off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-block-'));
  const store = createStore(openDb(dir));
  store.insertInterface('wg0', { address: '10.8.0.1/24', address6: '', port: 51820, dns: '1.1.1.1' });
  const ifaceId = store.listInterfaces()[0].id;
  const team = store.insertGroup({ name: 'Marketing', kind: 'team', color: 'blue' });
  const mk = (name, address, extra = {}) => store.insertClient({
    name, address, private_key: 'x', public_key: `${name}-pk`.padEnd(44, '='), interface_id: ifaceId, dns: '127.0.0.1', ...extra,
  });
  const alice = mk('Alice', '10.8.0.2/32');
  const bob = mk('Bob', '10.8.0.3/32', { group_id: team, monitor: 0 });

  // A resolver that answers everything with 93.184.216.34
  const up = dgram.createSocket('udp4');
  const asked = [];
  up.on('message', (m, r) => {
    const q = dns.parseQuery(m);
    asked.push(q.name);
    const out = Buffer.from(m.subarray(0, q.questionEnd));
    out.writeUInt16BE(0x8180, 2);
    out.writeUInt16BE(1, 6);
    up.send(Buffer.concat([out, Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 1, 0x2c, 0, 4, 93, 184, 216, 34])]), r.port, r.address);
  });
  await new Promise((r) => up.bind(0, '127.0.0.1', r));
  const free = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

  let source = '10.8.0.2';
  const netMock = createMockMonitorNet();
  const monitor = createMonitor({
    config: { mock: false }, store, vpn: { ifaces: () => store.listInterfaces() }, net: netMock, log: silent,
    dnsPort: free, upstreamPort: up.address().port, spawn: () => { throw new Error('no conntrack here'); },
    bindAddresses: () => ['127.0.0.1'], mapSource: (a) => (a === '127.0.0.1' ? source : a),
  });
  const ask = (name, qtype = 1) => new Promise((resolve) => {
    const head = Buffer.alloc(12);
    head.writeUInt16BE(0x4242, 0);
    head.writeUInt16BE(0x0100, 2);
    head.writeUInt16BE(1, 4);
    const labels = Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(qtype, 0);
    tail.writeUInt16BE(1, 2);
    const s = dgram.createSocket('udp4');
    const t = setTimeout(() => { s.close(); resolve(null); }, 1500);
    s.on('message', (m) => { clearTimeout(t); s.close(); resolve(m); });
    s.send(Buffer.concat([head, labels, tail]), free, '127.0.0.1');
  });

  try {
    await monitor.reconcile();
    assert.equal(monitor.state().dns, null, 'no rules and monitoring off: no DNS server');

    store.addBlockRules({ scope: 'all', targetId: 0, action: 'block', items: [{ kind: 'domain', value: 'tiktok.com' }, { kind: 'address', value: 'any:25/tcp' }] });
    store.addBlockRules({ scope: 'group', targetId: team, action: 'allow', items: [{ kind: 'domain', value: 'tiktok.com' }] });
    await monitor.reconcile();
    const st = monitor.state();
    assert.deepEqual(st.dns.listening, ['127.0.0.1'], 'the DNS server runs for blocking alone');
    assert.deepEqual(st.blocking, { domainRules: 2, addressRules: 2, dns: true });
    const sync = netMock.calls.filter(([k]) => k === 'sync').at(-1)[1];
    assert.deepEqual(sync.block.ifaces, ['wg0']);
    assert.ok(sync.block.v4.includes('-p tcp --dport 25 -j REJECT --reject-with tcp-reset'));

    // Alice: blocked. A gets 0.0.0.0, AAAA gets ::, HTTPS gets an empty answer; upstream never asked
    const a = await ask('www.tiktok.com');
    assert.equal(a.readUInt16BE(2) & 0xf, 0);
    assert.equal(a.readUInt16BE(6), 1);
    assert.deepEqual([...a.subarray(-4)], [0, 0, 0, 0]);
    const aaaa = await ask('www.tiktok.com', 28);
    assert.equal(aaaa.readUInt16BE(6), 1);
    assert.deepEqual([...aaaa.subarray(-16)], new Array(16).fill(0));
    const https = await ask('www.tiktok.com', 65);
    assert.equal(https.readUInt16BE(6), 0);
    assert.ok(!asked.includes('www.tiktok.com'));
    // Other names go through as usual
    const ok = await ask('example.org');
    assert.deepEqual([...ok.subarray(-4)], [93, 184, 216, 34]);
    // Bob's group has an exception (and Bob is not monitored: still filtered, never logged)
    source = '10.8.0.3';
    const b = await ask('tiktok.com');
    assert.deepEqual([...b.subarray(-4)], [93, 184, 216, 34]);
    assert.ok(asked.includes('tiktok.com'));

    // Blocked lookups are counted on the rule; monitoring is off, so nothing else is logged
    monitor.flush();
    const rule = store.listBlockRules().find((r) => r.value === 'tiktok.com' && r.scope === 'all');
    assert.equal(rule.hits, 3);
    assert.ok(rule.last_hit > 0);
    assert.equal(store.monitorDomains({ from: Date.now() - 3_600_000, to: Date.now() + 1000 }).total, 0);

    // With monitoring on, a blocked lookup shows up as blocked for the client
    await monitor.update({ enabled: true, flows: false }, 'admin');
    source = '10.8.0.2';
    await ask('vm.tiktok.com');
    monitor.flush();
    const sites = store.monitorDomains({ from: Date.now() - 3_600_000, to: Date.now() + 1000, blocked: true });
    assert.deepEqual(sites.rows.map((r) => [r.name, r.blocked]), [['tiktok.com', 1]]);
    void alice; void bob;
  } finally {
    await monitor.stop();
    up.close();
  }
  // Stopping drops the DNS redirect but keeps the address blocks in place
  const last = netMock.calls.at(-1);
  assert.equal(last[0], 'sync');
  assert.deepEqual(last[1].redirect, []);
  assert.ok(last[1].block.v4.length > 0);
});

test('deleting a client or a group removes its rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-block-'));
  const store = createStore(openDb(dir));
  store.insertInterface('wg0', { address: '10.8.0.1/24', port: 51820 });
  const g = store.insertGroup({ name: 'Kids', kind: 'other', color: 'blue' });
  const c = store.insertClient({ name: 'Tablet', address: '10.8.0.2/32', private_key: 'x', public_key: 'k'.padEnd(44, '='), interface_id: 1, group_id: g });
  store.addBlockRules({ scope: 'client', targetId: c, action: 'block', items: [{ kind: 'domain', value: 'a.com' }] });
  store.addBlockRules({ scope: 'group', targetId: g, action: 'block', items: [{ kind: 'domain', value: 'b.com' }] });
  store.addBlockRules({ scope: 'all', targetId: 0, action: 'block', items: [{ kind: 'domain', value: 'c.com' }] });
  assert.equal(store.listBlockRules().find((r) => r.scope === 'client').target_name, 'Tablet');
  assert.equal(store.listBlockRules().find((r) => r.scope === 'client').target_group, g);
  store.deleteClient(c);
  store.deleteGroup(g);
  assert.deepEqual(store.listBlockRules().map((r) => r.value), ['c.com']);
});
