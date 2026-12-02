'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Each entry runs once, in order. Never edit an existing entry; append a new one.
const MIGRATIONS = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip         TEXT,
    user_agent TEXT
  );

  CREATE TABLE clients (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    name               TEXT NOT NULL,
    note               TEXT NOT NULL DEFAULT '',
    enabled            INTEGER NOT NULL DEFAULT 1,
    disabled_reason    TEXT,
    private_key        TEXT NOT NULL,
    public_key         TEXT NOT NULL UNIQUE,
    preshared_key      TEXT,
    address            TEXT NOT NULL,
    address6           TEXT,
    allowed_ips        TEXT,
    dns                TEXT,
    keepalive          INTEGER,
    expires_at         INTEGER,
    quota_bytes        INTEGER,
    quota_used         INTEGER NOT NULL DEFAULT 0,
    quota_period       TEXT NOT NULL DEFAULT 'none',
    quota_period_start INTEGER,
    rx_total           INTEGER NOT NULL DEFAULT 0,
    tx_total           INTEGER NOT NULL DEFAULT 0,
    wg_rx_seen         INTEGER NOT NULL DEFAULT 0,
    wg_tx_seen         INTEGER NOT NULL DEFAULT 0,
    last_handshake     INTEGER,
    last_endpoint      TEXT,
    created_at         INTEGER NOT NULL,
    updated_at         INTEGER NOT NULL
  );

  -- Traffic is kept even after a client is deleted so global history stays intact.
  -- rx = bytes the server received from the client (client upload)
  -- tx = bytes the server sent to the client (client download)
  CREATE TABLE traffic_1m (
    client_id INTEGER NOT NULL,
    ts        INTEGER NOT NULL,
    rx        INTEGER NOT NULL DEFAULT 0,
    tx        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (client_id, ts)
  ) WITHOUT ROWID;
  CREATE INDEX traffic_1m_ts ON traffic_1m(ts);

  CREATE TABLE traffic_1h (
    client_id INTEGER NOT NULL,
    ts        INTEGER NOT NULL,
    rx        INTEGER NOT NULL DEFAULT 0,
    tx        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (client_id, ts)
  ) WITHOUT ROWID;
  CREATE INDEX traffic_1h_ts ON traffic_1h(ts);

  CREATE TABLE conn_sessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    ended_at   INTEGER,
    endpoint   TEXT,
    rx         INTEGER NOT NULL DEFAULT 0,
    tx         INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX conn_sessions_client ON conn_sessions(client_id, started_at);
  CREATE INDEX conn_sessions_started ON conn_sessions(started_at);

  CREATE TABLE events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        INTEGER NOT NULL,
    type      TEXT NOT NULL,
    message   TEXT NOT NULL,
    client_id INTEGER,
    actor     TEXT
  );
  CREATE INDEX events_ts ON events(ts);

  CREATE TABLE share_links (
    token_hash TEXT PRIMARY KEY,
    client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,

  // v2: several WireGuard interfaces, site-to-site routes, device-held keys,
  // per-client MTU and server-side endpoint/keepalive.
  (db) => {
    db.exec(`
      CREATE TABLE interfaces (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL UNIQUE,
        settings   TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      ALTER TABLE clients ADD COLUMN interface_id INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE clients ADD COLUMN routed_ips TEXT;
      ALTER TABLE clients ADD COLUMN mtu INTEGER;
      ALTER TABLE clients ADD COLUMN peer_endpoint TEXT;
      ALTER TABLE clients ADD COLUMN peer_keepalive INTEGER;
      CREATE INDEX clients_interface ON clients(interface_id);
    `);
    // Move the single-interface settings of v1 into the new table
    const row = db.prepare("SELECT value FROM settings WHERE key = 'wg'").get();
    if (row) {
      const s = JSON.parse(row.value);
      const { iface, ...rest } = s;
      db.prepare('INSERT INTO interfaces (id, name, settings, created_at) VALUES (1, ?, ?, ?)')
        .run(iface || 'wg0', JSON.stringify(rest), Date.now());
      db.prepare("DELETE FROM settings WHERE key = 'wg'").run();
    }
  },

  // v3: groups to classify clients (people, machines, sites, teams…)
  `
  CREATE TABLE groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    kind        TEXT NOT NULL DEFAULT 'other',
    color       TEXT NOT NULL DEFAULT 'blue',
    description TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  );
  ALTER TABLE clients ADD COLUMN group_id INTEGER;
  CREATE INDEX clients_group ON clients(group_id);
  `,

  // v4: one-time share links, two-factor sign-in, single sign-on identities,
  // per-client firewall rules.
  `
  ALTER TABLE share_links ADD COLUMN one_time INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE share_links ADD COLUMN used_at INTEGER;
  ALTER TABLE share_links ADD COLUMN claim_hash TEXT;

  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
  ALTER TABLE users ADD COLUMN recovery_codes TEXT;
  ALTER TABLE users ADD COLUMN sso_subject TEXT;
  CREATE UNIQUE INDEX users_sso_subject ON users(sso_subject) WHERE sso_subject IS NOT NULL;

  ALTER TABLE clients ADD COLUMN firewall TEXT;
  `,

  // v5: monitoring. Which domains clients look up, which hosts and ports they connect to,
  // and every public IP a session came from. This history is an audit trail, so it outlives
  // the client: no ON DELETE CASCADE, and deleted clients keep their name in client_archive.
  `
  ALTER TABLE clients ADD COLUMN monitor INTEGER NOT NULL DEFAULT 1;

  CREATE TABLE conn_sessions_v5 (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id  INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    ended_at   INTEGER,
    endpoint   TEXT,
    rx         INTEGER NOT NULL DEFAULT 0,
    tx         INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO conn_sessions_v5 (id, client_id, started_at, last_seen, ended_at, endpoint, rx, tx)
    SELECT id, client_id, started_at, last_seen, ended_at, endpoint, rx, tx FROM conn_sessions;
  DROP TABLE conn_sessions;
  ALTER TABLE conn_sessions_v5 RENAME TO conn_sessions;
  CREATE INDEX conn_sessions_client ON conn_sessions(client_id, started_at);
  CREATE INDEX conn_sessions_started ON conn_sessions(started_at);

  CREATE TABLE client_archive (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    address    TEXT,
    deleted_at INTEGER NOT NULL
  );

  CREATE TABLE conn_endpoints (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id  INTEGER NOT NULL,
    session_id INTEGER,
    ts         INTEGER NOT NULL,
    endpoint   TEXT NOT NULL
  );
  CREATE INDEX conn_endpoints_client ON conn_endpoints(client_id, ts);
  CREATE INDEX conn_endpoints_session ON conn_endpoints(session_id);
  CREATE INDEX conn_endpoints_ts ON conn_endpoints(ts);

  CREATE TABLE dns_log (
    client_id  INTEGER NOT NULL,
    hour       INTEGER NOT NULL,
    domain     TEXT NOT NULL,
    base       TEXT NOT NULL,
    queries    INTEGER NOT NULL,
    blocked    INTEGER NOT NULL DEFAULT 0,
    first_seen INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    PRIMARY KEY (client_id, hour, domain)
  ) WITHOUT ROWID;
  CREATE INDEX dns_log_hour ON dns_log(hour);
  CREATE INDEX dns_log_base ON dns_log(base, hour);

  CREATE TABLE flow_log (
    client_id  INTEGER NOT NULL,
    hour       INTEGER NOT NULL,
    proto      TEXT NOT NULL,
    dst        TEXT NOT NULL,
    port       INTEGER NOT NULL,
    domain     TEXT,
    conns      INTEGER NOT NULL,
    up         INTEGER NOT NULL,
    down       INTEGER NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL,
    PRIMARY KEY (client_id, hour, proto, dst, port)
  ) WITHOUT ROWID;
  CREATE INDEX flow_log_hour ON flow_log(hour);
  `,

  // v6: blocking. Rules that block (or make an exception for) a domain or an address, for every
  // client (scope 'all', target_id 0), a group or one client. hits counts blocked DNS lookups.
  `
  CREATE TABLE block_rules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    scope      TEXT NOT NULL CHECK (scope IN ('all', 'group', 'client')),
    target_id  INTEGER NOT NULL DEFAULT 0,
    kind       TEXT NOT NULL CHECK (kind IN ('domain', 'address')),
    value      TEXT NOT NULL,
    action     TEXT NOT NULL DEFAULT 'block' CHECK (action IN ('block', 'allow')),
    note       TEXT NOT NULL DEFAULT '',
    hits       INTEGER NOT NULL DEFAULT 0,
    last_hit   INTEGER,
    created_at INTEGER NOT NULL,
    created_by TEXT,
    UNIQUE (scope, target_id, kind, value)
  );
  `,

  // v7: internet exit. exit_for is null for a normal client; for an exit it says who sends their
  // internet traffic through it: 'all' (its whole network) or groups and clients ("g:1,c:7").
  // exit_fallback: while the exit is offline its devices go out directly (1) or have no internet (0).
  `
  ALTER TABLE clients ADD COLUMN exit_for TEXT;
  ALTER TABLE clients ADD COLUMN exit_fallback INTEGER NOT NULL DEFAULT 1;
  `,
  // v8: the web UI uses no blue, green or purple. Group colours move to the new palette
  // (red, amber, pink, stone, ink); the old keys map to the closest new one.
  `
  UPDATE groups SET color = CASE color
    WHEN 'blue' THEN 'ink' WHEN 'orange' THEN 'amber' WHEN 'aqua' THEN 'stone' WHEN 'yellow' THEN 'amber'
    WHEN 'magenta' THEN 'pink' WHEN 'green' THEN 'stone' WHEN 'violet' THEN 'pink' ELSE color END;
  `,
  // v9: mark Honey router peers whose server-side AllowedIPs also carries the internet default route.
  `
  ALTER TABLE clients ADD COLUMN honey_default_route INTEGER NOT NULL DEFAULT 0;
  `,
];

function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'wireguard-ui.db');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  migrate(db);
  // The WAL/SHM side files hold recent writes (keys included), so lock them down too
  for (const f of [file, `${file}-wal`, `${file}-shm`]) {
    try { fs.chmodSync(f, 0o600); } catch { /* missing or not supported on this FS */ }
  }
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      const m = MIGRATIONS[v];
      if (typeof m === 'function') m(db);
      else db.exec(m);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

// Transactions nest (a restore deletes clients, and deleting a client is a transaction itself):
// the outer one is BEGIN/COMMIT, inner ones are savepoints.
const depth = new WeakMap();
function transaction(db, fn) {
  const d = depth.get(db) || 0;
  const sp = `sp_${d}`;
  db.exec(d ? `SAVEPOINT ${sp}` : 'BEGIN');
  depth.set(db, d + 1);
  try {
    const result = fn();
    db.exec(d ? `RELEASE ${sp}` : 'COMMIT');
    return result;
  } catch (err) {
    db.exec(d ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
    throw err;
  } finally {
    depth.set(db, d);
  }
}

module.exports = { openDb, transaction };
