'use strict';

// Read-only status and tightly allowlisted controls for the independent
// WireGuard/Honeygain systemd watchdog. Never expose the monitor's raw state
// (it contains complete peer public keys) or accept arbitrary command strings.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { HttpError } = require('./http');
const execFileAsync = promisify(execFile);

const STATE_FILE = process.env.WG_HONEY_STATE_FILE || '/var/lib/wg-honey-telegram/wg-peer-state.json';
const ENV_FILE = '/etc/wg-honey-telegram.env';
const INSTALL_SCRIPT = path.join(__dirname, '..', 'watchdog', 'install.sh');
const UNINSTALL_SCRIPT = path.join(__dirname, '..', 'watchdog', 'uninstall.sh');
const MONITOR_BIN = '/usr/local/sbin/wg-peer-telegram-monitor';
const BOT_BIN = '/usr/local/sbin/wg-telegram-command-bot';
const TOKEN_NAMES = ['TELEGRAM_BOT_TOKEN', 'BOT_TOKEN', 'TG_BOT_TOKEN', 'TELEGRAM_TOKEN', 'TOKEN'];
const CHAT_NAMES = ['TELEGRAM_CHAT_ID', 'CHAT_ID', 'TG_CHAT_ID', 'TELEGRAM_CHATID', 'CHATID'];
const UNITS = new Set([
  'wg-peer-telegram.timer',
  'wg-peer-telegram.service',
  'wg-telegram-command-bot.service',
  'honeygain-app-watchdog.timer',
  'honeygain-app-watchdog.service',
]);
const CONTROL_UNITS = new Set([
  'wg-peer-telegram.timer',
  'wg-telegram-command-bot.service',
  'honeygain-app-watchdog.timer',
]);

async function run(file, args, timeout = 8000) {
  try {
    const { stdout } = await execFileAsync(file, args, { timeout, maxBuffer: 256 * 1024, windowsHide: true });
    return stdout.trim();
  } catch (err) {
    const detail = String(err.stderr || err.stdout || err.message || 'command failed').trim().slice(0, 400);
    throw new HttpError(503, detail || 'Watchdog command failed');
  }
}

function readState() {
  try {
    const value = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new HttpError(503, `Cannot read watchdog state: ${String(err.message).slice(0, 200)}`);
  }
}

function readTelegramEnv() {
  const values = new Map();
  try {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (!match) continue;
      let value = match[2].trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      values.set(match[1], value);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw new HttpError(503, 'Cannot read watchdog configuration');
  }
  const token = TOKEN_NAMES.map((name) => values.get(name)).find((value) => value && !value.startsWith('replace_with_')) || '';
  const chatId = CHAT_NAMES.map((name) => values.get(name)).find((value) => value && !value.startsWith('replace_with_')) || '';
  return { configured: !!(token && chatId), values };
}

