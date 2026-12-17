'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HttpError, send, isHttps, parseCookies, appendCookie } = require('./http');
const auth = require('./auth');
const qr = require('./qr');
const totp = require('./totp');
const { createSso } = require('./sso');
const { createMetrics } = require('./metrics');
const connect = require('./connect');
const { exitOnline } = require('./exit');
const wgLib = require('./wireguard');
const { registerHoneyRoutingRoutes } = require('./honey-routing');
const { registerDockerRoutes } = require('./docker-manager');
const { MIN, HOUR, DAY } = require('./store');

const RANGES = {
  '1h': { bucket: MIN, count: 60 },
  '24h': { bucket: 15 * MIN, count: 96 },
  '7d': { bucket: HOUR, count: 168 },
  '30d': { bucket: DAY, count: 30 },
  '90d': { bucket: DAY, count: 90 },
};

/** Browser timezone offset (Date#getTimezoneOffset minutes) -> ms to add to UTC. */
function tzShift(q) {
  const v = Number(q);
  return Number.isFinite(v) && Math.abs(v) <= 14 * 60 ? -v * MIN : 0;
}

function fileSlug(name, id) {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9_=+.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 15).replace(/-+$/, '');
  return slug || `client-${id}`;
}

function registerRoutes(router, { config, store, vpn, collector, updater = null, monitor = null, log = console }) {
  const guard = auth.createLoginGuard();
  const sso = createSso({ store, config, log });
  registerHoneyRoutingRoutes(router, { config, vpn, store, log });
  registerDockerRoutes(router, { config, log });

  async function applySafe(opts) {
    try {
      await vpn.apply(opts);
      return null;
    } catch (err) {
      return `Saved, but WireGuard could not apply the change: ${err.message}`;
    }
  }

  // --------------------------------------------------------------- DTOs
  /** client id -> the internet exit it goes through, and exit id -> how many devices use it. */
  function exitUsage() {
    const via = new Map();
    const users = new Map();
    for (const { plan } of vpn.exitPlans()) {
      users.set(plan.exit.id, plan.users.length);
      for (const u of plan.users) via.set(u.id, plan.exit);
    }
    return { via, users };
  }

  function clientDto(c, { withHistory = false, ifaceNames = null, groups = null, exits = null } = {}) {
    const l = collector.live(c.id);
    const ex = exits || exitUsage();
    const p = collector.pendingTotals(c.id);
    const names = ifaceNames || new Map(vpn.ifaces().map((s) => [s.id, s.iface]));
    const g = c.group_id ? (groups ? groups.get(c.group_id) : store.getGroup(c.group_id)) : null;
    const dto = {
      id: c.id,
      interfaceId: c.interface_id,
      interfaceName: names.get(c.interface_id) || '',
      groupId: g ? g.id : null,
      groupName: g ? g.name : null,
      groupColor: g ? g.color : null,
      groupKind: g ? g.kind : null,
      name: c.name,
      note: c.note,
      enabled: !!c.enabled,
      disabledReason: c.disabled_reason,
      address: c.address,
      address6: c.address6,
      publicKey: c.public_key,
      keyMode: c.private_key ? 'server' : 'device',
      hasPresharedKey: !!c.preshared_key,
      allowedIps: c.allowed_ips,
      routedIps: c.routed_ips,
      firewall: c.firewall,
      monitor: !!c.monitor,
      dns: c.dns,
      keepalive: c.keepalive,
      mtu: c.mtu,
      peerEndpoint: c.peer_endpoint,
      peerKeepalive: c.peer_keepalive,
      expiresAt: c.expires_at,
      quotaBytes: c.quota_bytes,
      quotaUsed: c.quota_used + p.down + p.up,
      quotaPeriod: c.quota_period,
      quotaPeriodStart: c.quota_period_start,
      totalDown: c.tx_total + p.down,
      totalUp: c.rx_total + p.up,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      online: !!(c.enabled && l && l.online),
      lastHandshake: (l && l.handshake) || c.last_handshake,
      endpoint: (l && l.endpoint) || c.last_endpoint,
      downRate: l && c.enabled ? l.downRate : 0,
      upRate: l && c.enabled ? l.upRate : 0,
      shareLinks: store.countShareLinks(c.id),
      // An internet exit: who uses it ('all' or ['g:1', 'c:7']) and whether they fall back
      exit: c.exit_for !== null && c.exit_for !== undefined ? {
        for: c.exit_for === 'all' ? 'all' : c.exit_for.split(',').filter(Boolean),
        fallback: !!c.exit_fallback,
        users: ex.users.get(c.id) || 0,
        online: exitOnline(c, l),
      } : null,
    };
    const via = ex.via.get(c.id);
    if (via) {
      const vl = collector.live(via.id);
      dto.exitVia = { id: via.id, name: via.name, online: exitOnline(via, vl), fallback: !!via.exit_fallback };
    }
    if (withHistory) dto.history = l ? l.history : [];
    return dto;
  }

  function rangeWindow(rangeName, shift) {
    const r = RANGES[rangeName] || RANGES['24h'];
    const now = Date.now();
    const endB = Math.floor((now + shift) / r.bucket);
    const startB = endB - r.count + 1;
    return {
      range: RANGES[rangeName] ? rangeName : '24h',
      bucket: r.bucket,
      from: startB * r.bucket - shift,
      to: (endB + 1) * r.bucket - shift,
      table: r.bucket < HOUR ? 'traffic_1m' : 'traffic_1h',
    };
  }

  const sumSeries = (pts) => pts.reduce((a, p) => ({ down: a.down + p.down, up: a.up + p.up }), { down: 0, up: 0 });

  function clientNames() {
    return new Map(store.listClients().map((c) => [c.id, c]));
  }

  // --------------------------------------------------------------- auth
  router.post('/api/auth/login', async (ctx) => {
    const username = String(ctx.body.username || '').trim().slice(0, 64);
    const password = String(ctx.body.password || '').slice(0, 1024);
    const a = guard.attempt(ctx.ip, username);
    if (a.blocked) throw new HttpError(429, `Too many sign-in attempts. Try again in ${Math.ceil(a.retryAfter / 60)} minutes.`);
    if (a.delayMs) await new Promise((r) => setTimeout(r, a.delayMs));
    if (!guard.acquire()) throw new HttpError(429, 'The server is busy checking other sign-ins. Try again in a few seconds.');
    let user;
    let ok;
    try {
      user = username && store.getUserByName(username);
      // Unknown users still pay for a hash so timing doesn't reveal valid usernames
      ok = user ? await auth.verifyPassword(password, user.password_hash) : await auth.hashPassword(password).then(() => false);
    } finally {
      guard.release();
    }
    if (!ok) {
      guard.failed(username);
      // Keep the audit log useful without letting a flood of attempts fill the disk
      if (a.attempt <= 3) store.addEvent('auth.fail', `Failed sign-in for "${username}" from ${ctx.ip}`);
      else if (a.last) store.addEvent('auth.fail', `Sign-in from ${ctx.ip} blocked for 15 minutes after repeated failures`);
      throw new HttpError(401, 'Wrong username or password');
    }
    if (user.totp_enabled) {
      // Password is right; the session starts only after the second factor.
      // The address counter is NOT reset here, so codes cannot be brute-forced.
      const now = Date.now();
      for (const [k, v] of pending2fa) if (v.expires < now) pending2fa.delete(k);
      const ticket = auth.randomToken();
      pending2fa.set(auth.sha256(ticket), { userId: user.id, key: a.key, expires: now + 5 * MIN, tries: 0 });
      return { twoFactor: true, ticket };
    }
    guard.succeeded(a.key, username);
    return startSession(ctx, user);
  }, { public: true });

  // ------------------------------------------------------ two-factor sign-in
  const pending2fa = new Map(); // sha256(ticket) -> { userId, key, expires, tries }
  const MAX_CODE_TRIES = 5;

  function startSession(ctx, user, how = '') {
    const token = auth.randomToken();
    const maxAgeSec = config.sessionDays * 86400;
    store.createAuthSession(auth.sha256(token), user.id, Date.now() + maxAgeSec * 1000, ctx.ip, ctx.req.headers['user-agent']);
    store.addEvent('auth.login', `${user.username} signed in from ${ctx.ip}${how ? ` (${how})` : ''}`, { actor: user.username });
    appendCookie(ctx.res, auth.sessionCookie(token, { maxAgeSec, secure: isHttps(ctx.req, config.trustProxy) }));
    return { user: { id: user.id, username: user.username } };
  }

  /** Check a 6-digit app code or a recovery code. Returns 'totp', 'recovery' or null; consumes what it uses. */
  function checkSecondFactor(user, code) {
    const c = String(code || '').trim();
    if (/^\d{3}\s?\d{3}$/.test(c)) {
      const step = totp.verify(user.totp_secret, c, { lastStep: user.totp_last_step });
      if (step === null) return null;
      store.setTotpLastStep(user.id, step);
      return 'totp';
    }
    if (!c) return null;
    const hashes = JSON.parse(user.recovery_codes || '[]');
    const i = hashes.indexOf(totp.hashRecoveryCode(c));
    if (i < 0) return null;
    hashes.splice(i, 1);
    store.setRecoveryHashes(user.id, hashes);
    store.addEvent('auth.2fa', `${user.username} used a recovery code (${hashes.length} left)`, { actor: user.username });
    return 'recovery';
  }

  router.post('/api/auth/login/2fa', (ctx) => {
    const ticketHash = auth.sha256(String(ctx.body.ticket || ''));
    const p = pending2fa.get(ticketHash);
    if (!p || p.expires < Date.now()) {
      pending2fa.delete(ticketHash);
      throw new HttpError(401, 'This sign-in has expired. Enter your password again.', { restart: true });
    }
    const user = store.getUserById(p.userId);
    const a = guard.attempt(ctx.ip, user?.username || '');
    if (a.blocked) throw new HttpError(429, `Too many sign-in attempts. Try again in ${Math.ceil(a.retryAfter / 60)} minutes.`);
    const how = user && user.totp_enabled ? checkSecondFactor(user, ctx.body.code) : null;
    if (!how) {
      p.tries++;
      if (user) guard.failed(user.username);
      if (p.tries <= 3) store.addEvent('auth.fail', `Wrong two-factor code for "${user?.username}" from ${ctx.ip}`);
      if (p.tries >= MAX_CODE_TRIES) {
        pending2fa.delete(ticketHash);
        throw new HttpError(401, 'Too many wrong codes. Enter your password again.', { restart: true });
      }
      throw new HttpError(401, 'That code is not valid. Check that the time on your phone is correct and try again.', { field: 'code' });
    }
    pending2fa.delete(ticketHash);
    guard.succeeded(p.key, user.username);
    return startSession(ctx, user, how === 'recovery' ? 'recovery code' : 'two-factor');
  }, { public: true });

  // Managing two-factor sign-in for the signed-in account
  const twoFactorState = (u) => ({
    enabled: !!u.totp_enabled,
    recoveryCodesLeft: u.totp_enabled ? JSON.parse(u.recovery_codes || '[]').length : 0,
    available: !u.sso_subject, // single sign-on accounts use the provider's own 2FA
  });

  router.get('/api/auth/2fa', (ctx) => twoFactorState(store.getUserById(ctx.user.id)));

  router.post('/api/auth/2fa/setup', async (ctx) => {
    const user = store.getUserById(ctx.user.id);
    if (user.sso_subject) throw new HttpError(409, 'This account signs in with single sign-on. Turn on two-factor sign-in at your identity provider.');
    if (user.totp_enabled) throw new HttpError(409, 'Two-factor sign-in is already on');
    if (!(await auth.verifyPassword(String(ctx.body.password || ''), user.password_hash))) {
      throw new HttpError(400, 'Password is incorrect', { field: 'password' });
    }
    const secret = totp.generateSecret();
    store.setUserTotp(user.id, { secret, enabled: false });
    const uri = totp.otpauthUri(secret, { account: user.username, issuer: `WireGuard UI (${os.hostname()})` });
    return { secret, uri, qr: `data:image/svg+xml;base64,${Buffer.from(qr.toSvg(uri, { border: 2 })).toString('base64')}` };
  });

  router.post('/api/auth/2fa/enable', (ctx) => {
    const user = store.getUserById(ctx.user.id);
    if (user.totp_enabled) throw new HttpError(409, 'Two-factor sign-in is already on');
    if (!user.totp_secret) throw new HttpError(409, 'Start the setup again');
    const step = totp.verify(user.totp_secret, ctx.body.code);
    if (step === null) throw new HttpError(400, 'That code is not valid. Check that the time on your phone is correct and try again.', { field: 'code' });
    const codes = totp.generateRecoveryCodes();
    store.setUserTotp(user.id, { secret: user.totp_secret, enabled: true, lastStep: step, recoveryHashes: codes.map(totp.hashRecoveryCode) });
    // Other sessions were signed in with the password alone: end them
    store.deleteOtherAuthSessions(user.id, ctx.user.tokenHash);
    store.addEvent('auth.2fa', `${user.username} turned on two-factor sign-in`, { actor: user.username });
    return { recoveryCodes: codes };
  });

  router.post('/api/auth/2fa/disable', async (ctx) => {
    const user = store.getUserById(ctx.user.id);
    if (!user.totp_enabled) return twoFactorState(user);
    if (!(await auth.verifyPassword(String(ctx.body.password || ''), user.password_hash))) {
      throw new HttpError(400, 'Password is incorrect', { field: 'password' });
    }
    if (!checkSecondFactor(user, ctx.body.code)) throw new HttpError(400, 'That code is not valid', { field: 'code' });
    store.setUserTotp(user.id, {});
    store.addEvent('auth.2fa', `${user.username} turned off two-factor sign-in`, { actor: user.username });
    return twoFactorState(store.getUserById(user.id));
  });

  router.post('/api/auth/2fa/recovery-codes', (ctx) => {
    const user = store.getUserById(ctx.user.id);
    if (!user.totp_enabled) throw new HttpError(409, 'Two-factor sign-in is off');
    if (checkSecondFactor(user, ctx.body.code) !== 'totp') throw new HttpError(400, 'Enter a current code from your authenticator app', { field: 'code' });
    const codes = totp.generateRecoveryCodes();
    store.setRecoveryHashes(user.id, codes.map(totp.hashRecoveryCode));
    store.addEvent('auth.2fa', `${user.username} created new recovery codes`, { actor: user.username });
    return { recoveryCodes: codes };
  });

  // -------------------------------------------------------------- onboarding
  // The setup guide opens by itself on a fresh install (no clients yet) until it is
  // finished or closed; it can always be opened again from the menu.
  const onboardingState = () => {
    const s = store.getSetting('onboarding', { done: false, dismissed: false });
    return { done: !!s.done, dismissed: !!s.dismissed, autoOpen: !s.done && !s.dismissed && store.listClients().length === 0 };
  };
  router.get('/api/onboarding', () => onboardingState());
  router.put('/api/onboarding', (ctx) => {
    const s = store.getSetting('onboarding', { done: false, dismissed: false });
    if ('done' in ctx.body) s.done = !!ctx.body.done;
    if ('dismissed' in ctx.body) s.dismissed = !!ctx.body.dismissed;
    store.setSetting('onboarding', s);
    return onboardingState();
  });

  // ---------------------------------------------------------- single sign-on
  const redirect = (ctx, location) => send(ctx.res, 302, '', { Location: location, 'Cache-Control': 'no-store' });
  const ssoFail = (ctx, err) => {
    log.warn?.(`Single sign-on: ${err.message}`);
    redirect(ctx, `/?sso_error=${encodeURIComponent(err.message.slice(0, 300))}#/`);
  };

  router.get('/api/auth/sso', () => sso.publicList(), { public: true });

  router.get('/api/auth/sso/:id/start', async (ctx) => {
    try {
      redirect(ctx, await sso.start(ctx));
    } catch (err) {
      ssoFail(ctx, err);
    }
  }, { public: true });

  router.get('/api/auth/sso/callback', async (ctx) => {
    try {
      const { user, provider } = await sso.callback(ctx);
      startSession(ctx, user, `${provider.label} single sign-on`);
      redirect(ctx, '/#/dashboard');
    } catch (err) {
      ssoFail(ctx, err);
    }
  }, { public: true });

  router.get('/api/sso', (ctx) => ({
    providers: sso.list(),
    users: sso.users(),
    callbackUrl: sso.callbackUrl(ctx.req),
    publicUrl: store.getSetting('publicUrl', ''),
  }));
  router.post('/api/sso/providers', (ctx) => sso.upsert(ctx.body, null, ctx.user.username));
  router.put('/api/sso/providers/:id', (ctx) => sso.upsert(ctx.body, ctx.params.id, ctx.user.username));
  router.delete('/api/sso/providers/:id', (ctx) => {
    sso.remove(ctx.params.id, ctx.user.username);
    return { ok: true };
  });
  router.delete('/api/sso/users/:id', (ctx) => {
    const u = store.getUserById(Number(ctx.params.id));
    if (!u || !u.sso_subject) throw new HttpError(404, 'Account not found');
    if (u.id === ctx.user.id) throw new HttpError(409, 'You cannot remove the account you are signed in with');
    store.deleteUser(u.id);
    store.addEvent('auth.sso', `Single sign-on account ${u.username} removed`, { actor: ctx.user.username });
    return { ok: true };
  });
  router.put('/api/sso/public-url', (ctx) => {
    const v = String(ctx.body.publicUrl || '').trim().replace(/\/+$/, '');
    if (v && !/^https?:\/\/[^\s/]+$/i.test(v)) throw new HttpError(400, 'Enter the address only, like https://vpn.example.com', { field: 'publicUrl' });
    store.setSetting('publicUrl', v);
    return { publicUrl: v, callbackUrl: sso.callbackUrl(ctx.req) };
  });

  router.post('/api/auth/logout', (ctx) => {
    store.deleteAuthSession(ctx.user.tokenHash);
    appendCookie(ctx.res, auth.sessionCookie('', { maxAgeSec: 0, secure: isHttps(ctx.req, config.trustProxy) }));
    return { ok: true };
  });

  router.get('/api/auth/me', (ctx) => ({
    user: ctx.user ? (() => {
      const u = store.getUserById(ctx.user.id);
      return { id: u.id, username: u.username, twoFactor: !!u.totp_enabled, sso: !!u.sso_subject };
    })() : null,
    demo: config.demo,
    initialPassword: !!ctx.user && fs.existsSync(path.join(config.dataDir, 'initial-admin-password.txt')),
  }), { public: true });

  router.post('/api/auth/password', async (ctx) => {
    const user = store.getUserById(ctx.user.id);
    if (user.sso_subject) throw new HttpError(409, 'This account signs in with single sign-on and has no password here');
    const next = String(ctx.body.password || '');
    if (!(await auth.verifyPassword(String(ctx.body.current || ''), user.password_hash))) {
      throw new HttpError(400, 'Current password is incorrect', { field: 'current' });
    }
    if (next.length < 8) throw new HttpError(400, 'New password must be at least 8 characters', { field: 'password' });
    store.setUserPassword(user.id, await auth.hashPassword(next));
    store.deleteOtherAuthSessions(user.id, ctx.user.tokenHash);
    fs.rmSync(path.join(config.dataDir, 'initial-admin-password.txt'), { force: true });
    store.addEvent('auth.password', `${user.username} changed the admin password`, { actor: user.username });
    return { ok: true };
  });

  // -------------------------------------------------------- server/status
  router.get('/api/status', () => {
    const clients = store.listClients();
    const isOnline = (c) => c.enabled && collector.live(c.id)?.online;
    const online = clients.filter(isOnline).length;
    return {
      version: config.version,
      build: config.build,
      mock: config.mock,
      demo: config.demo,
      interfaces: vpn.status().map((i) => ({
        ...i,
        online: clients.filter((c) => c.interface_id === i.id && isOnline(c)).length,
      })),
      collector: collector.status(),
      updates: updater
        ? { available: updater.updateAvailable(), rebootRequired: updater.rebootRequired().required, running: !!updater.state().job?.running }
        : { available: false, rebootRequired: false, running: false },
      clients: { total: clients.length, enabled: clients.filter((c) => c.enabled).length, online },
      system: {
        hostname: os.hostname(),
        platform: `${os.type()} ${os.release()}`,
        uptime: os.uptime(),
        load: os.loadavg(),
        cpus: os.cpus().length,
        memTotal: os.totalmem(),
        memFree: os.freemem(),
        node: process.version,
        appUptime: process.uptime(),
      },
    };
  });

  // ---------------------------------------------------------- interfaces
  router.get('/api/interfaces', () => vpn.ifaces().map((s) => vpn.publicSettings(s.id)));

  router.post('/api/interfaces', async (ctx) => {
    const s = await vpn.createInterface(ctx.body, ctx.user.username);
    // Honey tunnels are isolated egress interfaces with Table=off: start only the new
    // interface and never restart wg0 or other running tunnels. For regular networks,
    // apply without forcing a restart on unchanged interfaces (hooksChanged restarts only
    // those whose cross-interface firewall rules actually changed).
    const warning = wgLib.isHoneyInterfaceName(s.iface)
      ? await applySafe({ ifaceId: s.id, restart: true })
      : await applySafe({ restart: false });
    return { settings: vpn.publicSettings(s.id), warning };
  });

  router.get('/api/interfaces/:id', (ctx) => vpn.publicSettings(ctx.params.id));

  router.put('/api/interfaces/:id', async (ctx) => {
    if ('address' in ctx.body) {
      const cur = vpn.mustIface(ctx.params.id);
      if (String(ctx.body.address || '').trim() !== cur.address) {
        await vpn.checkHostSubnetOverlap(ctx.body.address, 'address');
      }
    }
    const result = vpn.updateSettings(ctx.params.id, ctx.body, ctx.user.username);
    const warning = result.changed.length ? await applySafe({ ifaceId: Number(ctx.params.id), restart: result.restart }) : null;
    return { settings: vpn.publicSettings(ctx.params.id), ...result, warning };
  });

  router.delete('/api/interfaces/:id', async (ctx) => {
    const target = vpn.mustIface(ctx.params.id);
    const isHoney = wgLib.isHoneyInterfaceName(target.iface);
    await vpn.deleteInterface(ctx.params.id, ctx.user.username);
    return { ok: true, warning: isHoney ? null : await applySafe({ restart: false }) };
  });

  router.post('/api/interfaces/:id/restart', async (ctx) => {
    const s = vpn.mustIface(ctx.params.id);
    store.addEvent('server', `WireGuard interface ${s.iface} restarted`, { actor: ctx.user.username });
    const warning = await applySafe({ ifaceId: s.id, restart: true });
    if (warning) throw new HttpError(500, warning.replace(/^Saved, but /, ''));
    return { ok: true };
  });

  router.post('/api/interfaces/:id/rotate-keys', async (ctx) => {
    const s = vpn.rotateServerKeys(ctx.params.id, ctx.user.username);
    const warning = await applySafe({ ifaceId: s.id, restart: true });
    return { settings: s, warning };
  });

  router.post('/api/interfaces/:id/import', async (ctx) => {
    const text = String(ctx.body.text || '');
    if (!text.trim()) throw new HttpError(400, 'Paste or upload a WireGuard config first', { field: 'text' });
    if (text.length > 1024 * 1024) throw new HttpError(413, 'Config is too large');
    const result = vpn.importConfig(ctx.params.id, text, { replaceServer: !!ctx.body.replaceServer }, ctx.user.username);
    const warning = await applySafe({ ifaceId: Number(ctx.params.id), restart: result.restart });
    return { ...result, warning };
  });

  router.get('/api/interfaces/:id/config', (ctx) => ({
    text: vpn.renderServerConfig(ctx.params.id).replace(/^(PrivateKey|PresharedKey) = .*$/gm, '$1 = (hidden)'),
  }));

  // ------------------------------------------------------------- clients
  router.get('/api/clients', () => {
    const ifaceNames = new Map(vpn.ifaces().map((s) => [s.id, s.iface]));
    const groups = new Map(store.listGroups().map((g) => [g.id, g]));
    const exits = exitUsage();
    return store.listClients().map((c) => clientDto(c, { withHistory: true, ifaceNames, groups, exits }));
  });

  router.post('/api/clients/bulk', async (ctx) => {
    const result = vpn.bulk(ctx.body.ids, String(ctx.body.action || ''), { groupId: ctx.body.groupId }, ctx.user.username);
    let warning = null;
    for (const ifaceId of result.ifaceIds) warning = (await applySafe({ ifaceId })) || warning;
    return { done: result.done, skipped: result.skipped, warning };
  });

  // ---------------------------------------------------------------- groups
  function groupDtos() {
    const clients = store.listClients();
    const from = Date.now() - 30 * DAY;
    const usage = new Map(store.trafficByClient({ from }).map((r) => [r.client_id, r.down + r.up]));
    return store.listGroups().map((g) => {
      const members = clients.filter((c) => c.group_id === g.id);
      return {
        id: g.id,
        name: g.name,
        kind: g.kind,
        color: g.color,
        description: g.description,
        clients: members.length,
        enabled: members.filter((c) => c.enabled).length,
        online: members.filter((c) => c.enabled && collector.live(c.id)?.online).length,
        usage30d: members.reduce((a, c) => a + (usage.get(c.id) || 0), 0),
      };
    });
  }

  router.get('/api/groups', () => ({
    groups: groupDtos(),
    kinds: vpn.GROUP_KINDS,
    colors: vpn.GROUP_COLORS,
    ungrouped: store.listClients().filter((c) => !c.group_id).length,
  }));
  router.post('/api/groups', (ctx) => ({ group: vpn.createGroup(ctx.body, ctx.user.username) }));
  router.put('/api/groups/:id', (ctx) => ({ group: vpn.updateGroup(ctx.params.id, ctx.body, ctx.user.username) }));
  router.delete('/api/groups/:id', (ctx) => vpn.deleteGroup(ctx.params.id, ctx.user.username));

  router.post('/api/clients', async (ctx) => {
    const c = vpn.createClient(ctx.body, ctx.user.username);
    const warning = await applySafe({ ifaceId: c.interface_id });
    return { client: clientDto(c), warning };
  });

  router.get('/api/clients/:id', (ctx) => {
    const c = store.getClient(ctx.params.id);
    if (!c) throw new HttpError(404, 'Client not found');
    return clientDto(c, { withHistory: true });
  });

  router.put('/api/clients/:id', async (ctx) => {
    const c = vpn.updateClient(ctx.params.id, ctx.body, ctx.user.username);
    const warning = await applySafe({ ifaceId: c.interface_id });
    return { client: clientDto(c), warning };
  });

  router.delete('/api/clients/:id', async (ctx) => {
    const c = vpn.deleteClient(ctx.params.id, ctx.user.username);
    return { ok: true, warning: await applySafe({ ifaceId: c.interface_id }) };
  });

  for (const [action, fn] of Object.entries({
    enable: (id, actor) => vpn.setEnabled(id, true, actor),
    disable: (id, actor) => vpn.setEnabled(id, false, actor),
    'rotate-keys': (id, actor) => vpn.rotateKeys(id, actor),
    'reset-usage': (id, actor) => vpn.resetUsage(id, actor),
  })) {
    router.post(`/api/clients/:id/${action}`, async (ctx) => {
      const c = fn(ctx.params.id, ctx.user.username);
      const warning = await applySafe({ ifaceId: c.interface_id });
      return { client: clientDto(c), warning };
    });
  }

  router.get('/api/clients/:id/config', (ctx) => {
    const { client, text, deviceKey } = vpn.clientConfig(ctx.params.id);
    send(ctx.res, 200, text, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileSlug(client.name, client.id)}${deviceKey ? '-template' : ''}.conf"`,
      'Cache-Control': 'no-store',
    });
  });

  router.get('/api/clients/:id/qr.svg', (ctx) => {
    const { text, deviceKey } = vpn.clientConfig(ctx.params.id);
    if (deviceKey) throw new HttpError(409, 'This client keeps its private key on the device, so there is no QR code');
    send(ctx.res, 200, qr.toSvg(text), { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  });

  router.get('/api/clients/:id/qr.png', (ctx) => {
    const { client, text, deviceKey } = vpn.clientConfig(ctx.params.id);
    if (deviceKey) throw new HttpError(409, 'This client keeps its private key on the device, so there is no QR code');
    send(ctx.res, 200, qr.toPng(text), {
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${fileSlug(client.name, client.id)}-qr.png"`,
      'Cache-Control': 'no-store',
    });
  });

  router.post('/api/clients/:id/share', (ctx) => {
    const c = store.getClient(ctx.params.id);
    if (!c) throw new HttpError(404, 'Client not found');
    if (!c.private_key) throw new HttpError(409, 'This client keeps its private key on the device, so there is nothing to share');
    const hours = Math.min(24 * 30, Math.max(1, Number(ctx.body.hours) || 24));
    const oneTime = !!ctx.body.oneTime;
    const token = auth.randomToken(24);
    const expiresAt = Date.now() + hours * HOUR;
    store.createShareLink(auth.sha256(token), c.id, expiresAt, oneTime);
    store.addEvent('client.share', `${oneTime ? 'One-time link' : 'Share link'} created for "${c.name}" (valid ${hours}h)`, { clientId: c.id, actor: ctx.user.username });
    return { path: `/s/${token}`, expiresAt, oneTime };
  });

  router.delete('/api/clients/:id/share', (ctx) => {
    const c = store.getClient(ctx.params.id);
    if (!c) throw new HttpError(404, 'Client not found');
    store.deleteShareLinks(c.id);
    store.addEvent('client.share', `Share links revoked for "${c.name}"`, { clientId: c.id, actor: ctx.user.username });
    return { ok: true };
  });

  router.get('/api/clients/:id/analytics', (ctx) => {
    const c = store.getClient(ctx.params.id);
    if (!c) throw new HttpError(404, 'Client not found');
    const shift = tzShift(ctx.query.tz);
    const w = rangeWindow(ctx.query.range, shift);
    const series = store.trafficSeries({ from: w.from, to: w.to, bucketMs: w.bucket, shiftMs: shift, clientId: c.id });
    const conn = store.connStats({ from: w.from, clientId: c.id });
    return {
      range: w.range,
      bucket: w.bucket,
      series,
      totals: sumSeries(series),
      sessions: conn.sessions,
      onlineMs: conn.online_ms,
      heatmap: store.trafficHeatmap({ from: Date.now() - 28 * DAY, shiftMs: shift, clientId: c.id }),
    };
  });

  // ----------------------------------------------------- live + analytics
  router.get('/api/live', () => ({
    t: Date.now(),
    pollMs: config.pollMs,
    global: collector.globalHistory(),
    clients: store.listClients().map((c) => {
      const l = collector.live(c.id);
      return {
        id: c.id,
        online: !!(c.enabled && l && l.online),
        downRate: c.enabled && l ? l.downRate : 0,
        upRate: c.enabled && l ? l.upRate : 0,
        handshake: (l && l.handshake) || c.last_handshake,
        endpoint: (l && l.endpoint) || c.last_endpoint,
      };
    }),
  }));

  router.get('/api/summary', (ctx) => {
    const shift = tzShift(ctx.query.tz);
    const now = Date.now();
    const dayStart = Math.floor((now + shift) / DAY) * DAY - shift;
    const local = new Date(now + shift);
    const monthStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - shift;
    const p = collector.pendingTotals();
    const add = (t) => ({ down: t.down + p.down, up: t.up + p.up, clients: t.clients });
    const clients = store.listClients();
    let allDown = p.down;
    let allUp = p.up;
    for (const c of clients) { allDown += c.tx_total; allUp += c.rx_total; }
    const g = collector.globalHistory();
    const last = g[g.length - 1] || { down: 0, up: 0 };
    return {
      today: add(store.trafficTotal({ from: dayStart, table: 'traffic_1m' })),
      yesterday: store.trafficTotal({ from: dayStart - DAY, to: dayStart, table: 'traffic_1m' }),
      month: add(store.trafficTotal({ from: monthStart })),
      allTime: { down: allDown, up: allUp },
      throughput: { down: last.down, up: last.up },
      clients: {
        total: clients.length,
        enabled: clients.filter((c) => c.enabled).length,
        online: clients.filter((c) => c.enabled && collector.live(c.id)?.online).length,
      },
    };
  });

  router.get('/api/analytics', (ctx) => {
    const shift = tzShift(ctx.query.tz);
    const w = rangeWindow(ctx.query.range, shift);
    const span = w.to - w.from;
    const series = store.trafficSeries({ from: w.from, to: w.to, bucketMs: w.bucket, shiftMs: shift });
    const totals = sumSeries(series);
    const previous = store.trafficTotal({ from: w.from - span, to: w.from, table: w.table });
    const names = clientNames();
    const top = store.trafficByClient({ from: w.from, to: w.to, table: w.table }).map((r) => ({
      id: r.client_id,
      name: names.get(r.client_id)?.name || `Deleted client #${r.client_id}`,
      deleted: !names.has(r.client_id),
      down: r.down,
      up: r.up,
    }));
    const peak = series.reduce((best, pt) => (pt.down + pt.up > (best ? best.down + best.up : -1) ? pt : best), null);
    const conn = store.connStats({ from: w.from });
    // Usage per group (deleted clients and clients without a group count as "No group")
    const groupsById = new Map(store.listGroups().map((g) => [g.id, g]));
    const byGroup = new Map();
    for (const r of top) {
      const g = groupsById.get(names.get(r.id)?.group_id);
      const key = g ? g.id : 0;
      const e = byGroup.get(key) || { id: key || null, name: g ? g.name : 'No group', color: g ? g.color : null, kind: g ? g.kind : null, down: 0, up: 0, clients: 0 };
      e.down += r.down;
      e.up += r.up;
      e.clients++;
      byGroup.set(key, e);
    }
    for (const r of top) {
      const g = groupsById.get(names.get(r.id)?.group_id);
      r.groupName = g ? g.name : null;
      r.groupColor = g ? g.color : null;
    }
    return {
      range: w.range,
      bucket: w.bucket,
      from: w.from,
      to: w.to,
      series,
      totals,
      previous: { down: previous.down, up: previous.up },
      activeClients: top.length,
      top,
      groups: [...byGroup.values()].sort((a, b) => b.down + b.up - (a.down + a.up)),
      peak,
      sessions: conn.sessions,
      onlineMs: conn.online_ms,
    };
  });

  router.get('/api/analytics/heatmap', (ctx) => {
    const days = Math.min(90, Math.max(7, Number(ctx.query.days) || 28));
    return {
      days,
      cells: store.trafficHeatmap({ from: Date.now() - days * DAY, shiftMs: tzShift(ctx.query.tz), clientId: ctx.query.client || null }),
    };
  });

  router.get('/api/sessions', (ctx) => store.listConnSessions({
    clientId: ctx.query.client || null,
    limit: ctx.query.limit,
    before: ctx.query.before || null,
  }).map((s) => ({
    id: s.id,
    clientId: s.client_id,
    clientName: s.client_name,
    startedAt: s.started_at,
    endedAt: s.ended_at,
    lastSeen: s.last_seen,
    endpoint: s.endpoint,
    down: s.tx,
    up: s.rx,
  })));

  router.get('/api/events', (ctx) => store.listEvents({
    limit: ctx.query.limit,
    before: ctx.query.before || null,
    clientId: ctx.query.client || null,
    type: ctx.query.type || null,
  }).map((e) => ({ id: e.id, ts: e.ts, type: e.type, message: e.message, clientId: e.client_id, actor: e.actor })));

  // -------------------------------------------------------- backup/restore
  router.get('/api/backup', (ctx) => {
    store.addEvent('backup.export', 'Backup downloaded', { actor: ctx.user.username });
    const stamp = new Date().toISOString().slice(0, 10);
    send(ctx.res, 200, JSON.stringify(vpn.exportBackup(), null, 2), {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="wireguard-ui-backup-${stamp}.json"`,
      'Cache-Control': 'no-store',
    });
  });

  router.post('/api/restore', async (ctx) => {
    const result = await vpn.importBackup(ctx.body, ctx.user.username);
    const warning = await applySafe({ restart: true });
    return { ...result, warning };
  });

  // ------------------------------------------------------------ metrics
  const metrics = createMetrics({ store, vpn, collector, config });

  router.get('/api/metrics/prometheus', (ctx) => {
    metrics.authorize(ctx);
    send(ctx.res, 200, metrics.prometheus(), { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
  }, { public: true });

  router.get('/api/metrics/json', (ctx) => {
    metrics.authorize(ctx);
    return metrics.json();
  }, { public: true });

  router.get('/api/metrics/settings', () => metrics.state());
  router.put('/api/metrics/settings', (ctx) => {
    metrics.setEnabled(!!ctx.body.enabled, ctx.user.username);
    return metrics.state();
  });
  router.post('/api/metrics/token', (ctx) => ({ token: metrics.newToken(ctx.user.username), ...metrics.state() }));

  // ------------------------------------------------------------ updates
  function needUpdater() {
    if (!updater) throw new HttpError(404, 'Updates are not available');
    return updater;
  }
  const updatesDto = async (u) => ({ versions: await u.versions(), ...u.state() });

  router.get('/api/system/updates', async () => updatesDto(needUpdater()));

  router.post('/api/system/updates/check', async () => {
    const u = needUpdater();
    await u.check({ refresh: true });
    return updatesDto(u);
  });

  router.post('/api/system/updates/upgrade', (ctx) => {
    const u = needUpdater();
    const wasRunning = !!u.state().job?.running;
    try {
      u.upgrade(ctx.user.username);
    } catch (err) {
      throw new HttpError(err.status || 500, err.message);
    }
    if (!wasRunning) store.addEvent('server.update', 'wireguard-tools update started', { actor: ctx.user.username });
    return u.state();
  });

  router.post('/api/system/updates/app', (ctx) => {
    const u = needUpdater();
    const wasRunning = !!u.state().appJob?.running;
    try {
      u.upgradeApp(ctx.user.username);
    } catch (err) {
      throw new HttpError(err.status || 500, err.message);
    }
    if (!wasRunning) store.addEvent('server.update', 'WireGuard UI update started', { actor: ctx.user.username });
    return u.state();
  });

  // Light endpoint polled while an update runs (no package manager calls)
  router.get('/api/system/updates/job', () => needUpdater().state());

  // ------------------------------------------------- public share links
  // A one-time link works in the first browser that opens it, for 15 minutes.
  const ONE_TIME_WINDOW = 15 * MIN;
  const SHARE_COOKIE = 'wgui_share';

  function shareClient(ctx, { claim = false } = {}) {
    const token = ctx.params.token;
    const tokenHash = /^[A-Za-z0-9_-]{20,64}$/.test(token) ? auth.sha256(token) : null;
    let link = tokenHash && store.getShareLink(tokenHash);
    const c = link && store.getClient(link.client_id);
    const gone = () => new HttpError(404, 'This link is invalid or has expired');
    // Expired or over-limit clients lose their links at once, not at the next enforcement pass
    if (!c || !c.private_key || wgLib.isCutOff(c)) throw gone();
    if (link.one_time) {
      const nonce = parseCookies(ctx.req.headers.cookie)[SHARE_COOKIE];
      if (link.used_at) {
        if (!nonce || auth.sha256(nonce) !== link.claim_hash) throw new HttpError(404, 'This one-time link has already been used');
      } else {
        // Only the page itself claims the link (not a link preview fetching the QR image)
        if (!claim) throw gone();
        const fresh = auth.randomToken(24);
        if (!store.claimShareLink(tokenHash, auth.sha256(fresh), Date.now() + ONE_TIME_WINDOW)) throw new HttpError(404, 'This one-time link has already been used');
        appendCookie(ctx.res, `${SHARE_COOKIE}=${fresh}; Path=/api/share/${token}; Max-Age=${ONE_TIME_WINDOW / 1000}; HttpOnly; SameSite=Strict${isHttps(ctx.req, config.trustProxy) ? '; Secure' : ''}`);
        store.addEvent('client.share', `One-time link for "${c.name}" opened from ${ctx.ip}`, { clientId: c.id });
        link = store.getShareLink(tokenHash);
      }
    }
    return { link, client: c };
  }

  router.get('/api/share/:token', (ctx) => {
    const { link, client } = shareClient(ctx, { claim: true });
    // People are told when their traffic is monitored (unless the admin turned the notice off)
    const notice = monitor && client.monitor ? monitor.notice() : null;
    return { name: client.name, expiresAt: link.expires_at, oneTime: !!link.one_time, config: vpn.clientConfig(client.id).text, monitoring: notice };
  }, { public: true });

  router.get('/api/share/:token/qr.svg', (ctx) => {
    const { client } = shareClient(ctx);
    send(ctx.res, 200, qr.toSvg(vpn.clientConfig(client.id).text), { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  }, { public: true });

  router.get('/api/share/:token/qr.png', (ctx) => {
    const { client } = shareClient(ctx);
    send(ctx.res, 200, qr.toPng(vpn.clientConfig(client.id).text), {
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${fileSlug(client.name, client.id)}-qr.png"`,
      'Cache-Control': 'no-store',
    });
  }, { public: true });

  // ------------------------------------------------- one-line setup commands
  const SETUP_HOURS = 24;
  const panelUrl = (req) => {
    const configured = store.getSetting('publicUrl', '');
    if (configured) return configured.replace(/\/+$/, '');
    return `${isHttps(req, config.trustProxy) ? 'https' : 'http'}://${req.headers.host}`;
  };

  router.post('/api/clients/:id/connect-command', (ctx) => {
    const c = store.getClient(ctx.params.id);
    if (!c) throw new HttpError(404, 'Client not found');
    if (!c.private_key) throw new HttpError(409, 'This client keeps its private key on the device, so it cannot be set up automatically');
    if (wgLib.isCutOff(c)) throw new HttpError(409, 'This client is disabled');
    store.addEvent('client.share', `One-line setup command created for "${c.name}"`, { clientId: c.id, actor: ctx.user.username });
    return setupCommand(ctx, c, Date.now() + SETUP_HOURS * HOUR);
  });

  // The person who got a share link can also set up a computer with one command
  const SHARE_COMMAND_LIMIT = 20;
  const shareCommandCount = new Map(); // share link hash -> commands made from it
  router.post('/api/share/:token/connect-command', (ctx) => {
    const { link, client } = shareClient(ctx);
    const n = shareCommandCount.get(link.token_hash) || 0;
    if (n >= SHARE_COMMAND_LIMIT) throw new HttpError(429, 'Too many setup commands from this link. Ask your administrator for a new link.');
    shareCommandCount.set(link.token_hash, n + 1);
    if (shareCommandCount.size > 5000) shareCommandCount.clear();
    store.addEvent('client.share', `One-line setup command created from a share link for "${client.name}" (${ctx.ip})`, { clientId: client.id });
    // Never outlives the share link it came from
    return setupCommand(ctx, client, Math.min(link.expires_at, Date.now() + SETUP_HOURS * HOUR));
  }, { public: true });

  function setupCommand(ctx, c, expiresAt) {
    const token = auth.randomToken(24);
    store.createShareLink(auth.sha256(token), c.id, expiresAt, true);
    const base = panelUrl(ctx.req);
    // Pin the certificate only when this panel serves its own (self-signed) one
    const pins = ctx.req.socket.encrypted ? connect.certPins(config.tlsCert) : null;
    const bootstrap = connect.windowsBootstrap(`${base}/api/connect/${token}/windows`, pins);
    return {
      expiresAt,
      secure: base.startsWith('https://'),
      linux: connect.linuxCommand(`${base}/api/connect/${token}/linux`, pins),
      macos: connect.macosCommand(`${base}/api/connect/${token}/macos`, pins),
      windows: connect.windowsCommand(bootstrap),
      windowsSource: bootstrap,
      // How to turn the VPN off and on again once it is set up
      toggle: connect.toggleCommands(connect.tunnelName(c.name, c.id)),
    };
  }

  // Chat apps that preview links only GET: explain instead of using the link up
  router.get('/api/connect/:token/:os', (ctx) => {
    send(ctx.res, 200, 'This is a one-time setup link for WireGuard. Run the command from WireGuard UI in a terminal instead of opening it.\n', {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    });
  }, { public: true });

  router.post('/api/connect/:token/:os', (ctx) => {
    const os_ = ctx.params.os;
    const OS_NAMES = { linux: 'Linux', windows: 'Windows', macos: 'macOS' };
    if (!Object.hasOwn(OS_NAMES, os_)) throw new HttpError(404, 'Not found');
    const tokenHash = /^[A-Za-z0-9_-]{20,64}$/.test(ctx.params.token) ? auth.sha256(ctx.params.token) : null;
    const link = tokenHash && store.getShareLink(tokenHash);
    const c = link && store.getClient(link.client_id);
    const used = () => {
      const msg = 'This setup command has already been used or has expired. Create a new one in WireGuard UI.';
      return os_ === 'windows' ? `Write-Host '${msg}' -ForegroundColor Red\n` : `echo '${msg}' >&2; exit 1\n`;
    };
    const reply = (body) => send(ctx.res, 200, body, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    if (!c || !c.private_key || wgLib.isCutOff(c) || !link.one_time || link.used_at) return reply(used());
    if (!store.claimShareLink(tokenHash, auth.sha256(auth.randomToken()), Date.now())) return reply(used());
    store.addEvent('client.share', `"${c.name}" set up with the one-line command (${OS_NAMES[os_]}) from ${ctx.ip}`, { clientId: c.id });
    const args = { name: connect.tunnelName(c.name, c.id), config: vpn.clientConfig(c.id).text, panel: panelUrl(ctx.req) };
    const script = { linux: connect.linuxScript, windows: connect.windowsScript, macos: connect.macosScript }[os_];
    return reply(script(args));
  }, { public: true, tokenAuth: true });

  router.get('/api/share/:token/config', (ctx) => {
    const { client } = shareClient(ctx);
    send(ctx.res, 200, vpn.clientConfig(client.id).text, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileSlug(client.name, client.id)}.conf"`,
      'Cache-Control': 'no-store',
    });
  }, { public: true });


}

module.exports = { registerRoutes, RANGES, fileSlug };
