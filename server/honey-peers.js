'use strict';

// Manage peers on standalone Honeygain WireGuard interfaces without taking ownership
// of wg0 or the app-managed interfaces. All system commands use execFile (no shell).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const wg = require('./wireguard');
const qr = require('./qr');
const { HttpError, send } = require('./http');
const execFileAsync = promisify(execFile);
const IFACE = /^wg-honey-[a-z0-9][a-z0-9-]{0,4}$/;

async function run(file, args, timeout = 10000) {
  try {
    const { stdout } = await execFileAsync(file, args, { timeout, maxBuffer: 1024 * 1024, windowsHide: true });
    return String(stdout || '').trim();
  } catch (e) {
    throw new HttpError(503, String(e.stderr || e.message || 'WireGuard command failed').trim().slice(0, 500));
  }
}
function ifaceName(value) {
  const name = String(value || '');
  if (!IFACE.test(name)) throw new HttpError(400, 'Only wg-honey-* interfaces can be managed here');
  return name;
}
function parseAddress(text) {
  const m = /(?:^|\n)\s*Address\s*=\s*([^\n]+)/i.exec(text);
  const addr = (m?.[1] || '').split(',').map(x => x.trim()).find(x => /^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/.test(x));
  if (!addr) throw new HttpError(409, 'Server config needs an IPv4 Address CIDR');
  const [ip, p] = addr.split('/');
  const oct = ip.split('.').map(Number);
  if (oct.some(x => x > 255) || Number(p) > 30 || Number(p) < 16) throw new HttpError(409, 'Use an IPv4 tunnel subnet between /16 and /30');
  const n = oct.reduce((a, x) => ((a << 8) | x) >>> 0, 0) >>> 0;
  const mask = (0xffffffff << (32 - Number(p))) >>> 0;
  return { ip, prefix: Number(p), network: (n & mask) >>> 0, broadcast: ((n & mask) | (~mask >>> 0)) >>> 0 };
}
function ipString(n) { return [24,16,8,0].map(s => (n >>> s) & 255).join('.'); }
function getConfigPath(config, name) { return path.join(config.wgDir || '/etc/wireguard', name + '.conf'); }
function readState(file) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : {}; }
  catch (e) { if (e.code === 'ENOENT') return {}; throw new HttpError(500, 'Cannot read Honeygain peer state'); }
}
async function saveState(file, state) {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp-' + process.pid;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, file);
}
function replacePeerBlock(text, pub, transform) {
  const lines = String(text).split(/\r?\n/);
  let start = -1, end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\[Peer\]\s*$/i.test(lines[i])) {
      if (start >= 0) end = i;
      start = i;
    } else if (start >= 0 && /^\s*PublicKey\s*=\s*/i.test(lines[i]) && lines[i].split('=')[1].trim() === pub) {
      end = lines.slice(i + 1).findIndex(l => /^\s*\[Peer\]\s*$/i.test(l));
      if (end < 0) end = lines.length; else end += i + 1;
      const replacement = transform(lines.slice(start, end));
      return replacement.length ? lines.slice(0, start).concat(replacement, lines.slice(end)).join('\n') : lines.slice(0, start).concat(lines.slice(end)).join('\n');
    }
  }
  throw new HttpError(404, 'Peer not found in interface config');
}
function updatePeerAllowedIps(text, pub, allowed) {
  let found = false;
  const updated = replacePeerBlock(text, pub, lines => lines.map(line => {
    if (/^\s*AllowedIPs\s*=/i.test(line)) {
      found = true;
      return line.replace(/^\s*AllowedIPs\s*=\s*/i, 'AllowedIPs = ' + allowed);
    }
    return line;
  }));
  if (!found) throw new HttpError(409, 'Peer config is missing AllowedIPs');
  return updated;
}
function listPeersDump(dump) {
  const rows = dump.split('\n').slice(1).filter(Boolean);
  return rows.map(row => {
    const p = row.split('\t');
    return { publicKey: p[0], allowedIps: p[3] || '', latestHandshake: Number(p[4] || 0), rx: Number(p[5] || 0), tx: Number(p[6] || 0) };
  });
}
function createHoneyPeers({ config }) {
  const stateFile = path.join(config.dataDir, 'honey-peers.json');
  async function inspect(name) {
    name = ifaceName(name);
    const confPath = getConfigPath(config, name);
    if (!fs.existsSync(confPath)) throw new HttpError(404, 'Interface config not found: ' + confPath);
    const conf = fs.readFileSync(confPath, 'utf8');
    const addr = parseAddress(conf);
    const dump = await run('wg', ['show', name, 'dump']);
    const rows = listPeersDump(dump);
    const pub = await run('wg', ['show', name, 'public-key']);
    const port = Number(await run('wg', ['show', name, 'listen-port']));
    const rawHost = String(process.env.WGUI_PUBLIC_HOST || process.env.WG_HOST || '').trim().replace(/^\\[|\\]$/g, '');
    if (rawHost && (rawHost.length > 253 || !/^[a-zA-Z0-9.:-]+$/.test(rawHost))) throw new HttpError(503, 'WGUI_PUBLIC_HOST/WG_HOST must be a public IP address or hostname');
    const host = rawHost.includes(':') ? '[' + rawHost + ']' : rawHost;
    return { name, confPath, conf, addr, rows, publicKey: pub, port, host };
  }
  function clientConfig(s, peer) {
    if (!peer.privateKey) throw new HttpError(409, 'This existing peer has no private key saved. Rotate/recreate it to generate a new QR.');
    if (!s.host) throw new HttpError(409, 'Set WGUI_PUBLIC_HOST (or WG_HOST) to the VPS public IP/domain before generating Router QR.');
    return [
      '# Generated by WireGuard UI Honey tunnel manager',
      '[Interface]',
      'PrivateKey = ' + peer.privateKey,
      'Address = ' + peer.address,
      'DNS = 1.1.1.1',
      'MTU = 1420',
      '',
      '[Peer]',
      'PublicKey = ' + s.publicKey,
      'Endpoint = ' + s.host + ':' + s.port,
      'AllowedIPs = ' + (peer.clientAllowedIps || '0.0.0.0/0'),
      'PersistentKeepalive = 25',
      '',
    ].join('\n');
  }
  return {
    async createServer(body) {
      const n = Number(body.routerNumber);
      if (!Number.isInteger(n) || n < 1 || n > 85) throw new HttpError(400, 'Router number must be 1–85 (the Honey subnet uses the third IPv4 octet)');
      const name = 'wg-honey-r' + n;
      const confPath = getConfigPath(config, name);
      if (fs.existsSync(confPath) || fs.existsSync('/sys/class/net/' + name)) throw new HttpError(409, 'Honey interface already exists: ' + name);
      const x = 170 + n;
      const address = '10.78.' + x + '.1/30';
      const port = 51820 + n;
      let files = [];
      try { files = await fsp.readdir(config.wgDir || '/etc/wireguard'); } catch {}
      for (const fileName of files.filter(x => x.endsWith('.conf'))) {
        const text = await fsp.readFile(path.join(config.wgDir || '/etc/wireguard', fileName), 'utf8');
        const match = /^\\s*ListenPort\\s*=\\s*(\\d+)/im.exec(text);
        if (match && Number(match[1]) === port) throw new HttpError(409, 'UDP port ' + port + ' is already assigned in ' + fileName);
      }
      const keys = wg.generateKeyPair();
      const conf = [
        '# WGUI-Honey-managed by WireGuard UI\n# Honey router server created by WireGuard UI',
        '[Interface]',
        'PrivateKey = ' + keys.privateKey,
        'Address = ' + address,
        'ListenPort = ' + port,
        'MTU = 1420',
        'Table = off',
        '',
      ].join('\\n');
      await fsp.mkdir(path.dirname(confPath), { recursive: true, mode: 0o700 });
      await fsp.writeFile(confPath, conf, { mode: 0o600, flag: 'wx' });
      try {
        await run('wg-quick', ['up', name], 60000);
        await run('systemctl', ['enable', 'wg-quick@' + name + '.service'], 30000);
      } catch (e) {
        await run('wg-quick', ['down', name], 30000).catch(() => '');
        await fsp.rm(confPath, { force: true });
        throw e;
      }
      return { name, address, listenPort: port, serverPublicKey: keys.publicKey, nextStep: 'Create a peer for this interface, then run Honey watchdog preflight.' };
    },
    async list(name) {
      const s = await inspect(name), state = readState(stateFile), saved = state[s.name] || {};
      return { interfaceName: s.name, address: s.addr.ip + '/' + s.addr.prefix, port: s.port, endpoint: s.host ? s.host + ':' + s.port : null,
        serverPublicKey: s.publicKey, peers: s.rows.map(p => ({ ...p, name: saved[p.publicKey]?.name || 'Imported router peer', clientAddress: saved[p.publicKey]?.address || null, managed: !!saved[p.publicKey]?.privateKey })) };
    },
    async create(name, body) {
      const s = await inspect(name), label = String(body.name || '').trim().slice(0, 64);
      if (!label) throw new HttpError(400, 'Client name is required');
      if (!s.host) throw new HttpError(409, 'Set WGUI_PUBLIC_HOST (or WG_HOST) before creating a Router client');
      const used = new Set([s.addr.ip, ...s.rows.flatMap(p => p.allowedIps.split(',').map(x => x.trim().split('/')[0]))]);
      let address = null;
      for (let n = s.addr.network + 1; n < s.addr.broadcast; n++) { const candidate = ipString(n); if (!used.has(candidate)) { address = candidate; break; } }
      if (!address) throw new HttpError(409, 'Tunnel subnet is full. Expand the interface subnet (e.g. /24) or create a new wg-honey server with its own subnet.');
      const clientAllowedIps = String(body.clientAllowedIps || '0.0.0.0/0').trim();
      if (!clientAllowedIps || !clientAllowedIps.split(',').every(x => /^(?:\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}|[0-9a-fA-F:]+\/\d{1,3})$/.test(x.trim()))) throw new HttpError(400, 'Client AllowedIPs must be CIDR entries');
      const keys = wg.generateKeyPair(), allowed = address + '/32, 0.0.0.0/0';
      const state = readState(stateFile); state[s.name] ||= {};
      const peer = { name: label, address: address + '/32', privateKey: keys.privateKey, clientAllowedIps };
      const old = s.conf;
      const block = '\n# WGUI Honey peer: ' + label.replace(/[\r\n]/g, ' ') + '\n[Peer]\nPublicKey = ' + keys.publicKey + '\nAllowedIPs = ' + allowed + '\n';
      await fsp.writeFile(s.confPath, old.replace(/\s*$/, '') + '\n' + block, { mode: 0o600 });
      try { await run('wg', ['set', s.name, 'peer', keys.publicKey, 'allowed-ips', allowed]); }
      catch (e) { await fsp.writeFile(s.confPath, old, { mode: 0o600 }); throw e; }
      state[s.name][keys.publicKey] = peer; await saveState(stateFile, state);
      return { publicKey: keys.publicKey, name: label, address: peer.address, config: clientConfig(s, peer) };
    },
    async update(name, body) {
      const s = await inspect(name), pub = String(body.publicKey || '');
      if (!s.rows.some(p => p.publicKey === pub)) throw new HttpError(404, 'Peer not found');
      const allowed = String(body.allowedIps || '').trim();
      if (!allowed || !allowed.split(',').every(x => /^\s*\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}\s*$/.test(x) || /^\s*[0-9a-fA-F:]+\/\d{1,3}\s*$/.test(x))) throw new HttpError(400, 'AllowedIPs must be valid CIDR entries');
      const conf = replacePeerBlock(s.conf, pub, lines => lines.map(l => /^\s*AllowedIPs\s*=/i.test(l) ? 'AllowedIPs = ' + allowed : l));
      await fsp.writeFile(s.confPath, conf, { mode: 0o600 });
      await run('wg', ['set', s.name, 'peer', pub, 'allowed-ips', allowed]);
      const state = readState(stateFile); state[s.name] ||= {}; state[s.name][pub] ||= {};
      const label = String(body.name || '').trim().replace(/[\r\n]/g, ' ').slice(0, 64);
      if (label) state[s.name][pub].name = label;
      await saveState(stateFile, state);
      return { ok: true };
    },
    async remove(name, body) {
      const s = await inspect(name), pub = String(body.publicKey || '');
      if (!s.rows.some(p => p.publicKey === pub)) throw new HttpError(404, 'Peer not found');
      const conf = replacePeerBlock(s.conf, pub, () => []);
      await fsp.writeFile(s.confPath, conf, { mode: 0o600 });
      await run('wg', ['set', s.name, 'peer', pub, 'remove']);
      const state = readState(stateFile); if (state[s.name]) delete state[s.name][pub]; await saveState(stateFile, state);
      return { ok: true };
    },
    async config(name, pub) {
      const s = await inspect(name), state = readState(stateFile), peer = state[s.name]?.[String(pub)];
      if (!peer) throw new HttpError(404, 'Saved client private key not found');
      return clientConfig(s, peer);
    },
  };
}
function registerHoneyPeerRoutes(router, deps) {
  const manager = createHoneyPeers(deps);
  router.post('/api/honey-peers/servers', ctx => manager.createServer(ctx.body));
  router.get('/api/honey-peers/:iface', ctx => manager.list(ctx.params.iface));
  router.post('/api/honey-peers/:iface', ctx => manager.create(ctx.params.iface, ctx.body));
  router.put('/api/honey-peers/:iface', ctx => manager.update(ctx.params.iface, ctx.body));
  router.delete('/api/honey-peers/:iface', ctx => manager.remove(ctx.params.iface, ctx.body));
  router.get('/api/honey-peers/:iface/config', async ctx => send(ctx.res, 200, await manager.config(ctx.params.iface, ctx.query.publicKey), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }));
  router.get('/api/honey-peers/:iface/qr.svg', async ctx => send(ctx.res, 200, qr.toSvg(await manager.config(ctx.params.iface, ctx.query.publicKey)), { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }));
}
module.exports = { createHoneyPeers, registerHoneyPeerRoutes, parseAddress, replacePeerBlock, updatePeerAllowedIps };
