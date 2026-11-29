'use strict';

// Demo mode: 30 days of believable monitoring history (domains, connections, IP changes) for
// the sample clients, a few blocking rules, and a trickle of new lookups for clients that are
// online right now (blocked when a rule says so, like on a real server).

const crypto = require('node:crypto');
const { baseDomain } = require('./dns');
const { MONITOR_DEFAULTS } = require('./monitor');
const { compilePolicy } = require('./blocking');

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// [domains, address prefix, share of traffic, QUIC?]
const SITES = {
  facebook: [['www.facebook.com', 'graph.facebook.com', 'scontent.xx.fbcdn.net', 'static.xx.fbcdn.net'], '157.240', 6, true],
  instagram: [['i.instagram.com', 'www.instagram.com', 'scontent.cdninstagram.com'], '157.240', 5, true],
  messenger: [['edge-mqtt.facebook.com', 'b-graph.facebook.com'], '157.240', 1, false],
  tiktok: [['www.tiktok.com', 'v16-webapp.tiktok.com', 'p16-sign-sg.tiktokcdn.com'], '23.40', 7, false],
  youtube: [['www.youtube.com', 'i.ytimg.com', 'rr3---sn-8pxuuxa-i5oe.googlevideo.com', 'rr5---sn-8pxuuxa-q4fl.googlevideo.com'], '142.250', 10, true],
  google: [['www.google.com', 'www.gstatic.com', 'fonts.googleapis.com', 'play.googleapis.com'], '142.251', 1, true],
  zalo: [['chat.zalo.me', 'zalo.me', 'stc-zaloprofile.zdn.vn', 'res-zalo.zadn.vn'], '125.212', 3, false],
  shopee: [['shopee.vn', 'down-vn.img.susercontent.com', 'deo.shopeemobile.com'], '103.192', 3, false],
  news: [['vnexpress.net', 'i1-vnexpress.vnecdn.net', 'tuoitre.vn', 'cdn.tuoitre.vn'], '111.65', 2, false],
  apple: [['gateway.icloud.com', 'gsa.apple.com', 'mesu.apple.com', 'init.itunes.apple.com'], '17.253', 1, false],
  netflix: [['www.netflix.com', 'ipv4-c001-sgn001-ix.1.oca.nflxvideo.net'], '45.57', 9, false],
  spotify: [['spclient.wg.spotify.com', 'audio-ak-spotify-com.akamaized.net'], '35.186', 2, false],
  grab: [['api.grab.com', 'grab-attention.grab.com'], '13.250', 1, false],
  whatsapp: [['g.whatsapp.net', 'mmg.whatsapp.net'], '157.240', 1, false],
  microsoft: [['outlook.office365.com', 'teams.microsoft.com', 'login.microsoftonline.com', 'www.office.com'], '52.98', 4, false],
  onedrive: [['onedrive.live.com', 'my.microsoftpersonalcontent.com'], '13.107', 5, false],
  slack: [['app.slack.com', 'wss-primary.slack.com', 'a.slack-edge.com'], '3.33', 1, false],
  github: [['github.com', 'api.github.com', 'objects.githubusercontent.com'], '140.82', 2, false],
  gdocs: [['docs.google.com', 'drive.google.com', 'mail.google.com'], '142.250', 3, true],
  figma: [['www.figma.com', 's3-alpha.figma.com'], '18.155', 4, false],
  zoom: [['us05web.zoom.us', 'zoom.us'], '170.114', 6, false],
  chatgpt: [['chatgpt.com', 'ab.chatgpt.com'], '104.18', 1, false],
  claude: [['claude.ai', 'api.claude.ai'], '160.79', 1, false],
  backblaze: [['api.backblazeb2.com', 'pod-000-1124-11.backblaze.com'], '149.137', 20, false],
  ubuntu: [['archive.ubuntu.com', 'security.ubuntu.com', 'esm.ubuntu.com'], '91.189', 2, false],
  ntp: [['ntp.ubuntu.com', '0.pool.ntp.org'], '185.125', 0, false],
  docker: [['registry-1.docker.io', 'production.cloudflare.docker.com'], '104.16', 3, false],
  grafana: [['grafana.com', 'prometheus-prod-13-prod-us-east-0.grafana.net'], '34.120', 1, false],
  iot: [['a1.tuyaus.com', 'm1.tuyaus.com', 'api.io.mi.com'], '52.42', 0, false],
};

const PROFILES = {
  phone: ['facebook', 'instagram', 'messenger', 'tiktok', 'youtube', 'google', 'zalo', 'shopee', 'news', 'apple', 'spotify', 'grab', 'whatsapp'],
  tablet: ['youtube', 'netflix', 'google', 'news', 'apple', 'facebook'],
  laptop: ['microsoft', 'onedrive', 'slack', 'gdocs', 'google', 'zoom', 'chatgpt', 'news', 'youtube', 'facebook', 'zalo'],
  designer: ['figma', 'gdocs', 'slack', 'google', 'claude', 'github', 'youtube', 'apple', 'zoom'],
  server: ['backblaze', 'ubuntu', 'ntp', 'docker', 'github'],
  monitoring: ['grafana', 'ubuntu', 'ntp', 'github'],
  router: ['youtube', 'netflix', 'facebook', 'tiktok', 'zalo', 'google', 'iot', 'microsoft', 'shopee', 'news'],
};

