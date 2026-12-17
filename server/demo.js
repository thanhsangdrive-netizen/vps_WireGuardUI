'use strict';

// Mock WireGuard controller (used on non-Linux machines and with --mock/--demo)
// plus demo data seeding so the dashboards have something to show.

const crypto = require('node:crypto');
const { HOUR, DAY, MIN } = require('./store');

const KB = 1024;
const MB = 1024 * KB;

// Demo clients and how they behave. mbPerHour = average download in an active hour.
const DEMO_CLIENTS = [
  { name: "Alice's iPhone", group: 'Staff', note: 'Personal phone', mbPerHour: 180, up: 0.12, schedule: 'evening', p: 0.75 },
  { name: 'Bob - Pixel 8', group: 'Staff', note: '', mbPerHour: 90, up: 0.15, schedule: 'evening', p: 0.6 },
  { name: 'Office Laptop', group: 'Staff', note: 'Finance team', mbPerHour: 420, up: 0.3, schedule: 'office', p: 0.9 },
  { name: 'Home Router', group: 'Branch sites', note: 'Site-to-site: home LAN', mbPerHour: 650, up: 0.25, schedule: 'always', p: 0.97, routedIps: '192.168.1.0/24' },
  { name: 'Design MacBook', group: 'Staff', note: 'Large file sync', mbPerHour: 900, up: 0.45, schedule: 'office', p: 0.65 },
  { name: 'NAS Backup', group: 'Servers & NAS', note: 'Nightly offsite backup', mbPerHour: 2400, up: 4, schedule: 'night', p: 0.95 },
  { name: 'Guest Tablet', group: 'Guests', note: 'Temporary access', mbPerHour: 60, up: 0.1, schedule: 'evening', p: 0.4, expiresInDays: 3, firewall: 'any:80/tcp, any:443/tcp' },
  { name: 'Travel Phone', group: 'Staff', note: 'Monthly 25 GB plan', mbPerHour: 140, up: 0.1, schedule: 'evening', p: 0.55, quotaGB: 25 },
  { name: 'Old Android', group: 'Staff', note: 'Lost device', mbPerHour: 40, up: 0.1, schedule: 'evening', p: 0.3, disabled: true },
  // Second interface: site-to-site links to branch offices
  {
    name: 'Branch Office Router', group: 'Branch sites', note: 'Hanoi branch LAN', iface: 'wg1', mbPerHour: 520, up: 0.6, schedule: 'office', p: 0.97,
    routedIps: '192.168.20.0/24, 192.168.21.0/24', peerEndpoint: '198.51.100.20:51820', peerKeepalive: 25, deviceKey: true, allowedIps: '10.9.0.0/24, 10.8.0.0/24, 192.168.1.0/24',
  },
  { name: 'Monitoring Server', group: 'Servers & NAS', note: 'Keeps its own key', iface: 'wg1', mbPerHour: 30, up: 0.8, schedule: 'always', p: 0.99, deviceKey: true },
];

const DEMO_GROUPS = [
  { name: 'Staff', kind: 'people', color: 'red', description: 'Phones and laptops of the team' },
  { name: 'Servers & NAS', kind: 'machines', color: 'ink', description: 'Always-on machines' },
  { name: 'Branch sites', kind: 'sites', color: 'amber', description: 'Routers that connect office LANs' },
  { name: 'Guests', kind: 'guests', color: 'pink', description: 'Temporary access' },
];

const DEMO_INTERFACES = [{ name: 'wg1', port: 51830, address: '10.9.0.1/24', allowedIps: '10.9.0.0/24, 10.8.0.0/24', keepalive: 25, crossInterface: true }];

