'use strict';

// Monitoring: DNS wire format, the DNS server, conntrack parsing, iptables rules,
// the monitor end to end (lookups and connections land in the database) and the queries.

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const dns = require('../server/dns');
const { parseConntrackLine, createFlowWatcher } = require('../server/flows');
const { monitorRules, createMockMonitorNet } = require('../server/monitor-net');
const { createMonitor } = require('../server/monitor');
const { openDb } = require('../server/db');
const { createStore, HOUR, DAY } = require('../server/store');
const { csv } = require('../server/routes-monitor');
const { endpointIp } = require('../server/collector');

const silent = { info() {}, warn() {}, error() {} };

// ------------------------------------------------------------ helpers
function encodeName(name) {
  return Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
}
function query(name, { id = 0x1234, qtype = 1 } = {}) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(0x0100, 2); // RD
  head.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(qtype, 0);
  tail.writeUInt16BE(1, 2);
  return Buffer.concat([head, encodeName(name), tail]);
}
/** A response with a CNAME (compressed) and one A record, like real resolvers send. */
function response(q, { ip = '93.184.216.34', rcode = 0 } = {}) {
  const parsed = dns.parseQuery(q);
  const out = Buffer.from(q.subarray(0, parsed.questionEnd));
  out.writeUInt16BE(0x8180 | rcode, 2);
  out.writeUInt16BE(rcode ? 0 : 2, 6);
  if (rcode) return out;
  const cname = Buffer.concat([
    Buffer.from([0xc0, 0x0c, 0x00, 0x05, 0x00, 0x01, 0, 0, 0x0e, 0x10]),
    (() => { const n = encodeName('edge.example.net'); const b = Buffer.alloc(2); b.writeUInt16BE(n.length); return Buffer.concat([b, n]); })(),
  ]);
  const a = Buffer.concat([
    Buffer.from([0xc0, 0x0c, 0x00, 0x01, 0x00, 0x01, 0, 0, 0x01, 0x2c, 0x00, 0x04]),
    Buffer.from(ip.split('.').map(Number)),
  ]);
  return Buffer.concat([out, cname, a]);
}
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
/** A fake upstream resolver on UDP and TCP that answers every query with response(). */
async function fakeUpstream() {
  const port = await freePort();
  const seen = [];
  const udp = dgram.createSocket('udp4');
  udp.on('message', (m, r) => { seen.push(dns.parseQuery(m).name); udp.send(response(m), r.port, r.address); });
  await new Promise((r) => udp.bind(port, '127.0.0.1', r));
  const tcp = net.createServer((c) => {
    c.on('data', (d) => {
      const m = d.subarray(2, 2 + d.readUInt16BE(0));
      seen.push(`tcp:${dns.parseQuery(m).name}`);
      const reply = response(m);
      const len = Buffer.alloc(2);
      len.writeUInt16BE(reply.length);
      c.end(Buffer.concat([len, reply]));
    });
  });
  await new Promise((r) => tcp.listen(port, '127.0.0.1', r));
  return { port, seen, close: () => { udp.close(); tcp.close(); } };
}
function ask(port, msg, timeout = 1500) {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const t = setTimeout(() => { s.close(); resolve(null); }, timeout);
    s.on('message', (m) => { clearTimeout(t); s.close(); resolve(m); });
    s.send(msg, port, '127.0.0.1');
  });
}
function askTcp(port, msg) {
  return new Promise((resolve, reject) => {
    const c = net.connect(port, '127.0.0.1', () => {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(msg.length);
      c.write(Buffer.concat([len, msg]));
    });
    let buf = Buffer.alloc(0);
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) { c.end(); resolve(buf.subarray(2, 2 + buf.readUInt16BE(0))); }
    });
    c.on('error', reject);
  });
}

