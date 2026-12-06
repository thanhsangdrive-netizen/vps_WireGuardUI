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
function validateRestartPolicy(value) {
  const policy = String(value || 'unless-stopped').trim();
  if (!['no', 'always', 'unless-stopped', 'on-failure'].includes(policy)) {
    throw new HttpError(400, 'Invalid Docker restart policy', { field: 'restartPolicy' });
  }
  return policy;
}

function resolveContainerRestartPolicy(image, requestedPolicy) {
  return validateRestartPolicy(requestedPolicy || (/honeygain/i.test(String(image || '')) ? 'no' : 'unless-stopped'));
}

function isDeletableHoneyInterface(name) {
  return /^wg-honey-r[1-9][0-9]{0,2}$/.test(String(name || ''));
}

function parseAllowedIpTokens(value) {
  return String(value || '').split(/[ ,\t\r\n]+/).map((x) => x.trim()).filter(Boolean);
}

function validateHoneygainDeviceName(value) {
  const device = String(value || '').trim();
  if (!device || device.length > 64 || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(device)) {
    throw new HttpError(400, 'Honeygain device name must start with a letter or number and contain only letters, numbers, dot, underscore or hyphen (max 64 characters)', { field: 'deviceName' });
  }
  return device;
}

function buildHoneygainCommand({ email, password, deviceName, command = [] }) {
  const accountEmail = String(email || '').trim();
  const accountPassword = String(password || '');
  const device = validateHoneygainDeviceName(deviceName);
  if (!accountEmail || !accountPassword || /[\0\r\n]/.test(accountEmail + accountPassword)) {
    throw new HttpError(400, 'Honeygain image requires a valid email and password');
  }
  const extra = Array.isArray(command) ? command : [];
  if (extra.some((arg) => /^-(?:tou-accept|email|pass|device)$/.test(String(arg)))) {
    throw new HttpError(400, 'Do not override Honeygain authentication or device arguments in extra command arguments');
  }
  return ['-tou-accept', '-email', accountEmail, '-pass', accountPassword, '-device', device].concat(extra);
}

