'use strict';

// Polls `wg show dump`, turns cumulative counters into per-minute traffic,
// tracks connection sessions and enforces expiry dates / data limits.

const { HOUR } = require('./store');

const ONLINE_MS = 180_000; // WireGuard re-handshakes every 2 minutes while active
const FLUSH_MS = 60_000;

/** "203.0.113.5:51820" / "[2001:db8::5]:51820" -> the address without the port. */
const endpointIp = (e) => (e ? String(e).replace(/^\[([^\]]+)\]:\d+$/, '$1').replace(/^([^:]+):\d+$/, '$1') : null);

function createCollector({ config, store, vpn, log }) {
  const live = new Map(); // clientId -> { online, handshake, heardAt, endpoint, downRate, upRate, history }
  const lastCounters = new Map(); // publicKey -> { rx, tx }
  const pending = new Map(); // `${clientId}:${minute}` -> { clientId, ts, rx, tx }
  const seen = new Map(); // clientId -> { rx, tx, handshake, endpoint }
  const openSessions = new Map(); // clientId -> { id, startedAt, lastSeen, endpoint, rx, tx, dirty }
  const global = []; // [{ t, down, up }]
  const historyLen = Math.ceil((10 * 60_000) / config.pollMs);

  let lastPollAt = 0;
  let lastFlushAt = Date.now();
  let lastPurgeAt = 0;
  let lastError = null;
  let polling = false;
  let timer = null;

  for (const s of store.listOpenConnSessions()) {
    openSessions.set(s.client_id, {
      id: s.id, startedAt: s.started_at, lastSeen: s.last_seen, endpoint: s.endpoint, rx: s.rx, tx: s.tx, dirty: false,
    });
  }

  function addPending(clientId, ts, rx, tx) {
    const minute = Math.floor(ts / 60_000) * 60_000;
    const key = `${clientId}:${minute}`;
    const p = pending.get(key);
    if (p) { p.rx += rx; p.tx += tx; } else pending.set(key, { clientId, ts: minute, rx, tx });
  }

  function trackSession(clientId, online, now, handshake, endpoint, dRx, dTx) {
    let s = openSessions.get(clientId);
    if (online) {
      if (!s) {
        const startedAt = Math.min(now, handshake || now);
        s = { id: store.openConnSession(clientId, startedAt, endpoint), startedAt, lastSeen: now, endpoint, rx: 0, tx: 0 };
        openSessions.set(clientId, s);
        if (endpoint) store.addConnEndpoint(clientId, s.id, startedAt, endpoint);
      } else if (endpoint && endpointIp(endpoint) !== endpointIp(s.endpoint)) {
        // The device moved to another network (Wi-Fi to 4G...): keep every public IP of the session.
        // Port-only changes are NAT rebinding on the same network, not worth a line.
        store.addConnEndpoint(clientId, s.id, now, endpoint);
      }
      s.rx += dRx;
      s.tx += dTx;
      s.lastSeen = now;
      if (endpoint) s.endpoint = endpoint;
      s.dirty = true;
    } else if (s) {
      s.rx += dRx;
      s.tx += dTx;
      // The peer counts as online for a while after its last handshake; end the
      // session shortly after that handshake instead of when the window expired.
      let endedAt = s.lastSeen;
      if (handshake) endedAt = Math.min(endedAt, handshake + 135_000);
      endedAt = Math.max(endedAt, s.startedAt);
      store.closeConnSession(s.id, endedAt, s.rx, s.tx);
      openSessions.delete(clientId);
    }
  }

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const now = Date.now();
      const dump = await vpn.dump();
      lastError = null;
      const clients = store.listClients();
      const byKey = new Map(clients.map((c) => [c.public_key, c]));
      const dt = lastPollAt ? (now - lastPollAt) / 1000 : 0;
      const present = new Set();
      let totalDown = 0;
      let totalUp = 0;

      for (const peer of dump.peers) {
        const c = byKey.get(peer.publicKey);
        if (!c) continue;
        present.add(c.id);

        const prev = lastCounters.get(peer.publicKey) || { rx: c.wg_rx_seen || 0, tx: c.wg_tx_seen || 0 };
        // Counters reset when the interface restarts or the peer is re-added
        const dRx = peer.rx >= prev.rx ? peer.rx - prev.rx : peer.rx;
        const dTx = peer.tx >= prev.tx ? peer.tx - prev.tx : peer.tx;
        lastCounters.set(peer.publicKey, { rx: peer.rx, tx: peer.tx });
        if (dRx || dTx) addPending(c.id, now, dRx, dTx);

        const handshake = peer.latestHandshake ? peer.latestHandshake * 1000 : 0;
        const online = handshake > 0 && now - handshake < ONLINE_MS;
        seen.set(c.id, { rx: peer.rx, tx: peer.tx, handshake: handshake || null, endpoint: peer.endpoint });

        const downRate = dt ? dTx / dt : 0;
        const upRate = dt ? dRx / dt : 0;
        totalDown += downRate;
        totalUp += upRate;

        let l = live.get(c.id);
        if (!l) {
          // heardAt: when the peer last sent anything (keepalives included). Unknown at start-up,
          // so a peer with a recent handshake counts as just heard from.
          l = { history: [], heardAt: online ? now : handshake || null };
          live.set(c.id, l);
        } else if (dRx > 0) l.heardAt = now;
        Object.assign(l, { online, handshake: handshake || null, endpoint: peer.endpoint, downRate, upRate });
        if (dt) {
          l.history.push([now, Math.round(downRate), Math.round(upRate)]);
          if (l.history.length > historyLen) l.history.shift();
        }
        trackSession(c.id, online, now, handshake, peer.endpoint, dRx, dTx);
      }

      const ids = new Set(clients.map((c) => c.id));
      for (const [id, l] of live) {
        if (!ids.has(id)) live.delete(id);
        else if (!present.has(id)) Object.assign(l, { online: false, downRate: 0, upRate: 0 });
      }
      for (const id of [...openSessions.keys()]) {
        if (!present.has(id)) {
          if (ids.has(id)) trackSession(id, false, now, 0, null, 0, 0);
          else openSessions.delete(id);
        }
      }

      if (dt) {
        global.push({ t: now, down: Math.round(totalDown), up: Math.round(totalUp) });
        if (global.length > historyLen) global.shift();
      }
      lastPollAt = now;

      if (now - lastFlushAt >= FLUSH_MS) flush(now);
      else enforceExpiry(now);
      if (now - lastPurgeAt >= HOUR) {
        store.purge(now);
        lastPurgeAt = now;
      }
    } catch (err) {
      lastError = err.message;
      log.warn(`Traffic poll failed: ${err.message}`);
    } finally {
      polling = false;
    }
  }

  function flush(now = Date.now()) {
    const entries = [...pending.values()];
    pending.clear();
    store.tx(() => {
      if (entries.length) store.addTraffic(entries);
      for (const [id, s] of seen) store.updateClientRuntime(id, s.rx, s.tx, s.handshake, s.endpoint);
      for (const s of openSessions.values()) {
        if (s.dirty) {
          store.updateConnSession(s.id, s.lastSeen, s.endpoint, s.rx, s.tx);
          s.dirty = false;
        }
      }
    });
    seen.clear();
    lastFlushAt = now;
    enforce(now);
  }

  /** Disable clients whose access date passed (between flushes). */
  function enforceExpiry(now) {
    let changed = false;
    for (const c of store.listClients()) {
      if (c.enabled && c.expires_at && c.expires_at <= now) {
        vpn.setEnabled(c.id, false, 'system', 'expired');
        changed = true;
      }
    }
    if (changed) vpn.apply().catch(() => {});
  }

  const monthKey = (t) => {
    const d = new Date(t);
    return d.getFullYear() * 12 + d.getMonth();
  };

  /** Disable expired / over-quota clients and roll monthly quotas over. */
  function enforce(now = Date.now()) {
    let changed = false;
    for (const c of store.listClients()) {
      if (c.quota_period === 'monthly' && c.quota_period_start && monthKey(c.quota_period_start) !== monthKey(now)) {
        const reenable = !c.enabled && c.disabled_reason === 'quota';
        store.updateClient(c.id, {
          quota_used: 0,
          quota_period_start: now,
          ...(reenable ? { enabled: 1, disabled_reason: null } : {}),
        });
        store.addEvent('client.quota', `Monthly data usage reset for "${c.name}"`, { clientId: c.id, actor: 'system' });
        if (reenable) changed = true;
        continue;
      }
      if (!c.enabled) continue;
      if (c.expires_at && c.expires_at <= now) {
        vpn.setEnabled(c.id, false, 'system', 'expired');
        changed = true;
      } else if (c.quota_bytes && c.quota_used >= c.quota_bytes) {
        vpn.setEnabled(c.id, false, 'system', 'quota');
        changed = true;
      }
    }
    if (changed) vpn.apply().catch(() => {});
    return changed;
  }

  return {
    start() {
      // Cut off anything that expired or ran out of data while the app was down
      try { enforce(); } catch (err) { log.warn(`Startup enforcement failed: ${err.message}`); }
      poll();
      timer = setInterval(poll, config.pollMs);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      try { flush(); } catch (err) { log.warn(`Final flush failed: ${err.message}`); }
    },
    poll,
    flush,
    enforce,
    live: (id) => live.get(Number(id)) || null,
    globalHistory: () => global,
    status: () => ({ lastPollAt, lastError, pollMs: config.pollMs }),
    /** Unflushed traffic (so "today" numbers are not up to a minute behind). */
    pendingTotals(clientId = null) {
      let down = 0;
      let up = 0;
      for (const p of pending.values()) {
        if (clientId && p.clientId !== Number(clientId)) continue;
        down += p.tx;
        up += p.rx;
      }
      return { down, up };
    },
  };
}

module.exports = { createCollector, ONLINE_MS, endpointIp };