// --------------------------------------------------------------- tests
test('DNS wire format: questions, compressed answers, error replies', () => {
  const q = query('WWW.Example.COM', { qtype: 28 });
  const p = dns.parseQuery(q);
  assert.equal(p.name, 'www.example.com');
  assert.equal(p.qtype, 28);
  assert.equal(p.response, false);

  const a = dns.parseAnswers(response(query('www.example.com'), { ip: '203.0.113.7' }));
  assert.deepEqual(a.ips, ['203.0.113.7']);
  assert.equal(a.rcode, 0);
  assert.equal(a.ttl, 300);

  const nx = dns.errorReply(q, dns.RCODE.NXDOMAIN);
  const np = dns.parseQuery(nx);
  assert.equal(np.id, 0x1234);
  assert.equal(np.response, true);
  assert.equal(np.name, 'www.example.com');
  assert.equal(nx.readUInt16BE(2) & 0xf, 3);
  assert.equal(nx.readUInt16BE(6), 0);

  // Malformed input never throws
  assert.equal(dns.parseQuery(Buffer.alloc(5)), null);
  const loop = Buffer.concat([query('a.b').subarray(0, 12), Buffer.from([0xc0, 0x0c, 0, 1, 0, 1])]);
  assert.equal(dns.parseQuery(loop).name, null);
  assert.deepEqual(dns.parseAnswers(Buffer.from('garbage-garbage')).ips, []);
});

