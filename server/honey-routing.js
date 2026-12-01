'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { HttpError } = require('./http');
const ip = require('./ip');

function run(cmd, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve(String(stdout || '').trim());
    });
  });
}
function ipInt(value) {
  const p = String(value).split('.');
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.reduce((n, x) => (n * 256 + Number(x)) >>> 0, 0) >>> 0;
}
function ipText(n) { return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.'); }
function parseCidr(value) {
  const m = /^([^/]+)\/(\d{1,2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const addr = ipInt(m[1]), prefix = Number(m[2]);
  if (addr === null || prefix < 16 || prefix > 29) return null;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  const network = (addr & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  return { cidr: ipText(network) + '/' + prefix, network, broadcast };
}
function usable(c, value) {
  const n = ipInt(value);
  return n !== null && n > c.network && n < c.broadcast;
}
function validateProfile(b) {
  const v = {
    name: String(b.name || '').trim(),
    interfaceName: String(b.interfaceName || '').trim(),
    subnet: parseCidr(b.subnet),
    gateway: String(b.gateway || '').trim(),
    bridgeName: String(b.bridgeName || '').trim(),
    networkName: String(b.networkName || '').trim(),
    table: Number(b.table),
    priority: Number(b.priority || (10000 + ((Number(b.table) % 8000) * 2))),
  };
  if (!v.name || v.name.length > 64) throw new HttpError(400, 'Profile name is required (max 64 characters)', { field: 'name' });
  if (!/^[a-zA-Z0-9_.-]{1,15}$/.test(v.interfaceName)) throw new HttpError(400, 'Select a valid WireGuard interface', { field: 'interfaceName' });
  if (!v.subnet) throw new HttpError(400, 'Subnet must be IPv4 CIDR between /16 and /29', { field: 'subnet' });
  if (!usable(v.subnet, v.gateway)) throw new HttpError(400, 'Gateway must be a usable IP inside the subnet', { field: 'gateway' });
  if (!/^[a-zA-Z0-9_.-]{1,15}$/.test(v.bridgeName)) throw new HttpError(400, 'Bridge name must be 1–15 characters', { field: 'bridgeName' });
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(v.networkName)) throw new HttpError(400, 'Docker network name is invalid', { field: 'networkName' });
  if (!Number.isInteger(v.table) || v.table < 1 || v.table > 32766) throw new HttpError(400, 'Routing table must be 1–32766', { field: 'table' });
  if (!Number.isInteger(v.priority) || v.priority < 1 || v.priority > 32764) throw new HttpError(400, 'Rule priority must be 1–32765', { field: 'priority' });
  v.subnet = v.subnet.cidr;
  return v;
}
function createHoneyRouting({ config, vpn, store, log = console }) {
  const file = path.join(config.dataDir, 'honey-routing.json');
  let profiles = [];
  try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(x)) profiles = x; } catch {}
  async function save() {
    await fsp.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
    const tmp = file + '.tmp-' + process.pid;
    await fsp.writeFile(tmp, JSON.stringify(profiles, null, 2), { mode: 0o600 });
    await fsp.rename(tmp, file);
  }
  const getProfile = (id) => {
    const p = profiles.find((x) => x.id === String(id));
    if (!p) throw new HttpError(404, 'Routing profile not found');
    return p;
  };
  async function docker(args, timeout) {
    try { return await run('docker', args, timeout || 30000); }
    catch (e) { throw new HttpError(503, 'Docker command failed: ' + e.message); }
  }
  async function ensureNetwork(p) {
    let raw = '';
    try { raw = await docker(['network', 'inspect', p.networkName]); } catch (e) {
      if (!/No such network|network .* not found/i.test(e.message)) {
        // Docker inspect may return different errors for a missing network; verify daemon first.
        try { await docker(['info', '--format', '{{.ServerVersion}}']); } catch { throw e; }
      }
    }
    if (raw) {
      const info = JSON.parse(raw)[0], cfg = info && info.IPAM && info.IPAM.Config && info.IPAM.Config[0] || {};
      const bridge = info && info.Options && info.Options['com.docker.network.bridge.name'];
      const actualBridge = bridge || (info && info.Id ? 'br-' + info.Id.slice(0, 12) : '');
      if (!info || info.Driver !== 'bridge' || cfg.Subnet !== p.subnet || cfg.Gateway !== p.gateway || actualBridge !== p.bridgeName)
        throw new HttpError(409, 'Docker network already exists with different subnet or bridge settings');
      return;
    }
    await docker(['network', 'create', '--driver', 'bridge', '--subnet', p.subnet, '--gateway', p.gateway,
      '--opt', 'com.docker.network.bridge.name=' + p.bridgeName, p.networkName]);
  }
  async function ensureRule(bin, args) {
    const check = args.slice(), add = args.slice();
    const i = check.indexOf('-C');
    if (i >= 0) add[i] = '-A';
    try { await run(bin, ['-w'].concat(check)); }
    catch { await run(bin, ['-w'].concat(add)); }
  }
  async function ensureDockerUserRule(args) {
    const check = args.slice(), insert = args.slice();
    const i = check.indexOf('-C');
    if (i >= 0) insert[i] = '-I';
    const chain = insert.indexOf('DOCKER-USER');
    insert.splice(chain + 1, 0, '1');
    try { await run('iptables', ['-w'].concat(check)); }
    catch { await run('iptables', ['-w'].concat(insert)); }
  }
  async function setup(p) {
    if (config.mock) throw new HttpError(409, 'Routing setup is disabled in demo/mock mode');
    if (!fs.existsSync('/sys/class/net/' + p.interfaceName)) throw new HttpError(409, 'WireGuard interface ' + p.interfaceName + ' is not up');
    const iface = vpn.ifaces().find((x) => x.iface === p.interfaceName);
    const settings = iface && vpn.publicSettings(iface.id);
    if (!settings || String(settings.table || '').toLowerCase() !== 'off') throw new HttpError(409, 'Set the WireGuard interface Table option to off before policy-routing setup; this prevents wg-quick from changing the main routing table');
    let allowed = '';
    try { allowed = await run('wg', ['show', p.interfaceName, 'allowed-ips']); } catch (e) { throw new HttpError(409, 'Cannot inspect WireGuard peer AllowedIPs: ' + e.message); }
    if (!allowed.split(/[ \t]+/).includes('0.0.0.0/0')) throw new HttpError(409, 'The WireGuard peer must include 0.0.0.0/0 in AllowedIPs to carry internet traffic through this router');
    const wasConfigured = !!p.configured;
    try {
      await ensureNetwork(p);
      const rules = await run('ip', ['rule', 'show']);
      const lines = rules.split('\n');
      const same = lines.some((line) => line.trim().startsWith(p.priority + ':') && line.includes('from ' + p.subnet) && line.includes('lookup ' + p.table));
      const guardPriority = p.priority + 1;
      const guardSame = lines.some((line) => line.trim().startsWith(guardPriority + ':') && line.includes('from ' + p.subnet) && line.includes('unreachable'));
      const conflict = lines.some((line) => line.trim().startsWith(p.priority + ':') && !same)
        || lines.some((line) => line.trim().startsWith(guardPriority + ':') && !guardSame);
      if (conflict) throw new HttpError(409, 'Routing rule priorities ' + p.priority + ' and ' + guardPriority + ' must be unused');
      const tableRoutes = await run('ip', ['-4', 'route', 'show', 'table', String(p.table)]).catch(() => '');
      const localRoute = p.subnet + ' dev ' + p.bridgeName;
      const routeConflict = tableRoutes.split('\n').filter(Boolean).some((line) => !line.startsWith(localRoute) && !line.startsWith('default dev ' + p.interfaceName));
      if (routeConflict) throw new HttpError(409, 'Routing table ' + p.table + ' already contains unrelated routes; choose an unused table ID');
      await run('ip', ['route', 'replace', p.subnet, 'dev', p.bridgeName, 'table', String(p.table)]);
      await run('ip', ['route', 'replace', 'default', 'dev', p.interfaceName, 'table', String(p.table)]);
      if (!same) await run('ip', ['rule', 'add', 'priority', String(p.priority), 'from', p.subnet, 'table', String(p.table)]);
      if (!guardSame) await run('ip', ['rule', 'add', 'priority', String(guardPriority), 'from', p.subnet, 'unreachable']);
      // Docker's DOCKER-USER chain runs before FORWARD; install the profile rules there too.
      await ensureDockerUserRule(['-C', 'DOCKER-USER', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT']);
      await ensureDockerUserRule(['-C', 'DOCKER-USER', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT']);
      await ensureRule('iptables', ['-C', 'FORWARD', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT']);
      await ensureRule('iptables', ['-C', 'FORWARD', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT']);
      await ensureRule('iptables', ['-t', 'nat', '-C', 'POSTROUTING', '-s', p.subnet, '-o', p.interfaceName, '-j', 'MASQUERADE']);
      p.configured = true; p.setupAt = Date.now(); p.lastError = null;
      await save();
      if (store && store.addEvent) store.addEvent('routing', 'Docker routing profile "' + p.name + '" configured via ' + p.interfaceName);
      return Object.assign({}, p);
    } catch (err) {
      p.configured = wasConfigured;
      p.lastError = String(err.message || err).slice(0, 500);
      await save().catch(() => {});
      throw err;
    }
  }
  async function scanHostProfiles() {
    if (config.mock || process.platform !== 'linux') return [];
    const rules = await run('ip', ['-4', 'rule', 'show']).catch(() => '');
    const parsedRules = rules.split('\n').map((line) => {
      const m = /^\s*(\d+):\s+from\s+(\S+)\s+lookup\s+(\S+)/.exec(line);
      return m ? { priority: Number(m[1]), subnet: m[2], table: m[3] } : null;
    }).filter(Boolean);
    const found = [];
    const networks = await run('docker', ['network', 'ls', '--format', '{{.Name}}']).catch(() => '');
    const networkNames = networks.split('\n').filter(Boolean);
    for (const rule of parsedRules) {
      const routes = await run('ip', ['-4', 'route', 'show', 'table', rule.table]).catch(() => '');
      const def = routes.split('\n').find((line) => /^default\s+dev\s+\S+/.test(line));
      if (!def) continue;
      const iface = /\bdev\s+(\S+)/.exec(def)?.[1];
      if (!iface || !iface.startsWith('wg-honey-')) continue;
      let networkName = '', bridgeName = '';
      for (const name of networkNames) {
        const raw = await run('docker', ['network', 'inspect', name]).catch(() => '');
        if (!raw) continue;
        try {
          const n = JSON.parse(raw)[0], cfg = n.IPAM?.Config?.[0] || {};
          const bridge = n.Options?.['com.docker.network.bridge.name'] || (n.Id ? 'br-' + n.Id.slice(0, 12) : '');
          if (cfg.Subnet === rule.subnet && bridge.startsWith('br-honey-')) {
            networkName = n.Name; bridgeName = bridge; break;
          }
        } catch {}
      }
      if (!networkName || !bridgeName) continue;
      found.push({
        id: 'host-' + iface + '-' + rule.subnet.replace(/\./g, '-').replace('/', '-'),
        name: iface.replace(/^wg-honey-/, 'Honey-').toUpperCase(),
        interfaceName: iface, subnet: rule.subnet, bridgeName, networkName,
        table: rule.table, priority: rule.priority, configured: true, imported: true,
      });
    }
    return found;
  }
  async function deleteHostProfile(id) {
    if (config.mock || process.platform !== 'linux') throw new HttpError(409, 'Host profile cleanup requires a real Linux host');
    const profile = (await scanHostProfiles()).find((p) => p.id === String(id));
    if (!profile) throw new HttpError(404, 'Live routing profile not found; refresh the host scan');
    const raw = await docker(['network', 'inspect', profile.networkName]);
    const network = JSON.parse(raw)[0];
    if (Object.keys(network.Containers || {}).length) throw new HttpError(409, 'Docker network still has attached containers. Stop/remove or disconnect them before deleting this profile.');
    await run('ip', ['-4', 'route', 'del', 'default', 'dev', profile.interfaceName, 'table', String(profile.table)]).catch(() => {});
    await run('ip', ['-4', 'route', 'del', profile.subnet, 'dev', profile.bridgeName, 'table', String(profile.table)]).catch(() => {});
    await run('ip', ['-4', 'rule', 'del', 'priority', String(profile.priority), 'from', profile.subnet, 'table', String(profile.table)]).catch(() => {});
    await run('ip', ['-4', 'rule', 'del', 'priority', String(profile.priority + 1), 'from', profile.subnet, 'unreachable']).catch(() => {});
    await run('iptables', ['-w', '-D', 'DOCKER-USER', '-i', profile.bridgeName, '-o', profile.interfaceName, '-s', profile.subnet, '-j', 'ACCEPT']).catch(() => {});
    await run('iptables', ['-w', '-D', 'DOCKER-USER', '-i', profile.interfaceName, '-o', profile.bridgeName, '-d', profile.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT']).catch(() => {});
    await run('iptables', ['-w', '-D', 'FORWARD', '-i', profile.bridgeName, '-o', profile.interfaceName, '-s', profile.subnet, '-j', 'ACCEPT']).catch(() => {});
    await run('iptables', ['-w', '-D', 'FORWARD', '-i', profile.interfaceName, '-o', profile.bridgeName, '-d', profile.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT']).catch(() => {});
    await run('iptables', ['-w', '-t', 'nat', '-D', 'POSTROUTING', '-s', profile.subnet, '-o', profile.interfaceName, '-j', 'MASQUERADE']).catch(() => {});
    await docker(['network', 'rm', profile.networkName]);
    profiles = profiles.filter((p) => !(p.interfaceName === profile.interfaceName && p.subnet === profile.subnet && String(p.table) === String(profile.table) && p.networkName === profile.networkName));
    await save();
    if (store && store.addEvent) store.addEvent('routing', 'Removed live Docker routing profile ' + profile.networkName + ' via ' + profile.interfaceName);
    return { ok: true, deleted: profile.id, interfaceName: profile.interfaceName, networkName: profile.networkName };
  }
  return {
    list: () => profiles.map((p) => Object.assign({}, p)),
    scanHostProfiles,
    deleteHostProfile,
    async create(body) {
      const v = validateProfile(body);
      if (profiles.some((p) => p.subnet === v.subnet || p.table === v.table || p.priority === v.priority || p.priority + 1 === v.priority || p.priority === v.priority + 1 || p.bridgeName === v.bridgeName || p.networkName === v.networkName))
        throw new HttpError(409, 'Subnet, table, priority, bridge or Docker network is already assigned');
      if (!vpn.ifaces().some((i) => i.iface === v.interfaceName)) throw new HttpError(400, 'WireGuard interface does not exist', { field: 'interfaceName' });
      const overlap = vpn.ifaces().find((i) => i.address && ip.cidrsOverlap(i.address, v.subnet));
      if (overlap) throw new HttpError(409, 'Docker subnet overlaps WireGuard network ' + overlap.iface + ' (' + overlap.address + ')');
      const p = Object.assign({ id: randomUUID(), configured: false, setupAt: null, lastError: null, createdAt: Date.now() }, v);
      profiles.push(p); await save(); return Object.assign({}, p);
    },
    setup: (id) => setup(getProfile(id)),
    async restore() {
      for (const p of profiles.filter((x) => x.configured)) {
        try { await setup(p); } catch (e) { log.warn?.('Could not restore Docker routing profile ' + p.name + ': ' + e.message); }
      }
    },
    async containers(id) {
      const p = getProfile(id);
      const raw = await docker(['ps', '-a', '--filter', 'label=com.vps.wgui.routing-profile=' + p.id, '--format', '{{json .}}']);
      return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
    },
    async createContainer(id, b) {
      const p = getProfile(id);
      if (!p.configured) throw new HttpError(409, 'Run Setup Firewall/Routing before creating a Docker container');
      const name = String(b.name || '').trim(), image = String(b.image || '').trim();
      const env = Array.isArray(b.env) ? b.env : [];
      let command = Array.isArray(b.command) ? b.command.slice() : [];
      const email = String(b.email || '').trim(), password = String(b.password || '');
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) throw new HttpError(400, 'Container name is invalid', { field: 'name' });
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,254}$/.test(image)) throw new HttpError(400, 'Docker image name is invalid', { field: 'image' });
      if (env.length > 64 || env.some((x) => typeof x !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*=.{0,4096}$/.test(x))) throw new HttpError(400, 'Environment entries must be KEY=VALUE');
      if (command.length > 64 || command.some((x) => typeof x !== 'string' || x.length > 4096 || /[\0\r\n]/.test(x))) throw new HttpError(400, 'Command must be a JSON array of arguments');
      if (/honeygain/i.test(image)) {
        if (!email || !password || /[\0\r\n]/.test(email + password)) throw new HttpError(400, 'Honeygain image requires an email and password');
        command = ['-tou-accept', '-email', email, '-pass', password].concat(command);
      }
      const args = ['run', '-d', '--name', name, '--network', p.networkName, '--restart', 'unless-stopped',
        '--label', 'com.vps.wgui.routing-profile=' + p.id, '--label', 'com.vps.wgui.routing-name=' + p.name];
      let envDir = null;
      try {
        if (env.length) {
          await fsp.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
          envDir = await fsp.mkdtemp(path.join(config.dataDir, 'routing-env-'));
          const envFile = path.join(envDir, '.env');
          await fsp.writeFile(envFile, env.join('\n') + '\n', { mode: 0o600 });
          args.push('--env-file', envFile);
        }
        args.push(image); args.push.apply(args, command);
        await docker(args, 120000);
      } finally {
        if (envDir) await fsp.rm(envDir, { recursive: true, force: true }).catch(() => {});
      }
      if (store && store.addEvent) store.addEvent('routing', 'Docker container "' + name + '" created on ' + p.networkName);
      return { ok: true, name, networkName: p.networkName };
    },
  };
}
function registerHoneyRoutingRoutes(router, deps) {
  const manager = createHoneyRouting(deps);
  manager.restore().catch((e) => deps.log?.warn?.('Docker routing restore failed: ' + e.message));
  router.get('/api/honey-routing', async () => ({
    profiles: manager.list(),
    hostProfiles: await manager.scanHostProfiles(),
    host: { linux: process.platform === 'linux', mock: !!deps.config.mock, dockerSocket: fs.existsSync('/var/run/docker.sock') },
  }));
  router.post('/api/honey-routing/host-profiles/:id/delete', (ctx) => manager.deleteHostProfile(ctx.params.id));
  router.post('/api/honey-routing/profiles', (ctx) => manager.create(ctx.body));
  router.post('/api/honey-routing/profiles/:id/setup', (ctx) => manager.setup(ctx.params.id));
  router.get('/api/honey-routing/profiles/:id/containers', (ctx) => manager.containers(ctx.params.id));
  router.post('/api/honey-routing/profiles/:id/containers', (ctx) => manager.createContainer(ctx.params.id, ctx.body));
}
module.exports = { createHoneyRouting, registerHoneyRoutingRoutes, validateProfile, parseCidr };