function formatHoneygainDiagnostics(info, logs, logError = '') {
  const state = info && info.State || {};
  const policy = info && info.HostConfig && info.HostConfig.RestartPolicy || {};
  const lines = [
    'Container: ' + String(info && info.Name || '').replace(/^\//, ''),
    'Status: ' + String(state.Status || 'unknown'),
    'Running: ' + String(!!state.Running),
    'Exit code: ' + String(state.ExitCode ?? 'unknown'),
    'Restart count: ' + String((info && info.RestartCount) ?? 0),
    'Restart policy: ' + String(policy.Name || 'unknown'),
  ];
  if (state.Error) lines.push('Docker state error: ' + state.Error);
  if (state.FinishedAt && state.FinishedAt !== '0001-01-01T00:00:00Z') lines.push('Finished: ' + state.FinishedAt);
  lines.push('', '--- Honeygain logs (last 200 lines) ---', logs || (logError ? 'Could not read logs: ' + logError : '(no log output)'));
  return lines.join('\n');
}

function mergeAllowedIpList(value, cidr) {
  const items = String(value || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!items.includes(cidr)) items.push(cidr);
  return items.join(', ');
}

function isProfileRoutingHealthy(p, state) {
  if (!state.interfaceUp || !state.networkExists || !state.firewallHealthy) return false;
  const routeLines = String(state.routes || '').split('\n').filter(Boolean);
  const hasDefault = routeLines.some((line) => {
    const parts = line.trim().split(/\s+/);
    return parts[0] === 'default' && parts[1] === 'dev' && parts[2] === p.interfaceName;
  });
  const hasConnected = routeLines.some((line) => line.trim().startsWith(p.subnet + ' dev ' + p.bridgeName));
  const rules = String(state.rules || '').split('\n');
  const hasPolicy = rules.some((line) => line.trim().startsWith(p.priority + ':') && line.includes('from ' + p.subnet) && line.includes('lookup ' + p.table));
  const guardPriority = Number(p.priority) + 1;
  const hasGuard = rules.some((line) => line.trim().startsWith(guardPriority + ':') && line.includes('from ' + p.subnet) && line.includes('unreachable'));
  return hasDefault && hasConnected && hasPolicy && hasGuard;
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
  async function assertProfileReady(p) {
    if (!fs.existsSync('/sys/class/net/' + p.interfaceName)) throw new HttpError(409, 'WireGuard interface ' + p.interfaceName + ' is not up');
    let networkRaw;
    try { networkRaw = await docker(['network', 'inspect', p.networkName]); }
    catch { throw new HttpError(409, 'Docker network is missing; run Setup Firewall/Routing again'); }
    let network;
    try { network = JSON.parse(networkRaw)[0]; } catch { throw new HttpError(503, 'Docker returned invalid network metadata'); }
    const cfg = network && network.IPAM && network.IPAM.Config && network.IPAM.Config[0] || {};
    const bridge = network && network.Options && network.Options['com.docker.network.bridge.name'];
    const actualBridge = bridge || (network && network.Id ? 'br-' + network.Id.slice(0, 12) : '');
    if (!network || network.Driver !== 'bridge' || cfg.Subnet !== p.subnet || cfg.Gateway !== p.gateway || actualBridge !== p.bridgeName) {
      throw new HttpError(409, 'Docker network does not match this routing profile; refusing to create container');
    }
    const [routes, rules] = await Promise.all([
      run('ip', ['-4', 'route', 'show', 'table', String(p.table)]).catch(() => ''),
      run('ip', ['-4', 'rule', 'show']).catch(() => ''),
    ]);
    const firewallArgs = [
      ['-w', '-C', 'DOCKER-USER', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
      ['-w', '-C', 'DOCKER-USER', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
      ['-w', '-C', 'FORWARD', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
      ['-w', '-C', 'FORWARD', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
      ['-w', '-t', 'nat', '-C', 'POSTROUTING', '-s', p.subnet, '-o', p.interfaceName, '-j', 'MASQUERADE'],
    ];
    const checks = await Promise.all(firewallArgs.map((args) => run('iptables', args).then(() => true, () => false)));
    const healthy = isProfileRoutingHealthy(p, {
      interfaceUp: true, networkExists: true, routes, rules, firewallHealthy: checks.every(Boolean),
    });
    if (!healthy) throw new HttpError(409, 'Routing/firewall health check failed. Container creation is blocked to prevent WAN fallback; re-apply Setup Firewall/Routing.');
  }

  async function setup(p) {
    if (config.mock) throw new HttpError(409, 'Routing setup is disabled in demo/mock mode');
    if (!fs.existsSync('/sys/class/net/' + p.interfaceName)) throw new HttpError(409, 'WireGuard interface ' + p.interfaceName + ' is not up');
    const iface = vpn.ifaces().find((x) => x.iface === p.interfaceName);
    let tableSetting = '';
    if (iface) {
      const settings = vpn.publicSettings(iface.id);
      tableSetting = String(settings.table || '').toLowerCase();
    } else {
      // Standalone wg-honey interfaces are provisioned outside the app's DB.
      // Inspect their existing wg-quick config; never rewrite or restart it here.
      const confPath = path.join(config.wgDir || '/etc/wireguard', p.interfaceName + '.conf');
      if (!fs.existsSync(confPath)) throw new HttpError(409, 'WireGuard interface config not found: ' + confPath);
      const text = fs.readFileSync(confPath, 'utf8');
      const match = /^\\s*Table\\s*=\\s*([^\\r\\n]+)/im.exec(text);
      tableSetting = String(match?.[1] || '').trim().toLowerCase();
      const addr = /^\\s*Address\\s*=\\s*([^\\r\\n]+)/im.exec(text)?.[1] || '';
      if (addr.split(',').some(a => ip.cidrsOverlap(a.trim(), p.subnet))) throw new HttpError(409, 'Docker subnet overlaps WireGuard network ' + p.interfaceName + ' (' + addr + ')');
    }
    if (tableSetting !== 'off') throw new HttpError(409, 'Set Table=off in ' + p.interfaceName + '.conf before policy-routing setup; this prevents wg-quick from changing the main routing table');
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
  async function removeProfile(id, { removeContainers = false } = {}) {
    const p = getProfile(id);
    const label = 'com.vps.wgui.routing-profile=' + p.id;
    const rawIds = await docker(['ps', '-a', '--filter', 'label=' + label, '--format', '{{.ID}}']);
    const ids = rawIds ? rawIds.split(/\\r?\\n/).filter(Boolean) : [];
    if (ids.length && !removeContainers) {
      throw new HttpError(409, 'This routing profile has Docker containers attached. Confirm removal of its containers first.', { containers: ids.length });
    }
    if (ids.length) await docker(['rm', '-f'].concat(ids), 120000);

    async function removeIptablesRule(args) {
      const check = args.slice();
      const del = args.slice();
      const index = check.indexOf('-C');
      if (index >= 0) del[index] = '-D';
      for (let i = 0; i < 32; i++) {
        try { await run('iptables', ['-w'].concat(check)); }
        catch { break; }
        try { await run('iptables', ['-w'].concat(del)); }
        catch { break; }
      }
    }
    const rules = [
      ['-C', 'DOCKER-USER', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
      ['-C', 'DOCKER-USER', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
      ['-C', 'FORWARD', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
      ['-C', 'FORWARD', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
      ['-t', 'nat', '-C', 'POSTROUTING', '-s', p.subnet, '-o', p.interfaceName, '-j', 'MASQUERADE'],
    ];
    for (const rule of rules) await removeIptablesRule(rule);

    await run('ip', ['rule', 'del', 'priority', String(p.priority), 'from', p.subnet, 'table', String(p.table)]).catch(() => {});
    await run('ip', ['rule', 'del', 'priority', String(p.priority + 1), 'from', p.subnet, 'unreachable']).catch(() => {});
    await run('ip', ['route', 'del', p.subnet, 'dev', p.bridgeName, 'table', String(p.table)]).catch(() => {});
    await run('ip', ['route', 'del', 'default', 'dev', p.interfaceName, 'table', String(p.table)]).catch(() => {});

    let networkExists = false;
    try { await docker(['network', 'inspect', p.networkName]); networkExists = true; }
    catch (e) {
      if (!/No such network|network .* not found/i.test(e.message)) {
        try { await docker(['info', '--format', '{{.ServerVersion}}']); } catch { throw e; }
      }
    }
    if (networkExists) {
      try { await docker(['network', 'rm', p.networkName]); }
      catch (e) {
        if (!/not found|No such network/i.test(e.message)) throw e;
      }
    }
    profiles = profiles.filter((x) => x.id !== p.id);
    await save();
    if (store && store.addEvent) store.addEvent('routing', 'Docker routing profile "' + p.name + '" and its host rules removed');
    return { ok: true, profileId: p.id, removedContainers: ids.length, networkName: p.networkName };
  }

  async function systemInterfaces() {
    const upText = await run('wg', ['show', 'interfaces']).catch(() => '');
    const upNames = new Set(upText.split(/\\s+/).filter(Boolean));
    let files = [];
    try { files = await fsp.readdir(config.wgDir || '/etc/wireguard'); } catch {}
    for (const fileName of files) if (fileName.endsWith('.conf')) upNames.add(fileName.slice(0, -5));
    return Promise.all(Array.from(upNames).filter((name) => /^[a-zA-Z0-9_.-]{1,15}$/.test(name)).sort().map(async (name) => {
      const related = profiles.filter((p) => p.interfaceName === name);
      const configPath = path.join(config.wgDir || '/etc/wireguard', name + '.conf');
      const configured = fs.existsSync(configPath);
      let peerCount = null;
      if (upNames.has(name) && fs.existsSync('/sys/class/net/' + name)) {
        try {
          const peers = await run('wg', ['show', name, 'peers']);
          peerCount = peers ? peers.split(/\\r?\\n/).filter(Boolean).length : 0;
        } catch {}
      }
      return {
        name, up: fs.existsSync('/sys/class/net/' + name), configured,
        managed: vpn.ifaces().some((x) => x.iface === name),
        deletable: isDeletableHoneyInterface(name), profileCount: related.length,
        profiles: related.map((p) => ({ id: p.id, name: p.name, networkName: p.networkName })),
        peerCount,
      };
    }));
  }

  async function deleteHoneyInterface(name, { removeProfiles = false, removeContainers = false } = {}) {
    if (!isDeletableHoneyInterface(name)) throw new HttpError(403, 'Only wg-honey-rN interfaces can be deleted here; wg0 and other interfaces are protected');
    if (vpn.ifaces().some((x) => x.iface === name)) throw new HttpError(409, 'This interface is managed by WireGuard UI and cannot be deleted as a system Honey tunnel');
    const confPath = path.join(config.wgDir || '/etc/wireguard', name + '.conf');
    if (!fs.existsSync(confPath)) throw new HttpError(404, 'WireGuard config not found for ' + name);
    const attached = profiles.filter((p) => p.interfaceName === name);
    if (attached.length && !removeProfiles) throw new HttpError(409, 'Delete the routing profiles attached to this server first', { profiles: attached.map((p) => p.name) });
    for (const p of attached) await removeProfile(p.id, { removeContainers });

    const archiveDir = path.join(config.dataDir, 'wireguard-archive');
    await fsp.mkdir(archiveDir, { recursive: true, mode: 0o700 });
    const archivePath = path.join(archiveDir, name + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.conf');
    await fsp.copyFile(confPath, archivePath);
    await fsp.chmod(archivePath, 0o600);

    await run('systemctl', ['disable', '--now', 'wg-quick@' + name + '.service']).catch(() => {});
    if (fs.existsSync('/sys/class/net/' + name)) {
      await run('wg-quick', ['down', name]).catch(() => {});
    }
    if (fs.existsSync('/sys/class/net/' + name)) {
      await run('ip', ['link', 'delete', 'dev', name]).catch(() => {});
    }
    if (fs.existsSync('/sys/class/net/' + name)) throw new HttpError(500, 'Could not stop/remove interface ' + name + '; its config was archived at ' + archivePath);
    await fsp.rm(confPath, { force: true });
    if (store && store.addEvent) store.addEvent('routing', 'Removed old WireGuard Honey interface ' + name + ' (config archived)');
    return { ok: true, name, archivePath, removedProfiles: attached.length };
  }

  async function scanHostProfiles() {
    if (config.mock || process.platform !== 'linux') return [];
    const rules = await run('ip', ['-4', 'rule', 'show']).catch(() => '');
    const parsedRules = rules.split('\n').map((line) => {
      const m = /^\s*(\d+):\s+from\s+(\S+)\s+lookup\s+(\S+)/.exec(line);
      return m ? { priority: Number(m[1]), subnet: m[2], table: m[3] } : null;
    }).filter(Boolean);
    const networkList = await run('docker', ['network', 'ls', '--format', '{{.Name}}']).catch(() => '');
    const names = networkList.split('\n').filter(Boolean);
    const found = [];
    for (const rule of parsedRules) {
      const routeText = await run('ip', ['-4', 'route', 'show', 'table', rule.table]).catch(() => '');
      const lines = routeText.split('\n').filter(Boolean);
      const def = lines.find((line) => /^default\s+dev\s+\S+/.test(line));
      if (!def) continue;
      const iface = /\bdev\s+(\S+)/.exec(def)?.[1];
      if (!iface || !/^wg-honey-r[1-9][0-9]{0,2}$/.test(iface)) continue;
      let networkName = '', bridgeName = '';
      for (const name of names) {
        const raw = await run('docker', ['network', 'inspect', name]).catch(() => '');
        if (!raw) continue;
        try {
          const n = JSON.parse(raw)[0], cfg = n.IPAM?.Config?.[0] || {};
          const bridge = n.Options?.['com.docker.network.bridge.name'] || (n.Id ? 'br-' + n.Id.slice(0, 12) : '');
          if (cfg.Subnet === rule.subnet && bridge.startsWith('br-honey-r')) {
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
    const p = (await scanHostProfiles()).find((x) => x.id === String(id));
    if (!p) throw new HttpError(404, 'Live routing profile not found; refresh the host scan');
    const raw = await docker(['network', 'inspect', p.networkName]);
    const network = JSON.parse(raw)[0];
    if (Object.keys(network.Containers || {}).length) throw new HttpError(409, 'Docker network still has attached containers. Stop/remove or disconnect them before deleting this profile.');
    const tableRoutes = await run('ip', ['-4', 'route', 'show', 'table', String(p.table)]).catch(() => '');
    const expected = new Set(['default dev ' + p.interfaceName, p.subnet + ' dev ' + p.bridgeName]);
    const unexpected = tableRoutes.split('\n').filter(Boolean).filter((line) => !expected.has(line.trim()));
    if (unexpected.length) throw new HttpError(409, 'Routing table contains unexpected routes; refusing to delete profile automatically');
    await run('ip', ['-4', 'route', 'del', 'default', 'dev', p.interfaceName, 'table', String(p.table)]).catch(() => {});
    await run('ip', ['-4', 'route', 'del', p.subnet, 'dev', p.bridgeName, 'table', String(p.table)]).catch(() => {});
    await run('ip', ['-4', 'rule', 'del', 'priority', String(p.priority), 'from', p.subnet, 'table', String(p.table)]).catch(() => {});
    await run('ip', ['-4', 'rule', 'del', 'priority', String(p.priority + 1), 'from', p.subnet, 'unreachable']).catch(() => {});
    const rules = [
      ['-D','DOCKER-USER','-i',p.bridgeName,'-o',p.interfaceName,'-s',p.subnet,'-j','ACCEPT'],
      ['-D','DOCKER-USER','-i',p.interfaceName,'-o',p.bridgeName,'-d',p.subnet,'-m','conntrack','--ctstate','ESTABLISHED,RELATED','-j','ACCEPT'],
      ['-D','FORWARD','-i',p.bridgeName,'-o',p.interfaceName,'-s',p.subnet,'-j','ACCEPT'],
      ['-D','FORWARD','-i',p.interfaceName,'-o',p.bridgeName,'-d',p.subnet,'-m','conntrack','--ctstate','ESTABLISHED,RELATED','-j','ACCEPT'],
    ];
    for (const args of rules) await run('iptables', ['-w'].concat(args)).catch(() => {});
    await run('iptables', ['-w','-t','nat','-D','POSTROUTING','-s',p.subnet,'-o',p.interfaceName,'-j','MASQUERADE']).catch(() => {});
    await docker(['network', 'rm', p.networkName]);
    profiles = profiles.filter((x) => !(x.interfaceName === p.interfaceName && x.subnet === p.subnet && String(x.table) === String(p.table) && x.networkName === p.networkName));
    await save();
    if (store && store.addEvent) store.addEvent('routing', 'Removed live Docker routing profile ' + p.networkName + ' via ' + p.interfaceName);
    return { ok: true, deleted: p.id, interfaceName: p.interfaceName, networkName: p.networkName };
  }
  return {
    list: () => profiles.map((p) => Object.assign({}, p)),
    inventory: async () => ({ interfaces: await systemInterfaces() }),
    scanHostProfiles,
    deleteHostProfile,
    removeProfile,
    deleteHoneyInterface,

    async create(body) {
      const v = validateProfile(body);
      if (profiles.some((p) => p.interfaceName === v.interfaceName || p.subnet === v.subnet || p.table === v.table || p.priority === v.priority || p.priority + 1 === v.priority || p.priority === v.priority + 1 || p.bridgeName === v.bridgeName || p.networkName === v.networkName))
        throw new HttpError(409, 'This WireGuard interface already has a routing profile, or subnet, table, priority, bridge or Docker network is already assigned');
      const managed = vpn.ifaces().some((i) => i.iface === v.interfaceName);
      const exists = managed || fs.existsSync('/sys/class/net/' + v.interfaceName);
      if (!exists) throw new HttpError(400, 'WireGuard interface does not exist or is not up', { field: 'interfaceName' });
      if (!managed) {
        try { await run('wg', ['show', v.interfaceName]); }
        catch { throw new HttpError(400, 'Selected system interface is not a WireGuard tunnel', { field: 'interfaceName' }); }
      }
      const overlap = vpn.ifaces().find((i) => i.address && ip.cidrsOverlap(i.address, v.subnet));
      if (overlap) throw new HttpError(409, 'Docker subnet overlaps WireGuard network ' + overlap.iface + ' (' + overlap.address + ')');
      const p = Object.assign({ id: randomUUID(), configured: false, setupAt: null, lastError: null, createdAt: Date.now() }, v);
      profiles.push(p); await save(); return Object.assign({}, p);
    },
    setup: (id) => setup(getProfile(id)),
    async restore() {
      for (const p of profiles.filter((x) => x.configured)) {
        try {
          // Avoid re-applying healthy profiles every retry interval. A reboot or
          // wg-quick restart removes kernel routes/rules, so the checks below
          // detect that and re-run the idempotent setup.
          if (fs.existsSync('/sys/class/net/' + p.interfaceName)) {
            const [routes, rules, networkExists, firewallChecks] = await Promise.all([
              run('ip', ['-4', 'route', 'show', 'table', String(p.table)]).catch(() => ''),
              run('ip', ['-4', 'rule', 'show']).catch(() => ''),
              docker(['network', 'inspect', p.networkName]).then(() => true, () => false),
              Promise.all([
                ['-w', '-C', 'DOCKER-USER', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
                ['-w', '-C', 'DOCKER-USER', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
                ['-w', '-C', 'FORWARD', '-i', p.bridgeName, '-o', p.interfaceName, '-s', p.subnet, '-j', 'ACCEPT'],
                ['-w', '-C', 'FORWARD', '-i', p.interfaceName, '-o', p.bridgeName, '-d', p.subnet, '-m', 'conntrack', '--ctstate', 'ESTABLISHED,RELATED', '-j', 'ACCEPT'],
                ['-w', '-t', 'nat', '-C', 'POSTROUTING', '-s', p.subnet, '-o', p.interfaceName, '-j', 'MASQUERADE'],
              ].map((args) => run('iptables', args).then(() => true, () => false))),
            ]);
            const healthy = isProfileRoutingHealthy(p, {
              interfaceUp: true,
              routes,
              rules,
              networkExists,
              firewallHealthy: firewallChecks.every(Boolean),
            });
            if (healthy) continue;
          } else {
            // The interface can start after the UI. The periodic retry below
            // will restore it when wg-quick@wg-honey-rN becomes active.
            continue;
          }
          await setup(p);
        } catch (e) {
          log.warn?.('Could not restore Docker routing profile ' + p.name + ': ' + e.message);
        }
      }
    },
    async checkIp(id) {
      const p = getProfile(id);
      if (!p.configured) throw new HttpError(409, 'Run Setup Firewall/Routing before checking the profile public IP');
      await assertProfileReady(p);
      if (!fs.existsSync('/sys/class/net/' + p.interfaceName)) throw new HttpError(409, 'WireGuard interface ' + p.interfaceName + ' is not present');
      const routes = await run('ip', ['-4', 'route', 'show', 'table', String(p.table)]).catch(() => '');
      if (!routes.split('\n').some((line) => new RegExp('^default\\s+dev\\s+' + p.interfaceName + '(?:\\s|$)').test(line.trim()))) {
        throw new HttpError(409, 'Profile routing table has no default route through ' + p.interfaceName + '. Re-apply firewall/routing first.');
      }
      // Run a temporary helper container on this profile's Docker network. Its
      // public IP lookup follows the profile source-policy route, not host WAN.
      const output = (await docker([
        'run', '--rm', '--network', p.networkName, '--pull=missing',
        'curlimages/curl:8.12.1', '-4', '--fail', '--silent', '--show-error',
        '--max-time', '20', 'https://api.ipify.org',
      ], 120000)).trim();
      if (!/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(output) ||
          output.split('.').some((octet) => Number(octet) > 255)) {
        throw new HttpError(502, 'Public IP lookup returned an invalid IPv4 value: ' + output.slice(0, 120));
      }
      if (store && store.addEvent) store.addEvent('routing', 'Checked public IP for Docker profile ' + p.name + ' via ' + p.interfaceName);
      return { output: 'Profile: ' + p.name + '\nDocker network: ' + p.networkName + '\nWireGuard: ' + p.interfaceName + '\nPublic IPv4 from profile network: ' + output };
    },
    async containers(id) {
      const p = getProfile(id);
      const raw = await docker(['ps', '-a', '--filter', 'label=com.vps.wgui.routing-profile=' + p.id, '--format', '{{json .}}']);
      return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
    },
    async containerAction(id, containerId, action) {
      const p = getProfile(id);
      const target = String(containerId || '').trim();
      if (!/^[a-f0-9]{12,64}$/i.test(target)) throw new HttpError(400, 'Invalid Docker container ID');
      const allowed = new Set(['start', 'stop', 'restart', 'remove', 'logs']);
      if (!allowed.has(action)) throw new HttpError(400, 'Unsupported container action');
      const metadata = await docker(['inspect', '--format', '{{index .Config.Labels "com.vps.wgui.routing-profile"}}|{{.HostConfig.NetworkMode}}', target]);
      const [profileId, networkMode] = metadata.split('|');
      if (profileId !== p.id || networkMode !== p.networkName) {
        throw new HttpError(403, 'Container does not belong to this routing profile/network');
      }
      if (action === 'logs') {
        // Return container state even when the process has exited and logs are empty.
        // Keep credentials out of diagnostics: only selected state fields and log text are returned.
        const rawInfo = await docker(['inspect', target], 30000);
        let info;
        try { info = JSON.parse(rawInfo)[0]; }
        catch { throw new HttpError(502, 'Docker returned invalid container inspect data'); }
        let output = '', logError = '';
        try { output = await docker(['logs', '--tail', '200', '--timestamps', target], 30000); }
        catch (err) { logError = err.message; }
        return { action, output: formatHoneygainDiagnostics(info, output, logError) };
      }
      if (action === 'remove') {
        await docker(['rm', '-f', target], 120000);
      } else {
        await docker([action, target], 120000);
      }
      if (store && store.addEvent) store.addEvent('routing', 'Docker container ' + target + ' action: ' + action + ' (' + p.name + ')');
      return { ok: true, action, containerId: target };
    },
    async createContainer(id, b) {
      const p = getProfile(id);
      if (!p.configured) throw new HttpError(409, 'Run Setup Firewall/Routing before creating a Docker container');
      await assertProfileReady(p);
      const name = String(b.name || '').trim(), image = String(b.image || '').trim();
      const env = Array.isArray(b.env) ? b.env : [];
      let command = Array.isArray(b.command) ? b.command.slice() : [];
      const email = String(b.email || '').trim(), password = String(b.password || '');
      const deviceName = String(b.deviceName || name).trim();
      const isHoneygainImage = /honeygain/i.test(image);
      // Avoid an auth-error restart loop on first setup. Users can switch to
      // unless-stopped after confirming Honeygain authorisation and connection.
      const restartPolicy = resolveContainerRestartPolicy(image, b.restartPolicy);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(name)) throw new HttpError(400, 'Container name is invalid', { field: 'name' });
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,254}$/.test(image)) throw new HttpError(400, 'Docker image name is invalid', { field: 'image' });
      if (env.length > 64 || env.some((x) => typeof x !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*=.{0,4096}$/.test(x))) throw new HttpError(400, 'Environment entries must be KEY=VALUE');
      if (command.length > 64 || command.some((x) => typeof x !== 'string' || x.length > 4096 || /[\0\r\n]/.test(x))) throw new HttpError(400, 'Command must be a JSON array of arguments');
      if (isHoneygainImage) {
        if (!email || !password || /[\0\r\n]/.test(email + password)) throw new HttpError(400, 'Honeygain image requires an email and password');
        command = buildHoneygainCommand({ email, password, deviceName, command });
      }
      const args = ['run', '-d', '--name', name, '--network', p.networkName, '--restart', restartPolicy,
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
  const dynamicScript = path.join(__dirname, 'scripts', 'wg-honey-dynamic.py');
  function runDynamic(args) {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(dynamicScript)) return reject(new HttpError(503, 'Managed Honey watchdog script is not installed in this app build'));
      execFile('python3', [dynamicScript].concat(args), { timeout: 180000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
        const output = String(stdout || '') + (stderr ? '\\n' + String(stderr) : '');
        if (err) return reject(new HttpError(409, output.trim() || err.message));
        resolve({ output: output.trim() });
      });
    });
  }
  let restoreRunning = false;
  const restoreConfiguredProfiles = async () => {
    if (restoreRunning) return;
    restoreRunning = true;
    try { await manager.restore(); }
    finally { restoreRunning = false; }
  };
  // Docker and wg-honey interfaces may start after the UI during boot. Retry
  // restore periodically; the boot guard prevents container WAN leaks until
  // source-policy routes are ready.
  restoreConfiguredProfiles().catch((e) => deps.log?.warn?.('Docker routing restore failed: ' + e.message));
  const restoreTimer = setInterval(() => {
    restoreConfiguredProfiles().catch((e) => deps.log?.warn?.('Docker routing retry failed: ' + e.message));
  }, 30000);
  restoreTimer.unref?.();
  router.get('/api/honey-routing', async () => ({
    profiles: manager.list(),
    hostProfiles: await manager.scanHostProfiles(),
    host: { linux: process.platform === 'linux', mock: !!deps.config.mock, dockerSocket: fs.existsSync('/var/run/docker.sock') },
  }));
  router.post('/api/honey-routing/host-profiles/:id/delete', (ctx) => manager.deleteHostProfile(ctx.params.id));
  router.post('/api/honey-routing/dynamic/:action', async (ctx) => {
    const action = String(ctx.params.action || '');
    if (action === 'fix-allowed-ips') {
      const iface = String(ctx.body.interfaceName || '').trim();
      if (!/^wg-honey-r[1-9][0-9]{0,2}$/.test(iface)) throw new HttpError(400, 'A specific wg-honey-rN interface is required');
      const managed = deps.vpn.ifaces().find((x) => x.iface === iface);
      if (!managed) {
        // Standalone Honey servers are intentionally outside the main WireGuard UI database.
        // Update only the matching Router peer in this Honey interface; never restart wg0/wg1.
        if (deps.config.mock || process.platform !== 'linux') throw new HttpError(409, 'Standalone Honey peer repair requires a real Linux host');
        const confPath = path.join(deps.config.wgDir || '/etc/wireguard', iface + '.conf');
        if (!fs.existsSync(confPath) || !fs.existsSync('/sys/class/net/' + iface)) throw new HttpError(409, iface + ' config/interface is not available');
        const original = await fsp.readFile(confPath, 'utf8');
        const address = /^\s*Address\s*=\s*([^\r\n]+)/im.exec(original)?.[1]?.split(',')[0].trim() || '';
        const addressMatch = /^10\.78\.(\d+)\.1\/30$/.exec(address);
        if (!addressMatch) throw new HttpError(409, 'Honey server address không đúng dạng 10.78.x.1/30: ' + address);
        const expectedPeerAddress = '10.78.' + addressMatch[1] + '.2/32';
        const sections = original.split(/(?=^\s*\[)/m);
        const peers = sections.map((section, index) => ({ section, index })).filter(x => /^\s*\[Peer\]/im.test(x.section));
        const candidates = peers.filter(x => {
          const allowed = /^\s*AllowedIPs\s*=\s*([^\r\n]+)/im.exec(x.section)?.[1] || '';
          return allowed.split(',').map(v => v.trim()).includes(expectedPeerAddress);
        });
        if (candidates.length !== 1) throw new HttpError(409, 'Cần đúng 1 peer có IP ' + expectedPeerAddress + ' trên ' + iface + '; hiện tìm thấy ' + candidates.length);
        const target = candidates[0];
        const publicKey = /^\s*PublicKey\s*=\s*([^\r\n]+)/im.exec(target.section)?.[1]?.trim();
        if (!publicKey) throw new HttpError(409, 'Peer Router không có PublicKey hợp lệ');
        const otherDefault = peers.some(x => x.index !== target.index && (/^\s*AllowedIPs\s*=\s*([^\r\n]+)/im.exec(x.section)?.[1] || '').split(',').map(v => v.trim()).includes('0.0.0.0/0'));
        if (otherDefault) throw new HttpError(409, 'Peer khác trên ' + iface + ' đã có 0.0.0.0/0; từ chối gán trùng default route');
        const oldAllowed = /^\s*AllowedIPs\s*=\s*([^\r\n]+)/im.exec(target.section)?.[1] || expectedPeerAddress;
        const newAllowed = mergeAllowedIpList(oldAllowed, '0.0.0.0/0');
        if (oldAllowed.split(',').map(v => v.trim()).includes('0.0.0.0/0')) return { output: iface + ' / ' + expectedPeerAddress + '\nServer peer AllowedIPs đã có 0.0.0.0/0; không cần thay đổi.' };
        const updatedSection = target.section.replace(/^([ \t]*AllowedIPs[ \t]*=[ \t]*)[^\r\n]*/im, '$1' + newAllowed);
        sections[target.index] = updatedSection;
        const updated = sections.join('');
        const archiveDir = path.join(deps.config.dataDir, 'wireguard-archive');
        await fsp.mkdir(archiveDir, { recursive: true, mode: 0o700 });
        const backupPath = path.join(archiveDir, iface + '-before-allowedips-' + new Date().toISOString().replace(/[:.]/g, '-') + '.conf');
        await fsp.copyFile(confPath, backupPath);
        await fsp.chmod(backupPath, 0o600);
        const tmpPath = confPath + '.tmp-' + process.pid;
        try {
          await fsp.writeFile(tmpPath, updated, { mode: 0o600 });
          await fsp.rename(tmpPath, confPath);
          await run('wg', ['set', iface, 'peer', publicKey, 'allowed-ips', newAllowed]);
          const live = await run('wg', ['show', iface, 'allowed-ips']);
          const peerLine = live.split(/\r?\n/).find(line => line.split(/[ \t]+/)[0] === publicKey);
          if (!parseAllowedIpTokens((peerLine || '').split(/[ \t]+/).slice(1).join(' ')).includes('0.0.0.0/0')) {
            throw new Error('Runtime WireGuard chưa nhận 0.0.0.0/0 cho peer Router1');
          }
        } catch (err) {
          await fsp.writeFile(tmpPath, original, { mode: 0o600 }).catch(() => {});
          await fsp.rename(tmpPath, confPath).catch(() => {});
          await run('wg', ['set', iface, 'peer', publicKey, 'allowed-ips', oldAllowed]).catch(() => {});
          throw new HttpError(409, 'Sửa standalone Honey peer thất bại; đã rollback cấu hình và runtime. ' + err.message);
        }
        deps.store?.addEvent?.('routing', 'Fixed standalone Honey peer AllowedIPs for ' + iface);
        return { output: iface + ' / ' + expectedPeerAddress + '\nServer peer AllowedIPs: ' + newAllowed + '\nĐã backup: ' + backupPath + '\nĐã cập nhật file và runtime; không restart interface, không tác động wg0/wg1.' };
      }
      const settings = deps.vpn.publicSettings(managed.id);
      const address = String(settings.address || '').split(',')[0].trim();
      const addressMatch = /^10\.78\.(\d+)\.1\/30$/.exec(address);
      if (!addressMatch) throw new HttpError(409, 'Honey server address không đúng dạng 10.78.x.1/30: ' + address);
      const expectedPeerAddress = '10.78.' + addressMatch[1] + '.2/32';
      const candidates = deps.store.listClients(managed.id).filter((c) => String(c.address || '').trim() === expectedPeerAddress);
      if (candidates.length !== 1) throw new HttpError(409, 'Cần đúng 1 client router có IP ' + expectedPeerAddress + ' trên ' + iface + '; hiện tìm thấy ' + candidates.length);
      const client = candidates[0];
      if (!client.enabled) throw new HttpError(409, 'Client router ' + client.name + ' đang tắt; hãy bật client trước.');
      const otherDefaultPeer = deps.store.listClients(managed.id).find((c) => c.id !== client.id && c.enabled &&
        (c.honey_default_route || String(c.routed_ips || '').split(',').map((x) => x.trim()).includes('0.0.0.0/0')));
      if (otherDefaultPeer) throw new HttpError(409, 'Peer khác (' + otherDefaultPeer.name + ') đã có 0.0.0.0/0. Không thể gán default route cho hai peer cùng interface.');
      const previous = { allowed_ips: client.allowed_ips || '', honey_default_route: client.honey_default_route ? 1 : 0 };
      const next = {
        allowed_ips: mergeAllowedIpList(client.allowed_ips, '0.0.0.0/0'),
        honey_default_route: 1,
      };
      deps.store.updateClient(client.id, next);
      try {
        await deps.vpn.apply({ ifaceId: managed.id, restart: true });
        const live = await run('wg', ['show', iface, 'allowed-ips']);
        const peerLine = live.split(/\r?\n/).find((line) => line.split(/[ \t]+/)[0] === client.public_key);
        const liveAllowed = peerLine ? peerLine.split(/[ \t]+/).slice(1).join(' ') : '';
        if (!parseAllowedIpTokens(liveAllowed).includes('0.0.0.0/0')) {
          throw new Error('Live WireGuard AllowedIPs sau apply chưa có 0.0.0.0/0 cho peer ' + client.name);
        }
      } catch (err) {
        deps.store.updateClient(client.id, previous);
        await deps.vpn.apply({ ifaceId: managed.id, restart: true }).catch(() => {});
        throw new HttpError(409, 'Fix AllowedIPs thất bại; đã khôi phục cấu hình DB trước đó. ' + err.message);
      }
      deps.store.addEvent?.('routing', 'Fixed Honey router peer AllowedIPs for ' + iface + ' (' + client.name + ')');
      return { output: iface + ' / ' + client.name + '\nServer peer AllowedIPs: ' + expectedPeerAddress + ', 0.0.0.0/0\nClient AllowedIPs: ' + next.allowed_ips + '\nĐã lưu vào WireGuard UI và apply/restart interface. wg0 không bị tác động.' };
    }
    if (action === 'preflight') {
      const iface = String(ctx.body.interfaceName || '').trim();
      if (iface && !/^wg-honey-r[1-9][0-9]{0,2}$/.test(iface)) throw new HttpError(400, 'Invalid Honey WireGuard interface');
      return runDynamic(['preflight'].concat(iface ? [iface] : []));
    }
    if (action === 'fix') {
      const iface = String(ctx.body.interfaceName || '').trim();
      const match = /^wg-honey-r([1-9][0-9]{0,2})$/.exec(iface);
      if (!match) throw new HttpError(400, 'A specific wg-honey-rN interface is required');
      const managed = deps.vpn.ifaces().find((x) => x.iface === iface);
      if (!managed) throw new HttpError(409, iface + ' chưa được quản lý trong WireGuard UI. Tạo/import interface vào UI trước; không sửa config ngoài DB vì UI sẽ ghi đè.');
      const n = Number(match[1]);
      const x = 170 + n;
      const expectedAddress = '10.78.' + x + '.1/30';
      const expectedPort = 51820 + n;
      const normalized = await runDynamic(['fix-config', iface]);
      let settings;
      try {
        const parsed = await runDynamic(['settings', iface]);
        settings = JSON.parse(parsed.output);
      } catch (err) {
        throw new HttpError(409, 'Không đọc được settings từ parser Preflight: ' + err.message);
      }
      const values = {
        address: settings.address,
        listenport: settings.listenPort,
        table: settings.table,
        mtu: settings.mtu,
        postUp: Array.isArray(settings.postUp) ? settings.postUp : [],
        postDown: Array.isArray(settings.postDown) ? settings.postDown : [],
      };
      if (values.address !== expectedAddress || values.listenport !== String(expectedPort) || values.table !== 'off' || values.mtu !== '1420') {
        throw new HttpError(409, 'Config sau fix không đạt giá trị Honey mong đợi: Address=' + values.address + ', ListenPort=' + values.listenport + ', Table=' + values.table + ', MTU=' + values.mtu);
      }
      const postUp = values.postUp.join('; ');
      const postDown = values.postDown.join('; ');
      if (!postUp || !postDown || postUp.length > 4000 || postDown.length > 4000) {
        throw new HttpError(409, 'Không thể lưu hooks vào WireGuard UI DB (PostUp ' + postUp.length + ' ký tự, PostDown ' + postDown.length + ' ký tự; giới hạn 4000). Config đã được backup và chuẩn hóa trên đĩa.');
      }
      // Persist the repaired Honey settings in WireGuard UI's database before applying.
      // Otherwise the next UI apply regenerates the generic config and overwrites the fix.
      deps.vpn.updateSettings(managed.id, {
        address: expectedAddress,
        port: expectedPort,
        mtu: 1420,
        table: 'off',
        postUp,
        postDown,
      }, 'Honey Preflight Fix');
      try {
        await deps.vpn.apply({ ifaceId: managed.id, restart: true });
      } catch (err) {
        let diagnostic = '';
        try { diagnostic = (await runDynamic(['verify', iface])).output; }
        catch (verifyErr) { diagnostic = verifyErr.message; }
        throw new HttpError(409, 'Config Honey đã được lưu vào WireGuard UI DB nhưng restart thất bại: ' + err.message + '\n' + diagnostic);
      }
      const preflight = await runDynamic(['preflight', iface]);
      const verify = await runDynamic(['verify', iface]);
      return { output: [normalized.output, 'DB SYNC: Address, ListenPort, Table, MTU và hooks đã lưu trong WireGuard UI.', preflight.output, verify.output].filter(Boolean).join('\n') };
    }
    if (action === 'dry-run') return runDynamic(['watchdog', '--dry-run']);
    if (action === 'watchdog') return runDynamic(['watchdog']);
    throw new HttpError(404, 'Unknown Honey dynamic action');
  });
  router.get('/api/honey-routing/inventory', () => manager.inventory());
  router.post('/api/honey-routing/profiles', (ctx) => manager.create(ctx.body));
  router.post('/api/honey-routing/profiles/:id/delete', (ctx) => manager.removeProfile(ctx.params.id, { removeContainers: !!ctx.body.removeContainers }));
  router.post('/api/honey-routing/interfaces/:name/delete', (ctx) => manager.deleteHoneyInterface(ctx.params.name, {
    removeProfiles: !!ctx.body.removeProfiles, removeContainers: !!ctx.body.removeContainers,
  }));
  router.post('/api/honey-routing/profiles/:id/setup', (ctx) => manager.setup(ctx.params.id));
  router.post('/api/honey-routing/profiles/:id/check-ip', (ctx) => manager.checkIp(ctx.params.id));
  router.get('/api/honey-routing/profiles/:id/containers', (ctx) => manager.containers(ctx.params.id));
  router.post('/api/honey-routing/profiles/:id/containers', (ctx) => manager.createContainer(ctx.params.id, ctx.body));
  router.post('/api/honey-routing/profiles/:id/containers/:containerId/action', (ctx) => manager.containerAction(ctx.params.id, ctx.params.containerId, String(ctx.body.action || '')));
}
module.exports = { createHoneyRouting, registerHoneyRoutingRoutes, validateProfile, parseCidr, isDeletableHoneyInterface, mergeAllowedIpList, parseAllowedIpTokens, isProfileRoutingHealthy, buildHoneygainCommand, validateHoneygainDeviceName, formatHoneygainDiagnostics, validateRestartPolicy, resolveContainerRestartPolicy };
