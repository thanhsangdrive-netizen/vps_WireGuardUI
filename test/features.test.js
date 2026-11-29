'use strict';

// End-to-end tests over HTTP: the real app handler, a fake WireGuard controller.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const auth = require('../server/auth');
const totp = require('../server/totp');
const qr = require('../server/qr');
const { openDb } = require('../server/db');
const { createStore } = require('../server/store');
const { createVpn } = require('../server/vpn');
const { createCollector } = require('../server/collector');
const { createApp } = require('../server/app');

const silent = { info() {}, warn() {}, error() {} };
const ADMIN_PASSWORD = 'correct horse battery';

function fakeController() {
  const state = { up: new Set(), files: new Map(), firewall: new Map() };
  return {
    state,
    mock: true,
    isUp: (i) => state.up.has(i),
    readConfig: (i) => state.files.get(i) || null,
    async writeConfig(i, t) { state.files.set(i, t); },
    async backupConfig() { return null; },
    async start(i) { state.up.add(i); },
    async stop(i) { state.up.delete(i); },
    async restart(i) { state.up.add(i); },
    async sync() {},
    async syncRoutes() {},
    async syncFirewall(i, rules) { state.firewall.set(i, rules); },
    async remove(i) { state.up.delete(i); state.files.delete(i); },
    async dump(i) { return { up: state.up.has(i), peers: [] }; },
    async detectWanIface() { return 'eth0'; },
  };
}

let hashCache = null;
async function startApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgui-e2e-'));
  const store = createStore(openDb(dir));
  const controller = fakeController();
  const config = {
    version: 'test', mock: true, demo: false, dataDir: dir, sessionDays: 1, trustProxy: false, pollMs: 5000,
    defaults: { iface: 'wg0', host: 'vpn.test', port: 51820, address: '10.8.0.1/24', address6: '', dns: '1.1.1.1', mtu: null, keepalive: 25, allowedIps: '0.0.0.0/0', wanIface: '' },
  };
  const vpn = createVpn({ config, store, controller, log: silent });
  await vpn.init();
  const collector = createCollector({ config, store, vpn, log: silent });
  hashCache = hashCache || await auth.hashPassword(ADMIN_PASSWORD);
  store.createUser('admin', hashCache);
  const server = http.createServer(createApp({ config, store, vpn, collector, log: silent }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, store, vpn, controller, config, close: () => new Promise((r) => server.close(r)) };
}