test('site grouping, what gets logged, encrypted DNS names', () => {
  assert.equal(dns.baseDomain('rr3---sn-8pxuuxa-i5oe.googlevideo.com'), 'googlevideo.com');
  assert.equal(dns.baseDomain('i1-vnexpress.vnecdn.net'), 'vnecdn.net');
  assert.equal(dns.baseDomain('www.thegioididong.com.vn'), 'thegioididong.com.vn');
  assert.equal(dns.baseDomain('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(dns.baseDomain('someone.github.io'), 'someone.github.io');
  assert.equal(dns.baseDomain('example.com'), 'example.com');
  assert.ok(dns.loggable('www.example.com', 1));
  assert.ok(!dns.loggable('4.3.2.1.in-addr.arpa', 12));
  assert.ok(!dns.loggable('printer', 1));
  assert.ok(dns.isEncryptedDnsName('dns.google'));
  assert.ok(dns.isEncryptedDnsName('abc123.dns.nextdns.io'));
  assert.ok(dns.isEncryptedDnsName('use-application-dns.net'));
  assert.ok(!dns.isEncryptedDnsName('google.com'));
  assert.equal(dns.canonicalIp('2001:0db8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
  assert.equal(dns.canonicalIp('::ffff:10.8.0.2'), '10.8.0.2');
  assert.equal(endpointIp('203.0.113.5:51820'), '203.0.113.5');
  assert.equal(endpointIp('[2001:db8::5]:51820'), '2001:db8::5');
});

test('DNS server forwards over UDP and TCP, blocks encrypted DNS names, ignores strangers', async () => {
  const up = await fakeUpstream();
  const port = await freePort();
  const queries = [];
  let allow = true;
  const server = dns.createDnsServer({
    log: silent, port, upstreamPort: up.port, blockEncrypted: () => true,
    route: () => (allow ? { upstream: ['127.0.0.1'] } : null),
    onQuery: (q) => queries.push(q),
  });
  try {
    await server.setAddresses(['127.0.0.1']);
    assert.deepEqual(server.listening(), ['127.0.0.1']);

    const r = await ask(port, query('www.example.com', { id: 77 }));
    assert.ok(r, 'answered');
    assert.equal(r.readUInt16BE(0), 77);
    assert.deepEqual(dns.parseAnswers(r).ips, ['93.184.216.34']);
    assert.equal(queries[0].name, 'www.example.com');
    assert.deepEqual(queries[0].ips, ['93.184.216.34']);
    assert.equal(queries[0].blocked, false);

    const t = await askTcp(port, query('tcp.example.com', { id: 78 }));
    assert.equal(t.readUInt16BE(0), 78);
    assert.ok(up.seen.includes('tcp:tcp.example.com'));

    const b = await ask(port, query('dns.google'));
    assert.equal(b.readUInt16BE(2) & 0xf, dns.RCODE.NXDOMAIN);
    assert.equal(queries.at(-1).blocked, true);
    assert.ok(!up.seen.includes('dns.google'), 'blocked names never reach the upstream');

    allow = false;
    assert.equal(await ask(port, query('stranger.example.com'), 400), null);
    assert.equal(server.stats().dropped, 1);
  } finally {
    server.close();
    up.close();
  }
});

test('DNS server answers SERVFAIL when no upstream answers', async () => {
  const port = await freePort();
  const deadPort = await freePort();
  const server = dns.createDnsServer({ log: silent, port, upstreamPort: deadPort, route: () => ({ upstream: ['127.0.0.1'] }) });
  try {
    await server.setAddresses(['127.0.0.1']);
    const r = await ask(port, query('example.com'), 5000);
    assert.equal(r.readUInt16BE(2) & 0xf, dns.RCODE.SERVFAIL);
  } finally {
    server.close();
  }
});

test('conntrack event lines: TCP, UDP, ICMP and IPv6', () => {
  const tcp = parseConntrackLine('[1700000000.250000]\t[DESTROY] tcp      6 src=10.8.0.2 dst=93.184.216.34 sport=50432 dport=443 packets=12 bytes=1500 src=93.184.216.34 dst=203.0.113.10 sport=443 dport=50432 packets=10 bytes=9000 [ASSURED] mark=0 delta-time=30');
  assert.deepEqual(tcp, { ts: 1700000000250, proto: 'tcp', src: '10.8.0.2', dst: '93.184.216.34', sport: 50432, dport: 443, up: 1500, down: 9000, duration: 30000 });
  const udp = parseConntrackLine('[1700000001.000000]\t[DESTROY] udp      17 src=10.8.0.3 dst=142.250.1.1 sport=5000 dport=443 packets=3 bytes=4000 src=142.250.1.1 dst=203.0.113.10 sport=443 dport=5000 packets=2 bytes=200');
  assert.equal(udp.proto, 'udp');
  assert.equal(udp.down, 200);
  const icmp = parseConntrackLine('[1700000002.000000]\t[DESTROY] icmp     1 src=10.8.0.2 dst=8.8.8.8 type=8 code=0 id=7 packets=1 bytes=84 src=8.8.8.8 dst=203.0.113.10 type=0 code=0 id=7 packets=1 bytes=84');
  assert.equal(icmp.proto, 'icmp');
  assert.equal(icmp.dport, 0);
  const v6 = parseConntrackLine('[1700000003.000000]\t[DESTROY] tcp      6 src=fd42:42:42::2 dst=2001:0db8::1 sport=1 dport=22 packets=1 bytes=60 [UNREPLIED] src=2001:db8::1 dst=fd42:42:42::2 sport=22 dport=1 packets=0 bytes=0');
  assert.equal(v6.dst, '2001:db8::1');
  assert.equal(v6.down, 0);
  // Accounting off: no bytes fields, still a valid flow
  assert.equal(parseConntrackLine('[1700000004.0]\t[DESTROY] tcp 6 src=10.8.0.2 dst=1.2.3.4 sport=1 dport=80 src=1.2.3.4 dst=5.6.7.8 sport=80 dport=1').up, 0);
  assert.equal(parseConntrackLine('conntrack v1.4.6 (conntrack-tools): 3 flow events have been shown.'), null);
});

function fakeSpawn() {
  const procs = [];
  const spawn = (bin, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.args = args;
    child.kill = () => { child.emit('exit', null); };
    procs.push(child);
    return child;
  };
  return { spawn, procs };
}

test('flow watcher runs one conntrack for both address families and reports flows', async () => {
  const { spawn, procs } = fakeSpawn();
  const flows = [];
  const w = createFlowWatcher({ log: silent, spawn, onFlow: (f) => flows.push(f) });
  w.start();
  assert.equal(procs.length, 1);
  // No -f: conntrack 1.4.6 refuses it together with -E
  assert.deepEqual(procs[0].args, ['-E', '-e', 'DESTROY', '-o', 'timestamp', '-b', '8388608']);
  procs[0].stdout.write('[1700000000.0]\t[DESTROY] tcp 6 src=10.8.0.2 dst=1.2.3.4 sport=1 dport=443 packets=1 bytes=10 src=1.2.3.4 dst=5.6.7.8 sport=443 dport=1 packets=1 bytes=20\n');
  procs[0].stdout.write('[1700000001.0]\t[DESTROY] udp 17 src=fd42::2 dst=2606:4700::1 sport=5 dport=443 packets=1 bytes=30 src=2606:4700::1 dst=fd42::2 sport=443 dport=5 packets=1 bytes=40\n');
  await new Promise((r) => setImmediate(r));
  assert.equal(flows.length, 2);
  assert.equal(flows[1].dst, '2606:4700::1');
  assert.equal(w.status().events, 2);
  w.stop();
  assert.equal(w.status().running, false);
});

test('iptables rules for the DNS redirect and the encrypted DNS block', () => {
  const r4 = monitorRules({ redirect: [{ iface: 'wg0', v4: '10.8.0.1', v6: 'fd42::1', port: 53 }], blockEncrypted: ['wg0'] }, 4);
  assert.match(r4.nat, /^\*nat\n:WGUI-DNS - \[0:0\]\n/);
  assert.ok(r4.nat.includes('-A WGUI-DNS -i wg0 -p udp --dport 53 -j DNAT --to-destination 10.8.0.1:53'));
  assert.ok(r4.nat.includes('-A WGUI-DNS -i wg0 -p tcp --dport 53 -j DNAT --to-destination 10.8.0.1:53'));
  assert.ok(r4.filter.includes('-A WGUI-DNS-IN -i wg0 -d 10.8.0.1 -p udp --dport 53 -j ACCEPT'));
  assert.ok(r4.filter.includes('-A WGUI-DOH -p tcp --dport 853 -j REJECT --reject-with tcp-reset'));
  assert.ok(r4.filter.includes('-A WGUI-DOH -d 1.1.1.1 -p tcp --dport 443 -j REJECT --reject-with tcp-reset'));
  assert.ok(!r4.filter.includes('2606:4700'));
  const r6 = monitorRules({ redirect: [{ iface: 'wg0', v4: '10.8.0.1', v6: 'fd42::1', port: 53 }], blockEncrypted: ['wg0'] }, 6);
  assert.ok(r6.nat.includes('--to-destination [fd42::1]:53'));
  assert.ok(r6.filter.includes('-d 2606:4700:4700::1111'));
  // Off: chains are declared (so they get emptied) and hold no rules
  const off = monitorRules({}, 4);
  assert.equal(off.nat, '*nat\n:WGUI-DNS - [0:0]\nCOMMIT\n');
  assert.ok(!off.filter.includes('-A '));
});

// ----------------------------------------------------- monitor end to end
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-mon-'));
  const store = createStore(openDb(dir));
  store.insertInterface('wg0', { address: '10.8.0.1/24', address6: '', port: 51820, dns: '1.1.1.1' });
  const ifaceId = store.listInterfaces()[0].id;
  const mk = (name, address, extra = {}) => store.insertClient({
    name, address, private_key: 'x', public_key: `${name}-pk`.padEnd(44, '='), interface_id: ifaceId, ...extra,
  });
  return { dir, store, ifaceId, mk, vpn: { ifaces: () => store.listInterfaces() } };
}

test('monitor: logs lookups and connections per client, links addresses to domains, respects exclusions', async () => {
  const { store, mk, vpn } = setup();
  const alice = mk('Alice', '10.8.0.2/32');
  const bob = mk('Bob', '10.8.0.3/32', { monitor: 0 });
  const site = mk('Branch', '10.8.0.4/32', { routed_ips: '192.168.50.0/24' });
  const up = await fakeUpstream();
  const port = await freePort();
  const netMock = createMockMonitorNet();
  const { spawn, procs } = fakeSpawn();
  // Queries arrive from 127.0.0.1 in the test: the source port picks the client
  let source = '10.8.0.2';
  const monitor = createMonitor({
    config: { mock: false }, store, vpn, net: netMock, log: silent,
    dnsPort: port, upstreamPort: up.port, spawn,
    bindAddresses: () => ['127.0.0.1'], mapSource: (a) => (a === '127.0.0.1' ? source : a),
  });
  // Upstream is the interface DNS (1.1.1.1) in real life; here the fake resolver on 127.0.0.1
  for (const id of [alice, bob, site]) store.updateClient(id, { dns: '127.0.0.1' });
  try {
    await monitor.reconcile();
    assert.equal(monitor.state().dns, null, 'off by default');

    const st = await monitor.update({ enabled: true }, 'admin');
    assert.deepEqual(st.dns.listening, ['127.0.0.1']);
    assert.ok(netMock.calls.some(([k]) => k === 'accounting'));
    assert.equal(procs.length, 1);
    // The redirect only covers addresses the DNS server listens on: 10.8.0.1 is not one here
    assert.deepEqual(netMock.calls.filter(([k]) => k === 'sync').at(-1)[1], { redirect: [], blockEncrypted: ['wg0'], block: null });

    assert.ok(await ask(port, query('rr1---sn-abc.googlevideo.com')));
    assert.ok(await ask(port, query('rr1---sn-abc.googlevideo.com')));
    source = '10.8.0.3'; // Bob is left out
    assert.ok(await ask(port, query('secret.example.org')));
    source = '192.168.50.20'; // a device behind the branch router
    assert.ok(await ask(port, query('intranet.example.net')));

    // Alice then connects to the address the lookup returned
    procs[0].stdout.write(`[${Math.floor(Date.now() / 1000)}.0]\t[DESTROY] tcp 6 src=10.8.0.2 dst=93.184.216.34 sport=5 dport=443 packets=9 bytes=1000 src=93.184.216.34 dst=5.6.7.8 sport=443 dport=5 packets=9 bytes=50000 delta-time=12\n`);
    procs[0].stdout.write(`[${Math.floor(Date.now() / 1000)}.0]\t[DESTROY] udp 17 src=10.8.0.2 dst=1.1.1.1 sport=5 dport=53 packets=1 bytes=60 src=10.8.0.1 dst=10.8.0.2 sport=53 dport=5 packets=1 bytes=90\n`);
    procs[0].stdout.write(`[${Math.floor(Date.now() / 1000)}.0]\t[DESTROY] tcp 6 src=10.8.0.3 dst=8.8.4.4 sport=5 dport=443 packets=1 bytes=1 src=8.8.4.4 dst=5.6.7.8 sport=443 dport=5 packets=1 bytes=1\n`);
    await new Promise((r) => setImmediate(r));
    monitor.flush();

    const range = { from: Date.now() - HOUR, to: Date.now() + 1000 };
    const sites = store.monitorDomains({ ...range });
    assert.deepEqual(sites.rows.map((r) => [r.name, r.queries]).sort(), [['example.net', 1], ['googlevideo.com', 2]]);
    assert.equal(store.monitorDomains({ ...range, clientId: alice }).rows[0].name, 'googlevideo.com');
    assert.equal(store.monitorDomains({ ...range, clientId: site }).rows[0].name, 'example.net');
    assert.equal(store.monitorDomains({ ...range, clientId: bob }).total, 0, 'excluded client not logged');
    assert.equal(store.monitorDomains({ ...range, by: 'domain', q: 'SN-ABC' }).rows[0].name, 'rr1---sn-abc.googlevideo.com');
    assert.equal(store.monitorDomainClients({ ...range, name: 'googlevideo.com' })[0].client_name, 'Alice');

    const flows = store.monitorFlows({ ...range });
    assert.equal(flows.total, 1, 'DNS flows and excluded clients are skipped');
    assert.deepEqual(
      { dst: flows.rows[0].dst, port: flows.rows[0].port, domain: flows.rows[0].domain, up: flows.rows[0].up, down: flows.rows[0].down },
      { dst: '93.184.216.34', port: 443, domain: 'rr1---sn-abc.googlevideo.com', up: 1000, down: 50000 },
    );
    assert.equal(store.monitorFlows({ ...range, by: 'port' }).rows[0].port, 443);
    assert.equal(store.monitorFlows({ ...range, q: 'googlevideo' }).total, 1);

    // The timeline of Alice has the hour of lookups and the hour of traffic
    const tl = store.monitorTimeline({ clientId: alice, ...range });
    assert.ok(tl.some((i) => i.kind === 'dns' && i.top.includes('googlevideo.com')));
    assert.ok(tl.some((i) => i.kind === 'traffic' && i.down === 50000));

    // Notice for the share page
    assert.deepEqual(monitor.notice(), { domains: true, connections: true, retentionDays: 30, text: '' });
    await monitor.update({ notice: false }, 'admin');
    assert.equal(monitor.notice(), null);

    // Turning it off stops the DNS server and conntrack
    const off = await monitor.update({ enabled: false }, 'admin');
    assert.equal(off.dns, null);
    assert.equal(off.flows, null);
    assert.ok(store.listEvents({ type: 'monitor' }).some((e) => e.message === 'Monitoring turned off'));
  } finally {
    await monitor.stop();
    up.close();
  }
});

test('monitor redirects DNS only to addresses it listens on, and removes the redirect when it stops', async () => {
  const { store, vpn } = setup();
  const port = await freePort();
  const netMock = createMockMonitorNet();
  // The interface address is 127.0.0.1 here, so the DNS server can bind it
  store.saveInterface(store.listInterfaces()[0].id, { ...store.listInterfaces()[0], address: '127.0.0.1/8' });
  const s = store.listInterfaces()[0];
  assert.equal(s.address, '127.0.0.1/8');
  store.setSetting('monitoring', { enabled: true, flows: false });
  const monitor = createMonitor({ config: { mock: false }, store, vpn, net: netMock, log: silent, dnsPort: port });
  try {
    await monitor.reconcile();
    const sync = netMock.calls.filter(([k]) => k === 'sync').at(-1)[1];
    assert.deepEqual(sync.redirect, [{ iface: 'wg0', v4: '127.0.0.1', v6: null, port }]);
    assert.deepEqual(sync.blockEncrypted, ['wg0']);
    await monitor.update({ blockEncryptedDns: false }, 'admin');
    assert.deepEqual(netMock.calls.filter(([k]) => k === 'sync').at(-1)[1].blockEncrypted, []);
  } finally {
    await monitor.stop();
  }
  assert.deepEqual(netMock.calls.at(-1), ['sync', { redirect: [], blockEncrypted: [], block: null }]);
});

test('history outlives deleted clients; endpoint changes, retention and CSV', () => {
  const { store, mk } = setup();
  const id = mk('Laptop', '10.8.0.9/32');
  const t0 = Date.now() - 2 * HOUR;
  const sid = store.openConnSession(id, t0, '203.0.113.5:4000');
  store.addConnEndpoint(id, sid, t0, '203.0.113.5:4000');
  store.addConnEndpoint(id, sid, t0 + 30 * 60_000, '198.51.100.7:5000');
  store.closeConnSession(sid, t0 + HOUR, 10, 20);
  store.addDnsLog([{ clientId: id, hour: Math.floor(t0 / HOUR) * HOUR, domain: 'a.example.com', base: 'example.com', queries: 3, first: t0, last: t0 }]);
  store.addDnsLog([{ clientId: id, hour: Math.floor(t0 / HOUR) * HOUR, domain: 'a.example.com', base: 'example.com', queries: 2, first: t0 - 5, last: t0 + 5 }]);
  store.deleteClient(id);

  const range = { from: t0 - HOUR, to: Date.now() };
  const sessions = store.monitorSessions({ ...range });
  assert.equal(sessions.total, 1);
  assert.equal(sessions.rows[0].client_name, 'Laptop');
  assert.equal(sessions.rows[0].deleted, 1);
  assert.deepEqual(sessions.rows[0].endpoints.map((e) => e.endpoint), ['203.0.113.5:4000', '198.51.100.7:5000']);
  assert.equal(store.monitorSessions({ ...range, q: '198.51.100.7' }).total, 1, 'search finds a session by any of its IPs');
  assert.equal(store.monitorSessions({ ...range, q: '192.0.2.1' }).total, 0);
  const d = store.monitorDomains({ ...range });
  assert.equal(d.rows[0].queries, 5, 'same client, hour and domain add up');
  assert.equal(d.rows[0].first_seen, t0 - 5);
  const tl = store.monitorTimeline({ clientId: id, ...range });
  assert.deepEqual(tl.filter((i) => i.kind === 'roam').map((i) => i.endpoint), ['198.51.100.7:5000'], 'the first IP is on the connect line only');
  assert.deepEqual({ ...store.clientLabel(id) }, { name: 'Laptop', deleted: 1 });

  // Retention follows the setting
  store.setSetting('monitoring', { retentionDays: 1 });
  store.addDnsLog([{ clientId: id, hour: Math.floor((Date.now() - 3 * DAY) / HOUR) * HOUR, domain: 'old.example.com', base: 'example.com', queries: 1, first: 1, last: 1 }]);
  store.purge();
  assert.equal(store.monitorDomains({ from: 0, to: Date.now(), by: 'domain' }).rows.map((r) => r.name).join(), 'a.example.com');

  // The activity log, with the same filters (the client is deleted: its name still shows)
  store.addEvent('client.update', 'Client "Laptop" updated: note', { clientId: id, actor: 'admin' });
  store.addEvent('auth.login', 'admin signed in from 127.0.0.1', { actor: 'admin' });
  const evRange = { from: Date.now() - HOUR, to: Date.now() + 1000 };
  const ev = store.monitorEvents({ ...evRange, clientId: id });
  assert.equal(ev.total, 1);
  assert.equal(ev.rows[0].client_name, 'Laptop');
  assert.equal(store.monitorEvents({ ...evRange, type: 'auth' }).total, 1);
  assert.equal(store.monitorEvents({ ...evRange, q: 'signed in' }).rows[0].type, 'auth.login');

  // CSV: quoted when needed, formulas neutralised, BOM for Excel
  const out = csv(['a', 'b'], [['=cmd()', 'x,y'], ['-12', 'say "hi"']]);
  assert.equal(out, '﻿a,b\r\n\'=cmd(),"x,y"\r\n-12,"say ""hi"""\r\n');
});
