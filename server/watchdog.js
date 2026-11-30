'use strict';

// Read-only status and tightly allowlisted controls for the independent
// WireGuard/Honeygain systemd watchdog. Never expose the monitor's raw state
// (it contains complete peer public keys) or accept arbitrary command strings.
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { HttpError } = require('./http');
const execFileAsync = promisify(execFile);

const STATE_FILE = process.env.WG_HONEY_STATE_FILE || '/var/lib/wg-honey-telegram/wg-peer-state.json';
const UNITS = new Set([
  'wg-peer-telegram.timer',
  'wg-peer-telegram.service',
  'wg-telegram-command-bot.service',
]);
const CONTROL_UNITS = new Set([
  'wg-peer-telegram.timer',
  'wg-telegram-command-bot.service',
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

function statusDto(state, units) {
  const interfaces = Object.entries(state.interfaces || {}).map(([name, peers]) => {
    const hs = (state.handshakes || {})[name] || {};
    const details = (state.handshake_details || {})[name] || {};
    const peerRows = Object.entries(peers || {}).map(([key, allowedIps]) => ({
      key: shortKey(key),
      allowedIps: String(allowedIps || ''),
      healthy: !!hs[key],
      age: details[key]?.age ?? null,
    }));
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
  return {
    updatedAt: state.last_run || state.updated_at || null,
    interfaces,
    containers,
    networks,
    pendingAlerts: Array.isArray(state.pending_alerts) ? state.pending_alerts.length : 0,
    units,
  };
}

function registerWatchdogRoutes(router) {
  router.get('/api/watchdog/status', async () => {
    const [state, ...units] = await Promise.all([
      Promise.resolve(readState()),
      ...[...UNITS].map(unitStatus),
    ]);
    return statusDto(state, units);
  });

  router.get('/api/watchdog/logs', async (ctx) => {
    const unit = String(ctx.query.unit || 'wg-peer-telegram.service');
    if (!UNITS.has(unit)) throw new HttpError(400, 'Unsupported watchdog unit');
    const requested = Number(ctx.query.lines || 60);
    const lines = Number.isInteger(requested) ? Math.max(10, Math.min(120, requested)) : 60;
    const output = await run('journalctl', ['-u', unit, '-n', String(lines), '--no-pager', '-o', 'short-iso'], 10000);
    return { unit, lines, output };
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