/** A tiny browser: keeps cookies, never follows redirects. */
function browser(base) {
  const jar = new Map();
  async function req(method, p, body) {
    const headers = { 'X-Requested-With': 'wireguard-ui' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(p.startsWith('http') ? p : base + p, {
      method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie()) {
      const kv = c.split(';')[0];
      const i = kv.indexOf('=');
      const k = kv.slice(0, i);
      const v = kv.slice(i + 1);
      if (!v || /Max-Age=0/i.test(c)) jar.delete(k); else jar.set(k, v);
    }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : type.startsWith('image/png') ? Buffer.from(await res.arrayBuffer()) : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return {
    jar,
    get: (p) => req('GET', p),
    post: (p, b = {}) => req('POST', p, b),
    put: (p, b = {}) => req('PUT', p, b),
    del: (p) => req('DELETE', p),
    login: () => req('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD }),
  };
}

// ------------------------------------------------------------ QR, links, expiry
test('QR code PNG, one-time share links and expiry with a time', async () => {
  const app = await startApp();
  try {
    const b = browser(app.base);
    assert.equal((await b.login()).status, 200);
    const c = app.vpn.createClient({ name: 'Phone' }, 'test');

    const png = await b.get(`/api/clients/${c.id}/qr.png`);
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.deepEqual([...png.data.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // One-time link: previews cannot claim it, the first browser can, a second one cannot
    const share = await b.post(`/api/clients/${c.id}/share`, { hours: 24, oneTime: true });
    assert.equal(share.data.oneTime, true);
    const token = share.data.path.split('/').pop();
    const phone = browser(app.base);
    const other = browser(app.base);
    assert.equal((await other.get(`/api/share/${token}/qr.svg`)).status, 404);
    const opened = await phone.get(`/api/share/${token}`);
    assert.equal(opened.status, 200);
    assert.ok(opened.data.expiresAt <= Date.now() + 15 * 60_000 + 1000);
    assert.equal((await phone.get(`/api/share/${token}/qr.png`)).status, 200);
    assert.equal((await phone.get(`/api/share/${token}/config`)).status, 200);
    assert.equal((await other.get(`/api/share/${token}`)).status, 404);

    // A normal link keeps working for everyone
    const normal = (await b.post(`/api/clients/${c.id}/share`, { hours: 1 })).data.path.split('/').pop();
    assert.equal((await other.get(`/api/share/${normal}`)).status, 200);
    assert.equal((await phone.get(`/api/share/${normal}`)).status, 200);

    // Expiry keeps minutes, and the client is cut off right after it
    const at = Date.now() + 90 * 60_000;
    const upd = await b.put(`/api/clients/${c.id}`, { expiresAt: at });
    assert.equal(upd.status, 200);
    assert.equal(app.store.getClient(c.id).expires_at, at);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------ two-factor
test('two-factor sign-in: setup, codes, replay, recovery codes, disable', async () => {
  const app = await startApp();
  try {
    const b = browser(app.base);
    await b.login();
    assert.equal((await b.post('/api/auth/2fa/setup', { password: 'wrong' })).status, 400);
    const setup = await b.post('/api/auth/2fa/setup', { password: ADMIN_PASSWORD });
    assert.match(setup.data.uri, /^otpauth:\/\/totp\//);
    assert.equal((await b.post('/api/auth/2fa/enable', { code: '000000' })).status, 400);
    const enabled = await b.post('/api/auth/2fa/enable', { code: totp.totp(setup.data.secret) });
    assert.equal(enabled.status, 200);
    const codes = enabled.data.recoveryCodes;
    assert.equal(codes.length, 10);

    // Password alone is not enough any more
    const c = browser(app.base);
    const step1 = await c.login();
    assert.equal(step1.data.twoFactor, true);
    assert.equal((await c.get('/api/clients')).status, 401);
    // The code used to turn 2FA on cannot be replayed
    assert.equal((await c.post('/api/auth/login/2fa', { ticket: step1.data.ticket, code: totp.totp(setup.data.secret) })).status, 401);
    const ok = await c.post('/api/auth/login/2fa', { ticket: step1.data.ticket, code: totp.totp(setup.data.secret, Date.now() + 30_000) });
    assert.equal(ok.status, 200);
    assert.equal((await c.get('/api/clients')).status, 200);

    // Recovery codes work once each, in any letter case
    const d = browser(app.base);
    const s2 = await d.login();
    assert.equal((await d.post('/api/auth/login/2fa', { ticket: s2.data.ticket, code: codes[0].toUpperCase() })).status, 200);
    const e = browser(app.base);
    const s3 = await e.login();
    assert.equal((await e.post('/api/auth/login/2fa', { ticket: s3.data.ticket, code: codes[0] })).status, 401);

    // Too many wrong codes end the attempt
    const f = browser(app.base);
    const s4 = await f.login();
    let last;
    for (let i = 0; i < 5; i++) last = await f.post('/api/auth/login/2fa', { ticket: s4.data.ticket, code: '000000' });
    assert.equal(last.data.restart, true);
    assert.equal((await f.post('/api/auth/login/2fa', { ticket: s4.data.ticket, code: codes[1] })).status, 401);

    // Turning it off needs the password and a code
    assert.equal((await d.post('/api/auth/2fa/disable', { password: ADMIN_PASSWORD, code: '111111' })).status, 400);
    const off = await d.post('/api/auth/2fa/disable', { password: ADMIN_PASSWORD, code: codes[2] });
    assert.equal(off.data.enabled, false);
    assert.equal((await browser(app.base).login()).data.user.username, 'admin');
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------ single sign-on
function fakeOidcProvider() {
  const codes = new Map(); // code -> { challenge, email, verified }
  let next = { email: 'alice@example.com', verified: true, sub: 'u-1' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const base = `http://127.0.0.1:${server.address().port}`;
    if (url.pathname === '/.well-known/openid-configuration') {
      return send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, userinfo_endpoint: `${base}/userinfo` });
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const p = new URLSearchParams(body);
        const entry = codes.get(p.get('code'));
        const challenge = crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64url');
        if (!entry || p.get('client_secret') !== 'shh' || entry.challenge !== challenge) return send(400, { error: 'invalid_grant' });
        codes.delete(p.get('code'));
        return send(200, { access_token: `at-${p.get('code')}`, token_type: 'Bearer', who: entry.who });
      });
      return undefined;
    }
    if (url.pathname === '/userinfo') {
      const tok = String(req.headers.authorization || '').replace('Bearer at-', '');
      const who = tokens.get(tok);
      if (!who) return send(401, { error: 'invalid_token' });
      return send(200, { sub: who.sub, email: who.email, email_verified: who.verified });
    }
    return send(404, {});
  });
  const tokens = new Map();
  return {
    server,
    set(who) { next = who; },
    /** Plays the provider's login page: approve the request in `authUrl`. */
    approve(authUrl) {
      const u = new URL(authUrl);
      const code = crypto.randomBytes(8).toString('hex');
      codes.set(code, { challenge: u.searchParams.get('code_challenge'), who: next });
      tokens.set(code, next);
      return { code, state: u.searchParams.get('state'), redirect: u.searchParams.get('redirect_uri') };
    },
  };
}

test('single sign-on: OIDC with PKCE, allow-list, state checks', async () => {
  const app = await startApp();
  const idp = fakeOidcProvider();
  await new Promise((r) => idp.server.listen(0, '127.0.0.1', r));
  const issuer = `http://127.0.0.1:${idp.server.address().port}`;
  try {
    const admin = browser(app.base);
    await admin.login();
    assert.equal((await admin.post('/api/sso/providers', { type: 'oidc', clientId: 'wg', clientSecret: 'shh', issuer, allowed: '' })).status, 400);
    const added = await admin.post('/api/sso/providers', { type: 'oidc', label: 'Company', clientId: 'wg', clientSecret: 'shh', issuer, allowed: '@example.com, bob@other.org' });
    assert.equal(added.status, 200);
    assert.equal(added.data.hasSecret, true);
    assert.equal(added.data.clientSecret, undefined);
    const pub = await browser(app.base).get('/api/auth/sso');
    assert.deepEqual(pub.data.map((p) => p.label), ['Company']);

    async function signIn(b) {
      const start = await b.get(`/api/auth/sso/${added.data.id}/start`);
      assert.equal(start.status, 302);
      const { code, state, redirect } = idp.approve(start.headers.get('location'));
      assert.equal(redirect, `${app.base}/api/auth/sso/callback`);
      return b.get(`/api/auth/sso/callback?code=${code}&state=${state}`);
    }

    // Allowed domain: account is created and signed in
    const alice = browser(app.base);
    const r1 = await signIn(alice);
    assert.equal(r1.headers.get('location'), '/#/dashboard');
    const me = await alice.get('/api/auth/me');
    assert.equal(me.data.user.username, 'alice@example.com');
    assert.equal(me.data.user.sso, true);
    // SSO accounts have no password to log in with
    assert.equal((await browser(app.base).post('/api/auth/login', { username: 'alice@example.com', password: 'sso$no-password' })).status, 401);

    // Not on the allow-list
    idp.set({ email: 'mallory@evil.test', verified: true, sub: 'u-2' });
    const mallory = browser(app.base);
    const r2 = await signIn(mallory);
    assert.match(r2.headers.get('location'), /sso_error=.*not%20allowed/);
    assert.equal((await mallory.get('/api/auth/me')).data.user, null);

    // Unverified address does not count
    idp.set({ email: 'bob@other.org', verified: false, sub: 'u-3' });
    assert.match((await signIn(browser(app.base))).headers.get('location'), /sso_error=/);

    // A callback without the browser's state cookie is refused (login CSRF)
    idp.set({ email: 'carol@example.com', verified: true, sub: 'u-4' });
    const victim = browser(app.base);
    const attacker = browser(app.base);
    const start = await attacker.get(`/api/auth/sso/${added.data.id}/start`);
    const { code, state } = idp.approve(start.headers.get('location'));
    const forged = await victim.get(`/api/auth/sso/callback?code=${code}&state=${state}`);
    assert.match(forged.headers.get('location'), /sso_error=/);
    assert.equal((await victim.get('/api/auth/me')).data.user, null);

    // Admin sees and can remove SSO accounts
    const list = await admin.get('/api/sso');
    assert.deepEqual(list.data.users.map((u) => u.username), ['alice@example.com']);
    assert.equal((await admin.del(`/api/sso/users/${list.data.users[0].id}`)).status, 200);
    assert.equal((await alice.get('/api/clients')).status, 401);
  } finally {
    await app.close();
    await new Promise((r) => idp.server.close(r));
  }
});

// ------------------------------------------------------------ metrics
test('metrics: off by default, bearer token, Prometheus and JSON formats', async () => {
  const app = await startApp();
  try {
    const admin = browser(app.base);
    await admin.login();
    app.vpn.createClient({ name: 'Quote " and \\ backslash' }, 'test');
    const anon = browser(app.base);
    assert.equal((await anon.get('/api/metrics/prometheus')).status, 404);
    await admin.put('/api/metrics/settings', { enabled: true });
    assert.equal((await anon.get('/api/metrics/json')).status, 401);
    const { token } = (await admin.post('/api/metrics/token')).data;
    assert.match(token, /^wgm_/);

    const scrape = await fetch(`${app.base}/api/metrics/prometheus`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(scrape.status, 200);
    assert.match(scrape.headers.get('content-type'), /text\/plain; version=0\.0\.4/);
    const text = await scrape.text();
    assert.match(text, /^# TYPE wireguard_sent_bytes counter$/m);
    assert.match(text, /^wireguard_configured_peers\{interface="wg0"\} 1$/m);
    assert.match(text, /name="Quote \\" and \\\\ backslash"/);

    const js = await fetch(`${app.base}/api/metrics/json`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
    assert.equal(js.totals.configuredPeers, 1);
    assert.equal(js.clients[0].interface, 'wg0');

    // A replaced token stops working; a signed-in admin can always read
    await admin.post('/api/metrics/token');
    assert.equal((await fetch(`${app.base}/api/metrics/json`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);
    assert.equal((await admin.get('/api/metrics/json')).status, 200);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------ client firewall
test('client firewall: parse, normalise, chain rules and live sync', async () => {
  const fw = require('../server/firewall');
  const wg = require('../server/wireguard');
  assert.equal(fw.normalizeRules('192.168.1.10:443\n any:443/tcp, 192.168.1.10:443'), '192.168.1.10:443, any:443/tcp');
  assert.equal(fw.normalizeRules(''), null);
  assert.equal(fw.formatEntry(fw.parseEntry('[FD00::5]:22-23/TCP')), '[fd00::5]:22-23/tcp');
  for (const bad of ['any', '10.0.0.1:0', '10.0.0.1:443/icmp', 'hello', '10.0.0.0/33', '10.0.0.1:5-1']) {
    assert.throws(() => fw.parseEntry(bad), undefined, bad);
  }

  const app = await startApp();
  try {
    const admin = browser(app.base);
    await admin.login();
    const c = app.vpn.createClient({ name: 'Contractor' }, 'test');
    const open = app.vpn.createClient({ name: 'Staff' }, 'test');
    const bad = await admin.put(`/api/clients/${c.id}`, { firewall: '192.168.1.0/24, nonsense' });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.field, 'firewall');
    const ok = await admin.put(`/api/clients/${c.id}`, { firewall: '192.168.1.0/24\n10.0.0.5:443/tcp' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.client.firewall, '192.168.1.0/24, 10.0.0.5:443/tcp');

    // Applied live (no restart) to the interface chain
    const rules = app.controller.state.firewall.get('wg0');
    assert.equal(rules.restricted, 1);
    const ip4 = c.address.split('/')[0];
    assert.deepEqual(rules.v4, [
      '-m conntrack --ctstate RELATED,ESTABLISHED -j RETURN',
      `-s ${ip4} -d 1.1.1.1/32 -p tcp --dport 53 -j RETURN`,
      `-s ${ip4} -d 1.1.1.1/32 -p udp --dport 53 -j RETURN`,
      // the server's own tunnel address answers DNS when monitoring redirects lookups to it
      `-s ${ip4} -d 10.8.0.1/32 -p tcp --dport 53 -j RETURN`,
      `-s ${ip4} -d 10.8.0.1/32 -p udp --dport 53 -j RETURN`,
      `-s ${ip4} -d 192.168.1.0/24 -j RETURN`,
      `-s ${ip4} -d 10.0.0.5/32 -p tcp --dport 443 -j RETURN`,
      `-s ${ip4} -j DROP`,
    ]);
    assert.ok(!rules.v4.some((r) => r.includes(open.address.split('/')[0])), 'unrestricted clients are not in the chain');

    // The same rules are written into PostUp so they hold from boot
    const conf = app.controller.state.files.get('wg0');
    assert.match(conf, new RegExp(`iptables -w -A WGUI-%i -s ${ip4.replace(/\./g, '\\.')} -j DROP`));
    assert.match(conf, /iptables -w -I FORWARD -i %i -j WGUI-%i/);
    assert.match(conf, /PostDown = .*iptables -w -X WGUI-%i 2>\/dev\/null \|\| true/);

    // Disabled clients drop out; clearing the rules lifts the restriction
    await admin.post(`/api/clients/${c.id}/disable`);
    assert.equal(app.controller.state.firewall.get('wg0').restricted, 0);
    await admin.post(`/api/clients/${c.id}/enable`);
    await admin.put(`/api/clients/${c.id}`, { firewall: '' });
    assert.deepEqual(app.controller.state.firewall.get('wg0').v4, []);

    // Backups keep the rules
    await admin.put(`/api/clients/${c.id}`, { firewall: '192.168.1.0/24' });
    const backup = (await admin.get('/api/backup')).data;
    const saved = backup.interfaces[0].clients.find((x) => x.name === 'Contractor');
    assert.equal(saved.firewall, '192.168.1.0/24');
    assert.equal(wg.clientChainRules({ dns: '' }, [{ enabled: 1, firewall: '192.168.1.0/24', address: '10.8.0.9/32' }]).restricted, 1);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------ one-line setup
test('one-line setup commands: one use, POST only, scripts carry the profile', async () => {
  const connect = require('../server/connect');
  const app = await startApp();
  try {
    const admin = browser(app.base);
    await admin.login();
    const c = app.vpn.createClient({ name: "Bob's Laptop" }, 'test');
    const res = await admin.post(`/api/clients/${c.id}/connect-command`);
    assert.equal(res.status, 200);
    assert.match(res.data.linux, /^curl -fsSL -X POST 'http:\/\/127\.0\.0\.1:\d+\/api\/connect\/[\w-]+\/linux' \| sudo bash$/);
    assert.match(res.data.windows, /^powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand [A-Za-z0-9+/=]+$/);
    const decoded = Buffer.from(res.data.windows.split(' ').pop(), 'base64').toString('utf16le');
    assert.equal(decoded, res.data.windowsSource);
    assert.match(decoded, /curl\.exe/);
    assert.equal(res.data.secure, false);
    const url = /'(http[^']+)'/.exec(res.data.linux)[1];
    const token = url.split('/').slice(-2)[0];

    // A link preview (GET) does not use it up
    const peek = await fetch(url);
    assert.match(await peek.text(), /one-time setup link/);

    // curl sends no X-Requested-With header: the POST still works, once
    const script = await fetch(url, { method: 'POST' }).then((r) => r.text());
    assert.match(script, /^#!\/usr\/bin\/env bash/);
    assert.match(script, /NAME=bob-s-laptop/);
    assert.ok(script.includes(`PrivateKey = ${app.store.getClient(c.id).private_key}`));
    const again = await fetch(url, { method: 'POST' }).then((r) => r.text());
    assert.match(again, /already been used/);
    assert.doesNotMatch(again, /PrivateKey/);
    // ...and the same token cannot be reused for the other system either
    const win = await fetch(url.replace('/linux', '/windows'), { method: 'POST' }).then((r) => r.text());
    assert.match(win, /already been used/);

    // The Windows script for a fresh command
    const w = (await admin.post(`/api/clients/${c.id}/connect-command`)).data;
    const wurl = /'(http[^']+)'/.exec(w.windowsSource)[1];
    const ps = await fetch(wurl, { method: 'POST' }).then((r) => r.text());
    assert.match(ps, /\$name = 'bob-s-laptop'/);
    assert.match(ps, /installtunnelservice/);
    assert.match(ps, /WireGuard LLC/);
    // How to turn the VPN off and on again: in the API answer and printed by each script
    assert.deepEqual(w.toggle.linux, { off: 'sudo systemctl disable --now wg-quick@bob-s-laptop', on: 'sudo systemctl enable --now wg-quick@bob-s-laptop' });
    assert.equal(w.toggle.windows.off, '& "$env:ProgramFiles\\WireGuard\\wireguard.exe" /uninstalltunnelservice bob-s-laptop');
    assert.equal(w.toggle.windows.on, '& "$env:ProgramFiles\\WireGuard\\wireguard.exe" /installtunnelservice "$env:ProgramData\\WireGuard UI\\bob-s-laptop.conf"');
    assert.match(w.toggle.macos.off, /^sudo launchctl disable system\/com\.wireguard-ui\.bob-s-laptop; sudo env PATH="\$\(brew --prefix\)\/bin:\$PATH" wg-quick down bob-s-laptop$/);
    assert.ok(script.includes(`OFF='${w.toggle.linux.off}'`) && script.includes(`ON='${w.toggle.linux.on}'`));
    assert.ok(ps.includes(`Write-Host 'Turn off:       ${w.toggle.windows.off}'`));
    assert.ok(ps.includes(`Write-Host 'Turn on again:  ${w.toggle.windows.on}'`));
    // wg.exe errors until the tunnel is up; under 'Stop' PowerShell 5.1 would abort on them
    assert.match(ps, /\$ErrorActionPreference = 'Continue'\r?\n\s*\$hs = & \$wgCli show \$name latest-handshakes 2>\$null\r?\n\s*\$ErrorActionPreference = 'Stop'/);

    // macOS: runs as the user (no sudo in the pipe), bash 3.2 friendly, whole script read first
    const mac = (await admin.post(`/api/clients/${c.id}/connect-command`)).data;
    assert.match(mac.macos, /^curl -fsSL -X POST 'http:\/\/127\.0\.0\.1:\d+\/api\/connect\/[\w-]+\/macos' \| bash$/);
    const macUrl = /'(http[^']+)'/.exec(mac.macos)[1];
    const sh = await fetch(macUrl, { method: 'POST' }).then((r) => r.text());
    assert.match(sh, /uname -s\)" = "Darwin"/);
    assert.match(sh, /open -a WireGuard/);
    assert.match(sh, /brew install wireguard-tools/);
    assert.match(sh, /macappstore:\/\/apps\.apple\.com\/app\/id1451685025/);
    assert.match(sh, /\nmain\(\) \{\n[\s\S]*\n\}\nmain "\$@"\n$/);
    assert.ok(sh.includes(`'${mac.toggle.macos.off}' '${mac.toggle.macos.on}'`));
    assert.match(sh, /launchctl enable "system\/com\.wireguard-ui\.\$NAME"/);
    assert.ok(sh.includes(`PrivateKey = ${app.store.getClient(c.id).private_key}`));
    assert.match(await fetch(macUrl, { method: 'POST' }).then((r) => r.text()), /already been used/);
    const events = (await admin.get('/api/events?type=client&limit=5')).data.map((e) => e.message);
    assert.ok(events.some((m) => /one-line command \(macOS\)/.test(m)));

    // The person with a share link can make commands too, never outliving the link
    const share = (await admin.post(`/api/clients/${c.id}/share`, { hours: 1 })).data;
    const shareToken = share.path.split('/').pop();
    const visitor = browser(app.base);
    assert.equal((await visitor.post(`/api/share/${'x'.repeat(32)}/connect-command`)).status, 404);
    const fromShare = await visitor.post(`/api/share/${shareToken}/connect-command`);
    assert.equal(fromShare.status, 200);
    assert.ok(fromShare.data.expiresAt <= share.expiresAt);
    const shareMacUrl = /'(http[^']+)'/.exec(fromShare.data.macos)[1];
    assert.match(await fetch(shareMacUrl, { method: 'POST' }).then((r) => r.text()), /PrivateKey = /);
    // One-time share links: only the browser that opened the page may make commands
    const once = (await admin.post(`/api/clients/${c.id}/share`, { hours: 24, oneTime: true })).data.path.split('/').pop();
    const owner = browser(app.base);
    await owner.get(`/api/share/${once}`);
    assert.equal((await browser(app.base).post(`/api/share/${once}/connect-command`)).status, 404);
    const ownCmd = await owner.post(`/api/share/${once}/connect-command`);
    assert.equal(ownCmd.status, 200);
    assert.ok(ownCmd.data.expiresAt <= Date.now() + 15 * 60_000 + 1000);
    // Bounded per share link
    let last;
    for (let i = 0; i < 20; i++) last = await visitor.post(`/api/share/${shareToken}/connect-command`);
    assert.equal(last.status, 429);

    // Unknown tokens and device-key clients
    assert.match(await fetch(url.replace(token, 'x'.repeat(32)), { method: 'POST' }).then((r) => r.text()), /already been used or has expired/);
    const own = app.vpn.createClient({ name: 'Own', publicKey: require('../server/wireguard').generateKeyPair().publicKey }, 'test');
    assert.equal((await admin.post(`/api/clients/${own.id}/connect-command`)).status, 409);

    // Pins come from the panel's own certificate
    assert.equal(connect.certPins(''), null);
    assert.equal(connect.tunnelName('???', 7), 'wg-client-7');
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------ onboarding
test('setup guide opens by itself only on a fresh install until finished or closed', async () => {
  const app = await startApp();
  try {
    const admin = browser(app.base);
    await admin.login();
    assert.deepEqual((await admin.get('/api/onboarding')).data, { done: false, dismissed: false, autoOpen: true });
    // Closing it means "not now"
    assert.equal((await admin.put('/api/onboarding', { dismissed: true })).data.autoOpen, false);
    await admin.put('/api/onboarding', { dismissed: false });
    // An install that already has clients (import, restore) doesn't get it on its own
    app.vpn.createClient({ name: 'Existing' }, 'test');
    assert.equal((await admin.get('/api/onboarding')).data.autoOpen, false);
    const done = (await admin.put('/api/onboarding', { done: true })).data;
    assert.equal(done.done, true);
    assert.equal((await browser(app.base).get('/api/onboarding')).status, 401);
  } finally {
    await app.close();
  }
});

test('PNG encoder writes valid chunks', () => {
  const zlib = require('node:zlib');
  const png = qr.toPng('hello');
  let off = 8;
  const types = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('ascii', off + 4, off + 8);
    assert.equal(png.readUInt32BE(off + 8 + len), qr.crc32(png.subarray(off + 4, off + 8 + len)));
    if (type === 'IDAT') {
      const w = png.readUInt32BE(16);
      assert.equal(zlib.inflateSync(png.subarray(off + 8, off + 8 + len)).length, (Math.ceil(w / 8) + 1) * w);
    }
    types.push(type);
    off += 12 + len;
  }
  assert.deepEqual(types, ['IHDR', 'IDAT', 'IEND']);
});

module.exports = { startApp, browser, fakeController };