function seeded(str) {
  const h = crypto.createHash('sha256').update(str).digest();
  let s = h.readUInt32LE(0) || 1;
  return () => {
    // xorshift32
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

/** 0..1 activity level by local hour/weekday for a schedule type */
function activity(schedule, hour, dow) {
  const weekend = dow === 0 || dow === 6;
  const bump = (center, width) => Math.exp(-((hour - center) ** 2) / (2 * width * width));
  switch (schedule) {
    case 'office':
      return weekend ? 0.05 : Math.min(1, bump(11, 2.2) + bump(15, 2.2)) * (hour >= 8 && hour <= 18 ? 1 : 0.1);
    case 'night':
      return bump(2.5, 1.2);
    case 'always':
      return 0.45 + 0.55 * bump(20, 3.5);
    default: // evening
      return Math.min(1, 0.15 + bump(20.5, 2.2) + 0.45 * bump(12.5, 1.5)) * (hour < 7 ? 0.1 : 1) * (weekend ? 1.25 : 1);
  }
}

function endpointFor(key) {
  const h = crypto.createHash('sha256').update(`ep:${key}`).digest();
  const nets = ['203.0.113', '198.51.100', '192.0.2'];
  return `${nets[h[0] % 3]}.${(h[1] % 253) + 1}:${1024 + (h.readUInt16LE(2) % 60000)}`;
}

// ------------------------------------------------------------------ mock wg
function createMockController({ log }) {
  const files = new Map(); // iface -> config text
  const ifacePeers = new Map(); // iface -> Map(publicKey -> sim state)
  const profiles = new Map(); // publicKey -> demo profile
  const upSet = new Set();
  let lastTick = Date.now();

  function peersOf(iface) {
    if (!ifacePeers.has(iface)) ifacePeers.set(iface, new Map());
    return ifacePeers.get(iface);
  }

  function syncPeers(iface) {
    const peers = peersOf(iface);
    const text = files.get(iface) || '';
    // [Interface] has no PublicKey line, so every match is a peer
    const keys = new Set([...text.matchAll(/^PublicKey = (\S+)$/gm)].map((m) => m[1]));
    for (const k of peers.keys()) if (!keys.has(k)) peers.delete(k);
    for (const k of keys) {
      if (peers.has(k)) continue;
      const rnd = seeded(k);
      const prof = profiles.get(k);
      const online = rnd() < (prof ? prof.p : 0.7);
      peers.set(k, {
        rnd,
        online,
        rx: 0,
        tx: 0,
        handshake: online ? Math.floor(Date.now() / 1000) - Math.floor(rnd() * 100) : 0,
        level: 0.5,
        endpoint: online ? endpointFor(k) : null,
      });
    }
  }

  function tick() {
    const now = Date.now();
    const dt = Math.min(60, (now - lastTick) / 1000);
    if (dt < 0.5) return;
    lastTick = now;
    const d = new Date(now);
    const all = [...ifacePeers.entries()].filter(([iface]) => upSet.has(iface)).flatMap(([, m]) => [...m]);
    for (const [k, p] of all) {
      const prof = profiles.get(k) || { mbPerHour: 120, up: 0.15, schedule: 'evening', p: 0.7 };
      if (Math.random() < 0.004 * dt / 5) p.online = !p.online && Math.random() < prof.p + 0.2;
      if (!p.online) continue;
      if (!p.endpoint) p.endpoint = endpointFor(k);
      const nowSec = Math.floor(now / 1000);
      if (nowSec - p.handshake > 120) p.handshake = nowSec - Math.floor(Math.random() * 5);
      // Random walk around the schedule's activity level so the live chart moves
      const target = Math.max(0.08, activity(prof.schedule, d.getHours(), d.getDay()));
      p.level += (target - p.level) * 0.2 + (Math.random() - 0.5) * 0.35;
      p.level = Math.min(2.5, Math.max(0.02, p.level));
      const burst = Math.random() < 0.08 ? 3 + Math.random() * 4 : 1;
      const down = ((prof.mbPerHour * MB) / 3600) * p.level * burst * dt;
      p.tx += Math.round(down);
      p.rx += Math.round(down * prof.up * (0.6 + Math.random() * 0.8) + 300 * dt);
    }
  }

  return {
    mock: true,
    profiles,
    async check() { return 'mock'; },
    isUp: (iface) => upSet.has(iface),
    readConfig: (iface) => files.get(iface) || null,
    async writeConfig(iface, text) { files.set(iface, text); },
    async backupConfig() { return null; },
    async start(iface) {
      upSet.add(iface);
      peersOf(iface).clear();
      syncPeers(iface);
      log.info(`[mock] interface ${iface} started with ${peersOf(iface).size} peers`);
    },
    async stop(iface) { upSet.delete(iface); },
    async restart(iface) {
      upSet.delete(iface);
      await this.start(iface);
    },
    async sync(iface) { syncPeers(iface); },
    async syncRoutes(iface, s, { add, remove }) {
      if (add.length || remove.length) log.info(`[mock] ${iface} routes +[${add.join(', ')}] -[${remove.join(', ')}]`);
    },
    async syncFirewall(iface, rules) {
      if (rules.restricted) log.info(`[mock] ${iface} client firewall: ${rules.restricted} restricted client(s), ${rules.v4.length + rules.v6.length} rules`);
    },
    exitSpecs: new Map(), // iface -> last internet exit spec (for tests and the demo)
    async syncExit(iface, spec, slot) {
      const before = JSON.stringify(this.exitSpecs.get(iface) || null);
      this.exitSpecs.set(iface, spec ? { ...spec, ...slot } : null);
      if (before !== JSON.stringify(this.exitSpecs.get(iface))) {
        log.info(spec ? `[mock] ${iface} internet exit: ${spec.v4.length} IPv4 source(s) to table ${slot.table}${spec.strict ? ' (strict)' : ''}` : `[mock] ${iface} internet exit routing off`);
      }
    },
    async remove(iface) {
      upSet.delete(iface);
      files.delete(iface);
      ifacePeers.delete(iface);
    },
    async dump(iface) {
      if (!upSet.has(iface)) return { up: false, iface: null, peers: [] };
      tick();
      return {
        up: true,
        iface: { publicKey: '', listenPort: 0 },
        peers: [...peersOf(iface)].map(([publicKey, p]) => ({
          publicKey,
          endpoint: p.endpoint,
          allowedIps: '',
          latestHandshake: p.handshake,
          rx: p.rx,
          tx: p.tx,
          keepalive: 25,
        })),
      };
    },
    async detectWanIface() { return 'eth0'; },
    async detectHostSubnets() { return []; },
  };
}

// ------------------------------------------------------------------- seeding
function registerProfiles(store, controller) {
  if (!controller.profiles) return;
  for (const c of store.listClients()) {
    const def = DEMO_CLIENTS.find((d) => d.name === c.name);
    if (def) controller.profiles.set(c.public_key, def);
  }
}

async function seedDemo({ store, vpn, controller, log }) {
  if (store.listClients().length) {
    registerProfiles(store, controller);
    return;
  }
  log.info('Seeding demo clients and 60 days of traffic history...');
  const now = Date.now();
  const tzShift = -new Date().getTimezoneOffset() * MIN;
  const days = 60;
  const startHour = Math.floor((now - days * DAY) / HOUR) * HOUR;
  const currentHour = Math.floor(now / HOUR) * HOUR;
  const monthStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();

  const main = vpn.ifaces()[0];
  if (!main.host) vpn.updateSettings(main.id, { host: 'vpn.example.com' }, 'demo');
  const ifaceIds = new Map([[main.iface, main.id]]);
  const groupIds = new Map();
  for (const g of DEMO_GROUPS) groupIds.set(g.name, (store.getGroupByName(g.name) || vpn.createGroup(g, 'demo')).id);
  for (const def of DEMO_INTERFACES) {
    const existing = vpn.ifaces().find((s) => s.iface === def.name);
    const s = existing || await vpn.createInterface(def, 'demo');
    ifaceIds.set(def.name, s.id);
  }

  const ins1h = store.db.prepare('INSERT INTO traffic_1h (client_id, ts, rx, tx) VALUES (?, ?, ?, ?)');
  const ins1m = store.db.prepare('INSERT INTO traffic_1m (client_id, ts, rx, tx) VALUES (?, ?, ?, ?)');
  const insSession = store.db.prepare(
    'INSERT INTO conn_sessions (client_id, started_at, last_seen, ended_at, endpoint, rx, tx) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );

  store.tx(() => {
    DEMO_CLIENTS.forEach((def, i) => {
      const client = vpn.createClient({
        name: def.name,
        note: def.note,
        interfaceId: ifaceIds.get(def.iface || main.iface),
        groupId: def.group ? groupIds.get(def.group) : null,
        expiresAt: def.expiresInDays ? now + def.expiresInDays * DAY : null,
        quotaBytes: def.quotaGB ? def.quotaGB * 1024 * MB : null,
        quotaPeriod: def.quotaGB ? 'monthly' : 'none',
        routedIps: def.routedIps || '',
        firewall: def.firewall || '',
        allowedIps: def.allowedIps || '',
        peerEndpoint: def.peerEndpoint || '',
        peerKeepalive: def.peerKeepalive || '',
        // A device-held key: only its public key is known to the server
        publicKey: def.deviceKey ? require('./wireguard').generateKeyPair().publicKey : '',
      }, 'demo');
      const createdAt = startHour - (i + 1) * 3 * HOUR;
      const rnd = seeded(def.name);
      let rxTotal = 0;
      let txTotal = 0;
      let quotaUsed = 0;
      let session = null;
      let lastSeenAt = null;
      const lastActive = def.disabled ? now - 9 * DAY : now;

      const closeSession = (end) => {
        if (session && end - session.start >= 10 * MIN) {
          insSession.run(client.id, session.start, end, end, session.endpoint, session.rx, session.tx);
        }
        session = null;
      };

      for (let h = startHour; h <= currentHour && h < lastActive; h += HOUR) {
        const local = new Date(h + tzShift);
        const level = activity(def.schedule, local.getUTCHours(), local.getUTCDay());
        const active = rnd() < def.p * Math.min(1, level * 1.6 + 0.05);
        if (!active) {
          if (h >= now - 21 * DAY) closeSession(h - Math.floor(rnd() * 20) * MIN);
          continue;
        }
        const noise = Math.exp((rnd() - 0.5) * 1.2);
        let down = Math.round(def.mbPerHour * MB * Math.max(0.05, level) * noise);
        let up = Math.round(down * def.up * (0.7 + rnd() * 0.6));

        if (h >= now - DAY) {
          // Per-minute detail for the last 24h; the hourly row is their sum
          let sumDown = 0;
          let sumUp = 0;
          for (let m = 0; m < 60; m++) {
            const t = h + m * MIN;
            if (t > now) break;
            const w = Math.max(0, 1 + (rnd() - 0.5) * 1.6) * (rnd() < 0.06 ? 4 : 1);
            const md = Math.round((down / 60) * w);
            const mu = Math.round((up / 60) * w);
            sumDown += md;
            sumUp += mu;
            ins1m.run(client.id, t, mu, md);
          }
          down = sumDown;
          up = sumUp;
        }
        ins1h.run(client.id, h, up, down);
        lastSeenAt = Math.min(now - 5 * MIN, h + 50 * MIN);
        rxTotal += up;
        txTotal += down;
        if (h >= monthStart) quotaUsed += up + down;

        if (h >= now - 21 * DAY && h < currentHour) {
          if (!session) session = { start: h + Math.floor(rnd() * 25) * MIN, endpoint: endpointFor(`${client.public_key}${Math.floor(h / (3 * DAY))}`), rx: 0, tx: 0 };
          session.rx += up;
          session.tx += down;
        }
      }
      closeSession(Math.min(currentHour, lastActive));

      if (def.quotaGB) quotaUsed = Math.round(def.quotaGB * 1024 * MB * 0.82);
      store.updateClient(client.id, {
        created_at: createdAt,
        rx_total: rxTotal,
        tx_total: txTotal,
        quota_used: quotaUsed,
        quota_period_start: monthStart,
        last_handshake: lastSeenAt,
        last_endpoint: lastSeenAt ? endpointFor(client.public_key) : null,
      });
      if (def.disabled) {
        store.updateClient(client.id, { enabled: 0, disabled_reason: 'manual' });
        store.addEvent('client.disable', `Client "${def.name}" disabled`, { clientId: client.id, actor: 'admin' });
      }
    });
  });
  registerProfiles(store, controller);
  log.info('Demo data ready.');
}

module.exports = { createMockController, seedDemo };
