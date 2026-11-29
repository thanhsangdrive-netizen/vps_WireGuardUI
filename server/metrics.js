'use strict';

// Metrics for Prometheus (text exposition format) and as JSON.
// Metric names follow wg-easy's exporter, so existing Grafana dashboards keep working.

const crypto = require('node:crypto');
const auth = require('./auth');
const { HttpError } = require('./http');

const esc = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (obj) => `{${Object.entries(obj).map(([k, v]) => `${k}="${esc(v)}"`).join(',')}}`;

function createMetrics({ store, vpn, collector, config }) {
  const settings = () => store.getSetting('metrics', { enabled: false, tokenHash: null, createdAt: null });

  function snapshot() {
    const groups = new Map(store.listGroups().map((g) => [g.id, g.name]));
    const status = new Map(vpn.status().map((i) => [i.id, i]));
    const clients = store.listClients().map((c) => {
      const live = collector.live(c.id);
      const p = collector.pendingTotals(c.id);
      return {
        id: c.id,
        name: c.name,
        interfaceId: c.interface_id,
        group: c.group_id ? groups.get(c.group_id) || null : null,
        address: c.address.split('/')[0],
        address6: c.address6 ? c.address6.split('/')[0] : null,
        enabled: !!c.enabled,
        online: !!(c.enabled && live && live.online),
        lastHandshake: (live && live.handshake) || c.last_handshake || null,
        endpoint: (live && live.endpoint) || c.last_endpoint || null,
        // Server-side view: sent = to the client (its download), received = from it (its upload)
        sentBytes: c.tx_total + p.down,
        receivedBytes: c.rx_total + p.up,
        downloadRate: live && c.enabled ? live.downRate : 0,
        uploadRate: live && c.enabled ? live.upRate : 0,
        quotaBytes: c.quota_bytes || null,
        quotaUsedBytes: (c.quota_used || 0) + p.down + p.up,
        expiresAt: c.expires_at || null,
      };
    });
    const interfaces = vpn.ifaces().map((s) => {
      const mine = clients.filter((c) => c.interfaceId === s.id);
      return {
        id: s.id,
        name: s.iface,
        up: !!status.get(s.id)?.up,
        port: s.port,
        address: s.address,
        configuredPeers: mine.length,
        enabledPeers: mine.filter((c) => c.enabled).length,
        connectedPeers: mine.filter((c) => c.online).length,
      };
    });
    return { interfaces, clients };
  }

  function json() {
    const { interfaces, clients } = snapshot();
    const names = new Map(interfaces.map((i) => [i.id, i.name]));
    return {
      version: config.version,
      commit: config.build?.commit || null,
      time: new Date().toISOString(),
      interfaces: interfaces.map(({ id, ...i }) => i),
      clients: clients.map(({ interfaceId, ...c }) => ({ ...c, interface: names.get(interfaceId) || null })),
      totals: {
        configuredPeers: clients.length,
        enabledPeers: clients.filter((c) => c.enabled).length,
        connectedPeers: clients.filter((c) => c.online).length,
        sentBytes: clients.reduce((a, c) => a + c.sentBytes, 0),
        receivedBytes: clients.reduce((a, c) => a + c.receivedBytes, 0),
      },
    };
  }

  function prometheus() {
    const { interfaces, clients } = snapshot();
    const names = new Map(interfaces.map((i) => [i.id, i.name]));
    const out = [];
    const metric = (name, type, help, rows) => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
      for (const [l, v] of rows) out.push(`${name}${labels(l)} ${v}`);
    };
    metric('wireguard_ui_info', 'gauge', 'WireGuard UI version.', [[{ version: config.version, commit: config.build?.commit || '' }, 1]]);
    metric('wireguard_interface_up', 'gauge', 'Whether the WireGuard interface is up.', interfaces.map((i) => [{ interface: i.name }, i.up ? 1 : 0]));
    metric('wireguard_configured_peers', 'gauge', 'Number of configured peers.', interfaces.map((i) => [{ interface: i.name }, i.configuredPeers]));
    metric('wireguard_enabled_peers', 'gauge', 'Number of enabled peers.', interfaces.map((i) => [{ interface: i.name }, i.enabledPeers]));
    metric('wireguard_connected_peers', 'gauge', 'Number of connected peers.', interfaces.map((i) => [{ interface: i.name }, i.connectedPeers]));
    const peer = (c) => ({ interface: names.get(c.interfaceId) || '', enabled: String(c.enabled), address: c.address, name: c.name, group: c.group || '' });
    metric('wireguard_sent_bytes', 'counter', 'Bytes sent to the peer.', clients.map((c) => [peer(c), c.sentBytes]));
    metric('wireguard_received_bytes', 'counter', 'Bytes received from the peer.', clients.map((c) => [peer(c), c.receivedBytes]));
    metric('wireguard_latest_handshake_seconds', 'gauge', 'UNIX time of the latest handshake (0 if never).',
      clients.map((c) => [peer(c), c.lastHandshake ? Math.floor(c.lastHandshake / 1000) : 0]));
    metric('wireguard_peer_connected', 'gauge', 'Whether the peer is connected right now.', clients.map((c) => [peer(c), c.online ? 1 : 0]));
    metric('wireguard_peer_quota_bytes', 'gauge', 'Data limit of the peer (0 = unlimited).', clients.map((c) => [peer(c), c.quotaBytes || 0]));
    metric('wireguard_peer_quota_used_bytes', 'gauge', 'Data used in the current limit period.', clients.map((c) => [peer(c), c.quotaUsedBytes]));
    return `${out.join('\n')}\n`;
  }

  /** Bearer token check for scrapers (a signed-in admin is let through as well). */
  function authorize(ctx) {
    const s = settings();
    if (!s.enabled) throw new HttpError(404, 'Metrics are turned off. Turn them on under Settings → Metrics.');
    if (ctx.user) return;
    const m = /^Bearer\s+(\S+)$/i.exec(String(ctx.req.headers.authorization || ''));
    const given = m ? auth.sha256(m[1]) : '';
    const ok = s.tokenHash && given.length === s.tokenHash.length
      && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s.tokenHash));
    if (!ok) throw new HttpError(401, 'Send the metrics token as "Authorization: Bearer <token>"');
  }

  return {
    json,
    prometheus,
    authorize,
    state: () => {
      const s = settings();
      return { enabled: !!s.enabled, hasToken: !!s.tokenHash, tokenCreatedAt: s.createdAt || null };
    },
    setEnabled(enabled, actor) {
      store.setSetting('metrics', { ...settings(), enabled: !!enabled });
      store.addEvent('settings', `Metrics endpoints turned ${enabled ? 'on' : 'off'}`, { actor });
    },
    newToken(actor) {
      const token = `wgm_${auth.randomToken(24)}`;
      store.setSetting('metrics', { ...settings(), tokenHash: auth.sha256(token), createdAt: Date.now() });
      store.addEvent('settings', 'New metrics token created (the old one stopped working)', { actor });
      return token;
    },
  };
}

module.exports = { createMetrics };
