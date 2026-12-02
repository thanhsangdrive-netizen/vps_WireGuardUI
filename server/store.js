'use strict';

const { transaction } = require('./db');

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const CLIENT_FIELDS = new Set([
  'name', 'note', 'enabled', 'disabled_reason', 'private_key', 'public_key', 'preshared_key',
  'address', 'address6', 'allowed_ips', 'dns', 'keepalive', 'expires_at', 'quota_bytes',
  'quota_used', 'quota_period', 'quota_period_start', 'rx_total', 'tx_total', 'wg_rx_seen',
  'wg_tx_seen', 'last_handshake', 'last_endpoint', 'created_at',
  'interface_id', 'routed_ips', 'mtu', 'peer_endpoint', 'peer_keepalive', 'group_id', 'firewall', 'monitor',
  'exit_for', 'exit_fallback', 'honey_default_route',
]);

const norm = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

function createStore(db) {
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  const tx = (fn) => transaction(db, fn);

  // ---------------------------------------------------------------- settings
  function getSetting(key, fallback = null) {
    const row = stmt('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch { return fallback; }
  }
  function setSetting(key, value) {
    stmt('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  // -------------------------------------------------------------- interfaces
  /** Interface row -> settings object ({ id, iface, ...settings }). */
  const ifaceFromRow = (r) => (r ? { ...JSON.parse(r.settings), id: r.id, iface: r.name } : null);
  const listInterfaces = () => stmt('SELECT * FROM interfaces ORDER BY id').all().map(ifaceFromRow);
  const getInterface = (id) => ifaceFromRow(stmt('SELECT * FROM interfaces WHERE id = ?').get(Number(id)));
  const settingsJson = (s) => {
    const { id, iface, ...rest } = s;
    return JSON.stringify(rest);
  };
  const insertInterface = (name, settings, id = null) =>
    Number((id
      ? stmt('INSERT INTO interfaces (id, name, settings, created_at) VALUES (?, ?, ?, ?)').run(id, name, settingsJson(settings), Date.now())
      : stmt('INSERT INTO interfaces (name, settings, created_at) VALUES (?, ?, ?)').run(name, settingsJson(settings), Date.now())
    ).lastInsertRowid);
  const saveInterface = (id, settings) =>
    stmt('UPDATE interfaces SET settings = ? WHERE id = ?').run(settingsJson(settings), Number(id));
  const deleteInterface = (id) => stmt('DELETE FROM interfaces WHERE id = ?').run(Number(id));

  // ------------------------------------------------------------------ groups
  const listGroups = () => stmt('SELECT * FROM groups ORDER BY name COLLATE NOCASE').all();
  const getGroup = (id) => stmt('SELECT * FROM groups WHERE id = ?').get(Number(id));
  const getGroupByName = (name) => stmt('SELECT * FROM groups WHERE name = ? COLLATE NOCASE').get(name);
  const insertGroup = (g) =>
    Number(stmt('INSERT INTO groups (name, kind, color, description, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(g.name, g.kind, g.color, g.description || '', Date.now()).lastInsertRowid);
  const updateGroup = (id, g) =>
    stmt('UPDATE groups SET name = ?, kind = ?, color = ?, description = ? WHERE id = ?')
      .run(g.name, g.kind, g.color, g.description || '', Number(id));
  /** An internet exit no longer serves a deleted group or client (ids may be reused). */
  function dropExitTarget(token) {
    for (const e of stmt("SELECT id, exit_for FROM clients WHERE exit_for IS NOT NULL AND exit_for != 'all'").all()) {
      const next = e.exit_for.split(',').filter((x) => x && x !== token).join(',');
      if (next !== e.exit_for) stmt('UPDATE clients SET exit_for = ? WHERE id = ?').run(next, e.id);
    }
  }

  function deleteGroup(id) {
    tx(() => {
      dropExitTarget(`g:${Number(id)}`);
      stmt('UPDATE clients SET group_id = NULL WHERE group_id = ?').run(Number(id));
      stmt("DELETE FROM block_rules WHERE scope = 'group' AND target_id = ?").run(Number(id));
      stmt('DELETE FROM groups WHERE id = ?').run(Number(id));
    });
  }

  // ------------------------------------------------------------------- users
  const countUsers = () => stmt('SELECT COUNT(*) AS n FROM users').get().n;
  const getUserByName = (u) => stmt('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(u);
  const getUserById = (id) => stmt('SELECT * FROM users WHERE id = ?').get(id);
  const createUser = (username, hash) =>
    Number(stmt('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)')
      .run(username, hash, Date.now()).lastInsertRowid);
  const setUserPassword = (id, hash) => stmt('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id);
  const listUsers = () => stmt('SELECT * FROM users ORDER BY id').all();
  const getUserBySsoSubject = (sub) => stmt('SELECT * FROM users WHERE sso_subject = ?').get(sub);
  const createSsoUser = (username, subject, unusableHash) =>
    Number(stmt('INSERT INTO users (username, password_hash, created_at, sso_subject) VALUES (?, ?, ?, ?)')
      .run(username, unusableHash, Date.now(), subject).lastInsertRowid);
  const deleteUser = (id) => stmt('DELETE FROM users WHERE id = ?').run(Number(id));

  // Two-factor sign-in (TOTP). recovery_codes holds a JSON array of SHA-256 hashes.
  function setUserTotp(id, { secret = null, enabled = false, lastStep = null, recoveryHashes = null }) {
    stmt('UPDATE users SET totp_secret = ?, totp_enabled = ?, totp_last_step = ?, recovery_codes = ? WHERE id = ?')
      .run(secret, enabled ? 1 : 0, lastStep, recoveryHashes ? JSON.stringify(recoveryHashes) : null, Number(id));
  }
  const setTotpLastStep = (id, step) => stmt('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, Number(id));
  const setRecoveryHashes = (id, hashes) => stmt('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(hashes), Number(id));

  // ------------------------------------------------------------ auth sessions
  const createAuthSession = (tokenHash, userId, expiresAt, ip, ua) =>
    stmt('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tokenHash, userId, Date.now(), expiresAt, ip || null, (ua || '').slice(0, 300));
  const getAuthSession = (tokenHash) =>
    stmt(`SELECT s.token_hash, s.expires_at, u.id AS user_id, u.username
          FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(tokenHash);
  const deleteAuthSession = (tokenHash) => stmt('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
  const deleteOtherAuthSessions = (userId, keepHash) =>
    stmt('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepHash);

  // ----------------------------------------------------------------- clients
  const listClients = (interfaceId = null) => (interfaceId
    ? stmt('SELECT * FROM clients WHERE interface_id = ? ORDER BY id').all(Number(interfaceId))
    : stmt('SELECT * FROM clients ORDER BY id').all());
  const getClient = (id) => stmt('SELECT * FROM clients WHERE id = ?').get(Number(id));

  function insertClient(c) {
    const now = Date.now();
    const keys = Object.keys(c).filter((k) => CLIENT_FIELDS.has(k));
    const cols = [...keys, 'updated_at'];
    if (!keys.includes('created_at')) cols.push('created_at');
    const vals = [...keys.map((k) => norm(c[k])), now];
    if (!keys.includes('created_at')) vals.push(now);
    const sql = `INSERT INTO clients (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
    return Number(db.prepare(sql).run(...vals).lastInsertRowid);
  }

  function updateClient(id, fields) {
    const keys = Object.keys(fields).filter((k) => CLIENT_FIELDS.has(k));
    if (!keys.length) return;
    const sql = `UPDATE clients SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
    stmt(sql).run(...keys.map((k) => norm(fields[k])), Date.now(), Number(id));
  }

  /** Delete a client but keep its name for the history (sessions, domains, traffic) it leaves behind. */
  function deleteClient(id) {
    tx(() => {
      stmt(`INSERT OR REPLACE INTO client_archive (id, name, address, deleted_at)
        SELECT id, name, address, ? FROM clients WHERE id = ?`).run(Date.now(), Number(id));
      stmt("DELETE FROM block_rules WHERE scope = 'client' AND target_id = ?").run(Number(id));
      dropExitTarget(`c:${Number(id)}`);
      stmt('DELETE FROM clients WHERE id = ?').run(Number(id));
    });
  }

  /** Runtime counters written by the collector (does not touch updated_at). */
  const updateClientRuntime = (id, rxSeen, txSeen, handshake, endpoint) =>
    stmt(`UPDATE clients SET wg_rx_seen = ?, wg_tx_seen = ?,
      last_handshake = COALESCE(?, last_handshake), last_endpoint = COALESCE(?, last_endpoint) WHERE id = ?`)
      .run(rxSeen, txSeen, handshake || null, endpoint || null, id);

  // ----------------------------------------------------------------- traffic
  /**
   * @param {Array<{clientId:number, ts:number, rx:number, tx:number}>} entries per-minute deltas
   */
  function addTraffic(entries) {
    const up1m = stmt(`INSERT INTO traffic_1m (client_id, ts, rx, tx) VALUES (?, ?, ?, ?)
      ON CONFLICT(client_id, ts) DO UPDATE SET rx = rx + excluded.rx, tx = tx + excluded.tx`);
    const up1h = stmt(`INSERT INTO traffic_1h (client_id, ts, rx, tx) VALUES (?, ?, ?, ?)
      ON CONFLICT(client_id, ts) DO UPDATE SET rx = rx + excluded.rx, tx = tx + excluded.tx`);
    const totals = stmt(`UPDATE clients SET rx_total = rx_total + ?, tx_total = tx_total + ?,
      quota_used = quota_used + ? WHERE id = ?`);
    for (const e of entries) {
      const m = Math.floor(e.ts / MIN) * MIN;
      const h = Math.floor(e.ts / HOUR) * HOUR;
      up1m.run(e.clientId, m, e.rx, e.tx);
      up1h.run(e.clientId, h, e.rx, e.tx);
      totals.run(e.rx, e.tx, e.rx + e.tx, e.clientId);
    }
  }

  /** Zero-filled time series. Buckets < 1h read the per-minute table. */
  function trafficSeries({ from, to, bucketMs, shiftMs = 0, clientId = null }) {
    const table = bucketMs < HOUR ? 'traffic_1m' : 'traffic_1h';
    const where = clientId ? 'AND client_id = ?' : '';
    const params = [shiftMs, bucketMs, from, to];
    if (clientId) params.push(Number(clientId));
    const rows = stmt(`SELECT ((ts + ?) / ?) AS b, SUM(tx) AS down, SUM(rx) AS up
      FROM ${table} WHERE ts >= ? AND ts < ? ${where} GROUP BY b`).all(...params);
    const byBucket = new Map(rows.map((r) => [Number(r.b), r]));
    const first = Math.floor((from + shiftMs) / bucketMs);
    const last = Math.floor((to - 1 + shiftMs) / bucketMs);
    const points = [];
    for (let b = first; b <= last; b++) {
      const r = byBucket.get(b);
      points.push({ t: b * bucketMs - shiftMs, down: r ? r.down : 0, up: r ? r.up : 0 });
    }
    return points;
  }

  function trafficByClient({ from, to = Date.now() + HOUR, table = 'traffic_1h' }) {
    return stmt(`SELECT client_id, SUM(tx) AS down, SUM(rx) AS up FROM ${table}
      WHERE ts >= ? AND ts < ? GROUP BY client_id ORDER BY SUM(tx) + SUM(rx) DESC`).all(from, to);
  }

  function trafficTotal({ from, to = Date.now() + HOUR, table = 'traffic_1h', clientId = null }) {
    const where = clientId ? 'AND client_id = ?' : '';
    const params = [from, to];
    if (clientId) params.push(Number(clientId));
    const r = stmt(`SELECT COALESCE(SUM(tx), 0) AS down, COALESCE(SUM(rx), 0) AS up,
      COUNT(DISTINCT client_id) AS clients FROM ${table} WHERE ts >= ? AND ts < ? ${where}`).get(...params);
    return { down: r.down, up: r.up, clients: r.clients };
  }

  /** Usage by local weekday (0 = Sunday) x hour of day. */
  function trafficHeatmap({ from, shiftMs = 0, clientId = null }) {
    const where = clientId ? 'AND client_id = ?' : '';
    const params = [shiftMs, shiftMs, from];
    if (clientId) params.push(Number(clientId));
    return stmt(`SELECT (((ts + ?) / ${DAY}) + 4) % 7 AS dow, ((ts + ?) / ${HOUR}) % 24 AS hour,
      SUM(rx + tx) AS bytes FROM traffic_1h WHERE ts >= ? ${where} GROUP BY dow, hour`).all(...params);
  }

  function peakBucket({ from, to, bucketMs, shiftMs = 0 }) {
    const table = bucketMs < HOUR ? 'traffic_1m' : 'traffic_1h';
    return stmt(`SELECT ((ts + ?) / ?) AS b, SUM(rx + tx) AS bytes FROM ${table}
      WHERE ts >= ? AND ts < ? GROUP BY b ORDER BY bytes DESC LIMIT 1`).get(shiftMs, bucketMs, from, to);
  }

  // ------------------------------------------------------- connection sessions
  const openConnSession = (clientId, startedAt, endpoint) =>
    Number(stmt('INSERT INTO conn_sessions (client_id, started_at, last_seen, endpoint) VALUES (?, ?, ?, ?)')
      .run(clientId, startedAt, startedAt, endpoint || null).lastInsertRowid);
  const updateConnSession = (id, lastSeen, endpoint, rx, tx) =>
    stmt('UPDATE conn_sessions SET last_seen = ?, endpoint = COALESCE(?, endpoint), rx = ?, tx = ? WHERE id = ?')
      .run(lastSeen, endpoint || null, rx, tx, id);
  const closeConnSession = (id, endedAt, rx, tx) =>
    stmt('UPDATE conn_sessions SET ended_at = ?, last_seen = ?, rx = ?, tx = ? WHERE id = ?').run(endedAt, endedAt, rx, tx, id);
  const listOpenConnSessions = () => stmt('SELECT * FROM conn_sessions WHERE ended_at IS NULL').all();

  function listConnSessions({ clientId = null, limit = 50, before = null } = {}) {
    const conds = [];
    const params = [];
    if (clientId) { conds.push('s.client_id = ?'); params.push(Number(clientId)); }
    if (before) { conds.push('s.started_at < ?'); params.push(Number(before)); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    params.push(Math.min(500, Math.max(1, Number(limit) || 50)));
    return stmt(`SELECT s.*, COALESCE(c.name, a.name) AS client_name FROM conn_sessions s
      LEFT JOIN clients c ON c.id = s.client_id LEFT JOIN client_archive a ON a.id = s.client_id
      ${where} ORDER BY s.started_at DESC LIMIT ?`).all(...params);
  }

  function connStats({ from, clientId = null }) {
    const where = clientId ? 'AND client_id = ?' : '';
    const params = [Date.now(), from, from];
    if (clientId) params.push(Number(clientId));
    return stmt(`SELECT COUNT(*) AS sessions,
      COALESCE(SUM(COALESCE(ended_at, ?) - MAX(started_at, ?)), 0) AS online_ms
      FROM conn_sessions WHERE COALESCE(ended_at, last_seen) >= ? ${where}`).get(...params);
  }

  // -------------------------------------------------------------- monitoring
  const addConnEndpoint = (clientId, sessionId, ts, endpoint) =>
    stmt('INSERT INTO conn_endpoints (client_id, session_id, ts, endpoint) VALUES (?, ?, ?, ?)')
      .run(Number(clientId), sessionId || null, ts, String(endpoint));

  /** entries: [{ clientId, hour, domain, base, queries, blocked, first, last }] */
  function addDnsLog(entries) {
    const s = stmt(`INSERT INTO dns_log (client_id, hour, domain, base, queries, blocked, first_seen, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (client_id, hour, domain) DO UPDATE SET queries = queries + excluded.queries,
        blocked = blocked + excluded.blocked, first_seen = MIN(first_seen, excluded.first_seen),
        last_seen = MAX(last_seen, excluded.last_seen)`);
    tx(() => { for (const e of entries) s.run(e.clientId, e.hour, e.domain, e.base, e.queries, e.blocked || 0, e.first, e.last); });
  }

  /** entries: [{ clientId, hour, proto, dst, port, domain, conns, up, down, first, last }] */
  function addFlowLog(entries) {
    const s = stmt(`INSERT INTO flow_log (client_id, hour, proto, dst, port, domain, conns, up, down, first_seen, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (client_id, hour, proto, dst, port) DO UPDATE SET domain = COALESCE(excluded.domain, domain),
        conns = conns + excluded.conns, up = up + excluded.up, down = down + excluded.down,
        first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen)`);
    tx(() => {
      for (const e of entries) s.run(e.clientId, e.hour, e.proto, e.dst, e.port, e.domain || null, e.conns, e.up, e.down, e.first, e.last);
    });
  }

  const likeArg = (q) => `%${String(q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  // The API caps normal pages at 500 rows; CSV downloads ask for up to 100 000
  const pageArgs = (limit, offset) => [Math.min(100_000, Math.max(1, Number(limit) || 100)), Math.max(0, Number(offset) || 0)];
  /** Hourly tables: a range that starts mid-hour still includes that hour. */
  const hourFloor = (t) => Math.floor((Number(t) || 0) / HOUR) * HOUR;

  /** Shared WHERE for the monitoring tables: time range, one client or a group, plus extra conditions. */
  function monitorWhere({ from, to, clientId, groupId, timeCol }, conds = [], params = []) {
    conds.unshift(`${timeCol} >= ?`, `${timeCol} < ?`);
    params.unshift(Number(from) || 0, Number(to) || Date.now() + DAY);
    if (clientId) { conds.push('l.client_id = ?'); params.push(Number(clientId)); }
    if (groupId) { conds.push('l.client_id IN (SELECT id FROM clients WHERE group_id = ?)'); params.push(Number(groupId)); }
    return { where: `WHERE ${conds.join(' AND ')}`, params };
  }
  const NAME_JOIN = 'LEFT JOIN clients c ON c.id = l.client_id LEFT JOIN client_archive a ON a.id = l.client_id';

  /** Domains looked up, grouped by site (by = 'base', e.g. youtube.com) or full name (by = 'domain'). */
  function monitorDomains({ from, to, clientId = null, groupId = null, q = '', by = 'base', blocked = false, limit, offset } = {}) {
    const col = by === 'domain' ? 'l.domain' : 'l.base';
    const conds = [];
    const params = [];
    if (blocked) conds.push('l.blocked > 0');
    if (q) { conds.push("l.domain LIKE ? ESCAPE '\\'"); params.push(likeArg(String(q).toLowerCase())); }
    const w = monitorWhere({ from: hourFloor(from), to, clientId, groupId, timeCol: 'l.hour' }, conds, params);
    const total = stmt(`SELECT COUNT(DISTINCT ${col}) AS n, COALESCE(SUM(l.queries), 0) AS queries FROM dns_log l ${w.where}`).get(...w.params);
    const rows = stmt(`SELECT ${col} AS name, SUM(l.queries) AS queries, SUM(l.blocked) AS blocked,
        COUNT(DISTINCT l.client_id) AS clients, MIN(l.first_seen) AS first_seen, MAX(l.last_seen) AS last_seen,
        ${by === 'domain' ? 'MIN(l.base) AS base' : 'COUNT(DISTINCT l.domain) AS names'}
      FROM dns_log l ${w.where} GROUP BY ${col} ORDER BY ${blocked ? 'blocked DESC, ' : ''}queries DESC, name LIMIT ? OFFSET ?`).all(...w.params, ...pageArgs(limit, offset));
    return { total: total.n, queries: total.queries, rows };
  }

  /** Who looked up a site or domain, with counts. */
  function monitorDomainClients({ from, to, name, by = 'base', groupId = null } = {}) {
    const w = monitorWhere({ from: hourFloor(from), to, groupId, timeCol: 'l.hour' },
      [by === 'domain' ? 'l.domain = ?' : 'l.base = ?'], [String(name).toLowerCase()]);
    return stmt(`SELECT l.client_id, COALESCE(c.name, a.name) AS client_name, c.id IS NULL AS deleted,
        SUM(l.queries) AS queries, MIN(l.first_seen) AS first_seen, MAX(l.last_seen) AS last_seen
      FROM dns_log l ${NAME_JOIN} ${w.where} GROUP BY l.client_id ORDER BY queries DESC LIMIT 200`).all(...w.params);
  }

  /** Where clients connected to: by 'destination' (address + port), 'domain' or 'port'. */
  function monitorFlows({ from, to, clientId = null, groupId = null, q = '', by = 'destination', proto = '', port = null, limit, offset } = {}) {
    const GROUPS = {
      destination: { key: 'l.proto, l.dst, l.port', cols: 'l.proto, l.dst, l.port, MAX(l.domain) AS domain,' },
      domain: { key: 'COALESCE(l.domain, l.dst)', cols: 'COALESCE(l.domain, l.dst) AS name, COUNT(DISTINCT l.dst) AS dsts, GROUP_CONCAT(DISTINCT l.port) AS ports,' },
      port: { key: 'l.proto, l.port', cols: 'l.proto, l.port, COUNT(DISTINCT l.dst) AS dsts,' },
    };
    const g = GROUPS[by] || GROUPS.destination;
    const conds = [];
    const params = [];
    if (q) { conds.push("(l.dst LIKE ? ESCAPE '\\' OR l.domain LIKE ? ESCAPE '\\')"); params.push(likeArg(q), likeArg(String(q).toLowerCase())); }
    if (proto && /^[a-z0-9]{1,12}$/.test(proto)) { conds.push('l.proto = ?'); params.push(proto); }
    if (port !== null && port !== '' && Number.isInteger(Number(port))) { conds.push('l.port = ?'); params.push(Number(port)); }
    const w = monitorWhere({ from: hourFloor(from), to, clientId, groupId, timeCol: 'l.hour' }, conds, params);
    const total = stmt(`SELECT COUNT(*) AS n, COALESCE(SUM(up), 0) AS up, COALESCE(SUM(down), 0) AS down, COALESCE(SUM(conns), 0) AS conns
      FROM (SELECT SUM(l.up) AS up, SUM(l.down) AS down, SUM(l.conns) AS conns FROM flow_log l ${w.where} GROUP BY ${g.key})`).get(...w.params);
    const rows = stmt(`SELECT ${g.cols} SUM(l.conns) AS conns, SUM(l.up) AS up, SUM(l.down) AS down,
        COUNT(DISTINCT l.client_id) AS clients, MIN(l.first_seen) AS first_seen, MAX(l.last_seen) AS last_seen
      FROM flow_log l ${w.where} GROUP BY ${g.key} ORDER BY SUM(l.up) + SUM(l.down) DESC LIMIT ? OFFSET ?`).all(...w.params, ...pageArgs(limit, offset));
    return { total: total.n, up: total.up, down: total.down, conns: total.conns, rows };
  }

  /** Connection history with every public IP each session came from. q matches an IP or a client name. */
  function monitorSessions({ from, to, clientId = null, groupId = null, q = '', limit, offset } = {}) {
    const conds = ['COALESCE(l.ended_at, l.last_seen) >= ?', 'l.started_at < ?'];
    const params = [Number(from) || 0, Number(to) || Date.now() + DAY];
    if (clientId) { conds.push('l.client_id = ?'); params.push(Number(clientId)); }
    if (groupId) { conds.push('l.client_id IN (SELECT id FROM clients WHERE group_id = ?)'); params.push(Number(groupId)); }
    if (q) {
      conds.push(`(l.endpoint LIKE ? ESCAPE '\\' OR COALESCE(c.name, a.name) LIKE ? ESCAPE '\\'
        OR l.id IN (SELECT session_id FROM conn_endpoints WHERE endpoint LIKE ? ESCAPE '\\'))`);
      params.push(likeArg(q), likeArg(q), likeArg(q));
    }
    const where = `WHERE ${conds.join(' AND ')}`;
    const total = stmt(`SELECT COUNT(*) AS n FROM conn_sessions l ${NAME_JOIN} ${where}`).get(...params).n;
    const rows = stmt(`SELECT l.*, COALESCE(c.name, a.name) AS client_name, c.id IS NULL AS deleted
      FROM conn_sessions l ${NAME_JOIN} ${where} ORDER BY l.started_at DESC LIMIT ? OFFSET ?`).all(...params, ...pageArgs(limit, offset));
    const endpoints = new Map(rows.map((r) => [r.id, []]));
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      const list = db.prepare(`SELECT session_id, ts, endpoint FROM conn_endpoints
        WHERE session_id IN (${ids.map(() => '?').join(',')}) ORDER BY ts`).all(...ids);
      for (const e of list) endpoints.get(e.session_id)?.push({ ts: e.ts, endpoint: e.endpoint });
    }
    return { total, rows: rows.map((r) => ({ ...r, endpoints: endpoints.get(r.id) || [] })) };
  }

  /**
   * One client's history as a single timeline: connects, disconnects, IP changes, admin actions
   * and, per hour, the sites it looked up and the traffic it sent.
   */
  function monitorTimeline({ clientId, from, to, limit = 300 } = {}) {
    const id = Number(clientId);
    const f = Number(from) || 0;
    const t = Number(to) || Date.now() + DAY;
    const items = [];
    const sessions = stmt(`SELECT * FROM conn_sessions WHERE client_id = ? AND started_at < ? AND COALESCE(ended_at, last_seen) >= ?
      ORDER BY started_at DESC LIMIT 500`).all(id, t, f);
    for (const s of sessions) {
      if (s.started_at >= f) items.push({ ts: s.started_at, kind: 'connect', endpoint: s.endpoint, sessionId: s.id });
      if (s.ended_at && s.ended_at < t) {
        items.push({ ts: s.ended_at, kind: 'disconnect', sessionId: s.id, up: s.rx, down: s.tx, duration: s.ended_at - s.started_at });
      }
    }
    // IP changes only: the first address of a session is already on its "connect" line
    for (const e of stmt(`SELECT e.* FROM conn_endpoints e JOIN conn_sessions s ON s.id = e.session_id
      WHERE e.client_id = ? AND e.ts >= ? AND e.ts < ? AND e.ts > s.started_at ORDER BY e.ts DESC LIMIT 500`).all(id, f, t)) {
      items.push({ ts: e.ts, kind: 'roam', endpoint: e.endpoint, sessionId: e.session_id });
    }
    for (const e of stmt('SELECT * FROM events WHERE client_id = ? AND ts >= ? AND ts < ? ORDER BY ts DESC LIMIT 500').all(id, f, t)) {
      items.push({ ts: e.ts, kind: 'event', type: e.type, message: e.message, actor: e.actor });
    }
    const fh = hourFloor(f);
    const topSites = stmt('SELECT base, SUM(queries) AS q FROM dns_log WHERE client_id = ? AND hour = ? GROUP BY base ORDER BY q DESC, base LIMIT 6');
    for (const h of stmt(`SELECT hour, SUM(queries) AS queries, COUNT(DISTINCT base) AS sites FROM dns_log
      WHERE client_id = ? AND hour >= ? AND hour < ? GROUP BY hour ORDER BY hour DESC LIMIT 500`).all(id, fh, t)) {
      items.push({ ts: h.hour, kind: 'dns', queries: h.queries, sites: h.sites, top: topSites.all(id, h.hour).map((r) => r.base) });
    }
    const topDst = stmt(`SELECT COALESCE(domain, dst) AS name, SUM(up + down) AS bytes FROM flow_log WHERE client_id = ? AND hour = ?
      GROUP BY name ORDER BY bytes DESC LIMIT 4`);
    for (const h of stmt(`SELECT hour, SUM(up) AS up, SUM(down) AS down, SUM(conns) AS conns, COUNT(DISTINCT dst) AS dsts FROM flow_log
      WHERE client_id = ? AND hour >= ? AND hour < ? GROUP BY hour ORDER BY hour DESC LIMIT 500`).all(id, fh, t)) {
      items.push({ ts: h.hour, kind: 'traffic', up: h.up, down: h.down, conns: h.conns, destinations: h.dsts, top: topDst.all(id, h.hour).map((r) => r.name) });
    }
    items.sort((a, b) => b.ts - a.ts || (a.kind < b.kind ? -1 : 1));
    return items.slice(0, Math.min(1000, Math.max(1, Number(limit) || 300)));
  }

  /** The activity log (sign-ins, changes, automatic actions) with the monitoring filters. */
  function monitorEvents({ from, to, clientId = null, groupId = null, type = '', q = '', limit, offset } = {}) {
    const conds = [];
    const params = [];
    if (type && /^[a-z]{1,20}$/.test(type)) { conds.push('(l.type = ? OR l.type LIKE ?)'); params.push(type, `${type}.%`); }
    if (q) { conds.push("(l.message LIKE ? ESCAPE '\\' OR l.actor LIKE ? ESCAPE '\\')"); params.push(likeArg(q), likeArg(q)); }
    const w = monitorWhere({ from, to, clientId, groupId, timeCol: 'l.ts' }, conds, params);
    const total = stmt(`SELECT COUNT(*) AS n FROM events l ${w.where}`).get(...w.params).n;
    const rows = stmt(`SELECT l.*, COALESCE(c.name, a.name) AS client_name FROM events l ${NAME_JOIN} ${w.where}
      ORDER BY l.ts DESC, l.id DESC LIMIT ? OFFSET ?`).all(...w.params, ...pageArgs(limit, offset));
    return { total, rows };
  }

  /** A client's name, also after it was deleted (null when it never existed). */
  const clientLabel = (id) => stmt(`SELECT COALESCE(c.name, a.name) AS name, c.id IS NULL AS deleted FROM (SELECT ? AS id) x
    LEFT JOIN clients c ON c.id = x.id LEFT JOIN client_archive a ON a.id = x.id`).get(Number(id));

  function monitorStorage() {
    const n = (t) => stmt(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return { dnsRows: n('dns_log'), flowRows: n('flow_log'), endpointRows: n('conn_endpoints') };
  }

  // ------------------------------------------------------------------ events
  const addEvent = (type, message, { clientId = null, actor = null } = {}) =>
    stmt('INSERT INTO events (ts, type, message, client_id, actor) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), type, message, clientId, actor);

  function listEvents({ limit = 50, before = null, clientId = null, type = null } = {}) {
    const conds = [];
    const params = [];
    if (before) { conds.push('ts < ?'); params.push(Number(before)); }
    if (clientId) { conds.push('client_id = ?'); params.push(Number(clientId)); }
    if (type && /^[a-z]{1,20}$/.test(type)) { conds.push('(type = ? OR type LIKE ?)'); params.push(type, `${type}.%`); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    params.push(Math.min(500, Math.max(1, Number(limit) || 50)));
    return stmt(`SELECT * FROM events ${where} ORDER BY ts DESC, id DESC LIMIT ?`).all(...params);
  }

  // ---------------------------------------------------------------- blocking
  const BLOCK_SELECT = `SELECT r.*, CASE r.scope WHEN 'group' THEN g.name WHEN 'client' THEN c.name END AS target_name,
      CASE WHEN r.scope = 'client' THEN c.group_id END AS target_group
    FROM block_rules r
    LEFT JOIN groups g ON r.scope = 'group' AND g.id = r.target_id
    LEFT JOIN clients c ON r.scope = 'client' AND c.id = r.target_id`;
  const listBlockRules = () => stmt(`${BLOCK_SELECT} ORDER BY r.created_at DESC, r.id DESC`).all();
  const getBlockRule = (id) => stmt(`${BLOCK_SELECT} WHERE r.id = ?`).get(Number(id));
  const countBlockRules = () => stmt('SELECT COUNT(*) AS n FROM block_rules').get().n;
  /** Add rules, or change the action/note of the same entry for the same target. Returns their ids. */
  function addBlockRules({ scope, targetId = 0, action, note = '', items }, actor = null) {
    const s = stmt(`INSERT INTO block_rules (scope, target_id, kind, value, action, note, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (scope, target_id, kind, value) DO UPDATE SET action = excluded.action,
        note = CASE WHEN excluded.note <> '' THEN excluded.note ELSE note END
      RETURNING id`);
    const now = Date.now();
    return tx(() => items.map((it) => s.get(scope, Number(targetId) || 0, it.kind, it.value, action, note, now, actor).id));
  }
  const deleteBlockRule = (id) => stmt('DELETE FROM block_rules WHERE id = ?').run(Number(id)).changes > 0;
  const deleteAllBlockRules = () => stmt('DELETE FROM block_rules').run();
  /** hits: Map<ruleId, { n, last }> collected by the DNS server. */
  function addBlockHits(hits) {
    const s = stmt('UPDATE block_rules SET hits = hits + ?, last_hit = MAX(COALESCE(last_hit, 0), ?) WHERE id = ?');
    tx(() => { for (const [id, h] of hits) s.run(h.n, h.last, id); });
  }

  // ------------------------------------------------------------- share links
  const createShareLink = (tokenHash, clientId, expiresAt, oneTime = false) =>
    stmt('INSERT INTO share_links (token_hash, client_id, created_at, expires_at, one_time) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, clientId, Date.now(), expiresAt, oneTime ? 1 : 0);
  /** First visit of a one-time link: bind it to that browser and shorten its life. Returns false if already claimed. */
  const claimShareLink = (tokenHash, claimHash, expiresAt) =>
    stmt('UPDATE share_links SET used_at = ?, claim_hash = ?, expires_at = MIN(expires_at, ?) WHERE token_hash = ? AND used_at IS NULL')
      .run(Date.now(), claimHash, expiresAt, tokenHash).changes === 1;
  const getShareLink = (tokenHash) =>
    stmt('SELECT * FROM share_links WHERE token_hash = ? AND expires_at > ?').get(tokenHash, Date.now());
  const deleteShareLinks = (clientId) => stmt('DELETE FROM share_links WHERE client_id = ?').run(Number(clientId));
  const countShareLinks = (clientId) =>
    stmt('SELECT COUNT(*) AS n FROM share_links WHERE client_id = ? AND expires_at > ?').get(Number(clientId), Date.now()).n;

  // --------------------------------------------------------------- retention
  function purge(now = Date.now()) {
    const days = Math.min(3650, Math.max(1, Number(getSetting('monitoring', {})?.retentionDays) || 30));
    tx(() => {
      stmt('DELETE FROM dns_log WHERE hour < ?').run(now - days * DAY);
      stmt('DELETE FROM flow_log WHERE hour < ?').run(now - days * DAY);
      stmt('DELETE FROM conn_endpoints WHERE ts < ?').run(now - 400 * DAY);
      stmt('DELETE FROM traffic_1m WHERE ts < ?').run(now - 2 * DAY);
      stmt('DELETE FROM traffic_1h WHERE ts < ?').run(now - 400 * DAY);
      stmt('DELETE FROM conn_sessions WHERE ended_at IS NOT NULL AND ended_at < ?').run(now - 400 * DAY);
      stmt('DELETE FROM events WHERE ts < ?').run(now - 365 * DAY);
      stmt('DELETE FROM auth_sessions WHERE expires_at < ?').run(now);
      stmt('DELETE FROM share_links WHERE expires_at < ?').run(now);
    });
  }

  return {
    db, tx,
    getSetting, setSetting,
    listInterfaces, getInterface, insertInterface, saveInterface, deleteInterface,
    listGroups, getGroup, getGroupByName, insertGroup, updateGroup, deleteGroup,
    countUsers, getUserByName, getUserById, createUser, setUserPassword,
    listUsers, getUserBySsoSubject, createSsoUser, deleteUser, setUserTotp, setTotpLastStep, setRecoveryHashes,
    createAuthSession, getAuthSession, deleteAuthSession, deleteOtherAuthSessions,
    listClients, getClient, insertClient, updateClient, deleteClient, updateClientRuntime,
    addTraffic, trafficSeries, trafficByClient, trafficTotal, trafficHeatmap, peakBucket,
    openConnSession, updateConnSession, closeConnSession, listOpenConnSessions, listConnSessions, connStats,
    addConnEndpoint, addDnsLog, addFlowLog, monitorDomains, monitorDomainClients, monitorFlows, monitorSessions,
    monitorTimeline, monitorStorage, monitorEvents, clientLabel,
    listBlockRules, getBlockRule, countBlockRules, addBlockRules, deleteBlockRule, deleteAllBlockRules, addBlockHits,
    addEvent, listEvents,
    createShareLink, claimShareLink, getShareLink, deleteShareLinks, countShareLinks,
    purge,
  };
}

module.exports = { createStore, MIN, HOUR, DAY };