function writeTelegramEnv(token, chatId) {
  let existing = '';
  try { existing = fs.readFileSync(ENV_FILE, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const aliases = new Set([...TOKEN_NAMES, ...CHAT_NAMES]);
  const preserved = existing.split(/\r?\n/).filter((line) => {
    const match = /^([A-Z_]+)=/.exec(line.trim());
    return !match || !aliases.has(match[1]);
  }).filter(Boolean);
  preserved.push(`TELEGRAM_BOT_TOKEN=${token}`, `TELEGRAM_CHAT_ID=${chatId}`);
  const content = preserved.join('\n') + '\n';
  const tmp = `${ENV_FILE}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(ENV_FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, ENV_FILE);
}

function shortKey(key) {
  return typeof key === 'string' && key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-6)}` : String(key || '');
}

async function unitStatus(unit) {
  if (!UNITS.has(unit)) throw new HttpError(400, 'Unsupported watchdog unit');
  try {
    const output = await run('systemctl', ['show', unit, '--property=LoadState,ActiveState,SubState,UnitFileState', '--no-pager']);
    const result = {};
    for (const line of output.split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) result[line.slice(0, i)] = line.slice(i + 1);
    }
    return { unit, ...result };
  } catch (err) {
    if (err instanceof HttpError) return { unit, LoadState: 'unknown', ActiveState: 'unknown', error: err.message };
    throw err;
  }
}

function buildPeerNamesMap({ store = null, config = null } = {}) {
  const byIfaceKey = new Map();
  const byKey = new Map();
  if (store && typeof store.listClients === 'function' && typeof store.listInterfaces === 'function') {
    const ifaceNames = new Map(store.listInterfaces().map((x) => [x.id, x.iface]));
    for (const c of store.listClients()) {
      const iface = ifaceNames.get(c.interface_id) || '';
      if (c.public_key && c.name) {
        if (iface) byIfaceKey.set(`${iface}\0${c.public_key}`, c.name);
        byKey.set(c.public_key, c.name);
      }
    }
  }
  const dataDir = config?.dataDir || process.env.WGUI_DATA_DIR || '';
  if (dataDir) {
    try {
      const hp = JSON.parse(fs.readFileSync(path.join(dataDir, 'honey-peers.json'), 'utf8'));
      if (hp && typeof hp === 'object') {
        for (const [iface, peers] of Object.entries(hp)) {
          if (!peers || typeof peers !== 'object') continue;
          for (const [pub, info] of Object.entries(peers)) {
            if (info?.name) {
              byIfaceKey.set(`${iface}\0${pub}`, String(info.name));
              if (!byKey.has(pub)) byKey.set(pub, String(info.name));
            }
          }
        }
      }
    } catch { /* optional */ }
  }
  return { byIfaceKey, byKey };
}

function statusDto(state, units, peerLookup = null) {
  const stateNames = state.peer_names || {};
  const interfaces = Object.entries(state.interfaces || {}).map(([name, peers]) => {
    const hs = (state.handshakes || {})[name] || {};
    const details = (state.handshake_details || {})[name] || {};
    const peerRows = Object.entries(peers || {}).map(([key, allowedIps]) => {
      const resolvedName = peerLookup?.byIfaceKey?.get(`${name}\0${key}`)
        || peerLookup?.byKey?.get(key)
        || stateNames[name]?.[key]
        || null;
      return {
        name: resolvedName,
        key: shortKey(key),
        allowedIps: String(allowedIps || ''),
        healthy: !!hs[key],
        age: details[key]?.age ?? null,
      };
    });
    return { name, peerCount: peerRows.length, healthyCount: peerRows.filter((p) => p.healthy).length, peers: peerRows };
  });
  const containers = Object.entries(state.containers || {}).map(([name, c]) => ({
    name,
    running: !!c.running,
    status: String(c.status || ''),
    networks: Array.isArray(c.networks) ? c.networks : [],
    image: String(c.image || ''),
  }));
  const networks = Object.entries(state.networks || {}).map(([name, n]) => ({
    name, ip: n.ip || null, ok: n.ok === true, failures: Number(n.failures || 0), checkedAt: n.checked_at || null,
  }));
  const srv = state.server || {};
  const hostname = srv.hostname || os.hostname();
  const host = srv.host || '';
  return {
    server: { hostname, host, label: srv.label || (host && host !== hostname ? `${hostname} (${host})` : hostname) },
    updatedAt: state.last_run || state.updated_at || null,
    interfaces,
    containers,
    networks,
    pendingAlerts: Array.isArray(state.pending_alerts) ? state.pending_alerts.length : 0,
    units,
  };
}

function registerWatchdogRoutes(router, { store = null, config = null } = {}) {
  router.get('/api/watchdog/status', async () => {
    const [state, ...units] = await Promise.all([
      Promise.resolve(readState()),
      ...[...UNITS].map(unitStatus),
    ]);
    const peerLookup = buildPeerNamesMap({ store, config });
    return { ...statusDto(state, units, peerLookup), installation: { installerPresent: fs.existsSync(INSTALL_SCRIPT), uninstallerPresent: fs.existsSync(UNINSTALL_SCRIPT), installed: fs.existsSync(MONITOR_BIN) || fs.existsSync(BOT_BIN), configured: readTelegramEnv().configured } };
  });

  router.get('/api/watchdog/logs', async (ctx) => {
    const unit = String(ctx.query.unit || 'wg-peer-telegram.service');
    if (!UNITS.has(unit)) throw new HttpError(400, 'Unsupported watchdog unit');
    const requested = Number(ctx.query.lines || 60);
    const lines = Number.isInteger(requested) ? Math.max(10, Math.min(120, requested)) : 60;
    const output = await run('journalctl', ['-u', unit, '-n', String(lines), '--no-pager', '-o', 'short-iso'], 10000);
    return { unit, lines, output };
  });

  router.post('/api/watchdog/install', async (ctx) => {
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      throw new HttpError(403, 'Watchdog installation requires the WireGuard UI service to run as root');
    }
    if (!fs.existsSync(INSTALL_SCRIPT)) {
      throw new HttpError(503, 'Watchdog installer is missing from this installation. Update WireGuard UI first.');
    }
    const token = String(ctx.body.token || '').trim();
    const chatId = String(ctx.body.chatId || '').trim();
    if (token || chatId) {
      if (!token || !chatId) throw new HttpError(400, 'Enter both Telegram bot token and chat ID');
      if (!/^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(token)) throw new HttpError(400, 'Telegram bot token format is invalid');
      if (!/^-?\d{1,20}$/.test(chatId)) throw new HttpError(400, 'Telegram chat ID must be numeric');
      writeTelegramEnv(token, chatId);
    } else if (!readTelegramEnv().configured) {
      throw new HttpError(400, 'Telegram credentials are not configured yet');
    }
    const output = await run('bash', [INSTALL_SCRIPT], 60000);
    return { ok: true, configured: readTelegramEnv().configured, output: output.slice(-1200) };
  });

  router.post('/api/watchdog/configure', async (ctx) => {
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      throw new HttpError(403, 'Watchdog configuration requires the WireGuard UI service to run as root');
    }
    const token = String(ctx.body.token || '').trim();
    const chatId = String(ctx.body.chatId || '').trim();
    if (!token && !chatId) throw new HttpError(400, 'Enter a bot token or chat ID to update');
    const current = readTelegramEnv();
    const currentToken = TOKEN_NAMES.map((name) => current.values.get(name)).find((value) => value && !value.startsWith('replace_with_')) || '';
    const currentChatId = CHAT_NAMES.map((name) => current.values.get(name)).find((value) => value && !value.startsWith('replace_with_')) || '';
    const nextToken = token || currentToken;
    const nextChatId = chatId || currentChatId;
    if (!nextToken || !nextChatId) throw new HttpError(400, 'Both Telegram bot token and chat ID must be configured');
    if (!/^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(nextToken)) throw new HttpError(400, 'Telegram bot token format is invalid');
    if (!/^-?\d{1,20}$/.test(nextChatId)) throw new HttpError(400, 'Telegram chat ID must be numeric');
    writeTelegramEnv(nextToken, nextChatId);
    // Restart installed watchdog services so updated Telegram credentials apply immediately.
    if (fs.existsSync(BOT_BIN)) {
      await run('systemctl', ['restart', 'wg-telegram-command-bot.service'], 15000).catch(() => {});
    }
    if (fs.existsSync(MONITOR_BIN)) {
      await run('systemctl', ['restart', 'wg-peer-telegram.timer'], 15000).catch(() => {});
    }
    return { ok: true, configured: true, message: 'Telegram credentials saved securely' };
  });

  router.post('/api/watchdog/uninstall', async () => {
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      throw new HttpError(403, 'Watchdog uninstall requires the WireGuard UI service to run as root');
    }
    if (!fs.existsSync(UNINSTALL_SCRIPT)) {
      throw new HttpError(503, 'Watchdog uninstaller is missing from this installation. Update WireGuard UI first.');
    }
    const output = await run('bash', [UNINSTALL_SCRIPT], 60000);
    return { ok: true, output: output.slice(-1200) };
  });

  router.post('/api/watchdog/action', async (ctx) => {
    const unit = String(ctx.body.unit || '');
    const action = String(ctx.body.action || '');
    if (!CONTROL_UNITS.has(unit)) throw new HttpError(400, 'Unsupported watchdog unit for control');
    if (!['start', 'stop', 'restart'].includes(action)) throw new HttpError(400, 'Unsupported watchdog action');
    await run('systemctl', [action, unit], 15000);
    return { ok: true, unit, action, status: await unitStatus(unit) };
  });
}

module.exports = { registerWatchdogRoutes, statusDto, shortKey };