const PROFILE_OF = {
  "Alice's iPhone": 'phone', 'Bob - Pixel 8': 'phone', 'Travel Phone': 'phone', 'Old Android': 'phone',
  'Guest Tablet': 'tablet', 'Office Laptop': 'laptop', 'Design MacBook': 'designer', 'NAS Backup': 'server',
  'Monitoring Server': 'monitoring', 'Home Router': 'router', 'Branch Office Router': 'router',
};
// Phones change networks during a session (Wi-Fi to 4G)
const MOBILE = new Set(['phone', 'tablet']);

function seeded(str) {
  const h = crypto.createHash('sha256').update(str).digest();
  let s = h.readUInt32LE(0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
const clampNow = (t) => Math.min(Date.now(), t);
const addressFor = (prefix, rnd) => `${prefix}.${1 + Math.floor(rnd() * 254)}.${1 + Math.floor(rnd() * 254)}`;

/** Lookups and connections of one client during one hour; bytes split over the sites it used. */
function hourActivity(profile, rnd, hour, totalDown, totalUp, clientId) {
  const sites = PROFILES[profile];
  const n = Math.max(3, Math.round(sites.length * (0.35 + rnd() * 0.5)));
  const used = [...sites].sort(() => rnd() - 0.5).slice(0, n);
  if (profile === 'server' || profile === 'monitoring') used.push(sites[0]);
  const weights = used.map((s) => SITES[s][2] + 0.2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const dns = [];
  const flows = [];
  used.forEach((site, i) => {
    const [domains, prefix, , quic] = SITES[site];
    const share = weights[i] / sum;
    const t0 = clampNow(hour + Math.floor(rnd() * 50) * MIN);
    for (const d of domains) {
      if (rnd() < 0.3) continue;
      const q = 1 + Math.floor(rnd() * (profile === 'router' ? 40 : 12));
      dns.push({ clientId, hour, domain: d, base: baseDomain(d), queries: q, blocked: 0, first: t0, last: clampNow(Math.min(hour + HOUR - 1, t0 + Math.floor(rnd() * 40) * MIN)) });
    }
    const conns = 1 + Math.floor(rnd() * 6);
    for (let k = 0; k < Math.min(conns, 3); k++) {
      const dst = addressFor(prefix, rnd);
      const proto = quic && rnd() < 0.5 ? 'udp' : 'tcp';
      flows.push({
        clientId, hour, proto, dst, port: rnd() < 0.05 ? 80 : 443, domain: pick(rnd, domains),
        conns: 1 + Math.floor(rnd() * 4), up: Math.round((totalUp * share) / Math.min(conns, 3)), down: Math.round((totalDown * share) / Math.min(conns, 3)),
        first: clampNow(t0), last: clampNow(Math.min(hour + HOUR - 1, t0 + Math.floor(rnd() * 45) * MIN)),
      });
    }
  });
  if (profile === 'phone' && rnd() < 0.2) {
    // A blocked attempt to switch to encrypted DNS
    dns.push({ clientId, hour, domain: 'dns.google', base: 'dns.google', queries: 1, blocked: 1, first: hour + 5 * MIN, last: hour + 5 * MIN });
  }
  return { dns, flows };
}

/** Adds up blocked lookups per rule: Map<ruleId, { n, last }>. */
function countHit(hits, id, n, last) {
  const h = hits.get(id);
  if (h) { h.n += n; h.last = Math.max(h.last, last); } else hits.set(id, { n, last });
}

/** Sample rules, once (an admin may delete them): a company-wide block with an exception, and address rules. */
function seedBlockingDemo({ store }) {
  if (store.getSetting('demoBlocking')) return;
  store.setSetting('demoBlocking', true);
  const groupId = (name) => store.getGroupByName(name)?.id;
  const clientId = (name) => store.listClients().find((c) => c.name === name)?.id;
  const since = Date.now() - 6 * DAY;
  let k = 0;
  const add = (scope, targetId, kind, value, action, note) => {
    if (scope !== 'all' && !targetId) return;
    const [id] = store.addBlockRules({ scope, targetId: targetId || 0, action, note, items: [{ kind, value }] }, 'admin');
    store.db.prepare('UPDATE block_rules SET created_at = ? WHERE id = ?').run(since + (k++) * 3 * HOUR, id);
  };
  add('all', 0, 'domain', 'tiktok.com', 'block', 'Company policy: no short videos on work devices');
  add('client', clientId('Travel Phone'), 'domain', 'tiktok.com', 'allow', 'Social media manager');
  add('group', groupId('Guests'), 'domain', 'netflix.com', 'block', 'No streaming on guest access');
  add('all', 0, 'address', 'any:25/tcp', 'block', 'No direct outgoing mail');
  add('group', groupId('Guests'), 'address', '192.168.1.0/24', 'block', 'Keep guests off the home LAN');

  // Lookups made after the rules were added show up as blocked
  const policy = compilePolicy(store.listBlockRules());
  const who = new Map(store.listClients().map((c) => [c.id, { id: c.id, groupId: c.group_id }]));
  const rows = store.db.prepare('SELECT client_id, hour, domain, queries, last_seen FROM dns_log WHERE hour >= ? AND blocked = 0').all(Math.floor(since / HOUR) * HOUR);
  const mark = store.db.prepare('UPDATE dns_log SET blocked = queries WHERE client_id = ? AND hour = ? AND domain = ?');
  const hits = new Map();
  store.tx(() => {
    for (const r of rows) {
      const hit = policy.decide(who.get(r.client_id), r.domain);
      if (hit?.action !== 'block') continue;
      mark.run(r.client_id, r.hour, r.domain);
      countHit(hits, hit.id, r.queries, r.last_seen);
    }
  });
  if (hits.size) store.addBlockHits(hits);
}

function seedMonitoringDemo({ store, log }) {
  const has = store.db.prepare('SELECT 1 FROM dns_log LIMIT 1').get();
  if (!store.getSetting('monitoring')) store.setSetting('monitoring', { ...MONITOR_DEFAULTS, enabled: true });
  if (has) { seedBlockingDemo({ store }); return; }
  log.info('Seeding 30 days of demo monitoring history...');
  const now = Date.now();
  const from = now - 30 * DAY;
  const hourly = store.db.prepare('SELECT ts, rx, tx FROM traffic_1h WHERE client_id = ? AND ts >= ? ORDER BY ts');
  const sessions = store.db.prepare('SELECT id, started_at, ended_at, last_seen, endpoint FROM conn_sessions WHERE client_id = ? AND started_at >= ?');
  const hasEndpoint = store.db.prepare('SELECT 1 FROM conn_endpoints WHERE session_id = ? LIMIT 1');
  for (const c of store.listClients()) {
    const profile = PROFILE_OF[c.name] || 'laptop';
    const rnd = seeded(`monitor:${c.name}`);
    const dns = [];
    const flows = [];
    for (const h of hourly.all(c.id, from)) {
      const a = hourActivity(profile, rnd, h.ts, h.tx, h.rx, c.id);
      dns.push(...a.dns);
      flows.push(...a.flows);
    }
    if (dns.length) store.addDnsLog(dns);
    if (flows.length) store.addFlowLog(flows);
    for (const s of sessions.all(c.id, from)) {
      if (hasEndpoint.get(s.id) || !s.endpoint) continue;
      store.addConnEndpoint(c.id, s.id, s.started_at, s.endpoint);
      const end = s.ended_at || s.last_seen;
      if (MOBILE.has(profile) && end - s.started_at > 2 * HOUR && rnd() < 0.6) {
        const at = s.started_at + Math.floor((end - s.started_at) * (0.3 + rnd() * 0.4));
        store.addConnEndpoint(c.id, s.id, at, `198.51.100.${10 + Math.floor(rnd() * 200)}:${20000 + Math.floor(rnd() * 40000)}`);
      }
    }
  }
  seedBlockingDemo({ store });
}

/** A few lookups and connections per minute for clients that are online in the demo. */
function simulateMonitoring({ store, collector }) {
  const settings = store.getSetting('monitoring', {});
  if (!settings || !settings.enabled) return;
  const now = Date.now();
  const hour = Math.floor(now / HOUR) * HOUR;
  const rnd = seeded(`tick:${now}`);
  const policy = compilePolicy(store.listBlockRules());
  const hits = new Map();
  const dns = [];
  const flows = [];
  for (const c of store.listClients()) {
    if (!c.monitor || !collector.live(c.id)?.online) continue;
    const a = hourActivity(PROFILE_OF[c.name] || 'laptop', rnd, hour, 2_000_000 * rnd(), 300_000 * rnd(), c.id);
    for (const d of a.dns) {
      d.queries = Math.max(1, Math.round(d.queries / 30));
      d.first = now;
      d.last = now;
      const hit = policy.decide({ id: c.id, groupId: c.group_id }, d.domain);
      if (hit?.action === 'block') { d.blocked = d.queries; countHit(hits, hit.id, d.queries, now); }
    }
    for (const f of a.flows) { f.conns = 1; f.first = now - 30_000; f.last = now; }
    if (settings.dns !== false) dns.push(...a.dns.slice(0, 4));
    if (settings.flows !== false) flows.push(...a.flows.slice(0, 3));
  }
  if (dns.length) store.addDnsLog(dns);
  if (flows.length) store.addFlowLog(flows);
  if (hits.size) store.addBlockHits(hits);
}

module.exports = { seedMonitoringDemo, simulateMonitoring, hourActivity };
