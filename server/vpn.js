'use strict';

// Business logic: WireGuard interfaces, their settings and clients, and applying configs.

const wgLib = require('./wireguard');
const ip = require('./ip');
const { normalizeRules: normalizeFirewallRules } = require('./firewall');
const { parseBlockValue, SCOPES: BLOCK_SCOPES, ACTIONS: BLOCK_ACTIONS } = require('./blocking');
const exitLib = require('./exit');
const { HttpError } = require('./http');

// Changing any of these needs a full interface restart (not just `wg syncconf`)
const RESTART_FIELDS = [
  'port', 'address', 'address6', 'mtu', 'wanIface', 'preUp', 'preDown', 'postUp', 'postDown',
  'clientIsolation', 'crossInterface', 'table', 'fwMark', 'privateKey',
];

const FIELD_LABELS = {
  name: 'name',
  note: 'note',
  enabled: 'enabled',
  address: 'address',
  allowed_ips: 'allowed IPs',
  dns: 'DNS',
  keepalive: 'keepalive',
  expires_at: 'expiry',
  quota_bytes: 'data limit',
  quota_period: 'limit period',
  routed_ips: 'routed networks',
  firewall: 'firewall rules',
  monitor: 'monitoring',
  mtu: 'MTU',
  peer_endpoint: 'server-side endpoint',
  peer_keepalive: 'server-side keepalive',
  public_key: 'public key',
  preshared_key: 'preshared key',
  group_id: 'group',
  exit_for: 'internet exit',
  exit_fallback: 'internet exit fallback',
};

const GROUP_KINDS = ['people', 'machines', 'sites', 'guests', 'other'];
const GROUP_COLORS = ['red', 'amber', 'pink', 'stone', 'ink'];
// Colour keys of older versions (and old backups) map to the current palette
const LEGACY_GROUP_COLORS = { blue: 'ink', orange: 'amber', aqua: 'stone', yellow: 'amber', magenta: 'pink', green: 'stone', violet: 'pink' };

const IFACE_NAME = /^[a-zA-Z0-9_.-]{1,15}$/;
const HOOK_FIELDS = ['preUp', 'preDown', 'postUp', 'postDown'];

function createVpn({ config, store, controller, log }) {
  const state = new Map(); // interface id -> { lastError, lastAppliedAt }
  let queue = Promise.resolve();
  const afterApplyHooks = [];
  /** Run jobs that touch WireGuard one at a time (applies, exit routing). */
  function serial(fn) {
    const job = queue.then(fn);
    queue = job.catch(() => {});
    return job;
  }

  const ifaces = () => store.listInterfaces();
  /** Names of the other managed interfaces (for the cross-interface firewall rules).
   * Non-Honey interfaces exclude wg-honey-* so creating/removing a Honey tunnel never
   * alters wg0's hooks or forces wg0 to restart. */
  const otherNames = (s) => ifaces()
    .filter((x) => x.id !== s.id && (wgLib.isHoneyInterfaceName(s.iface) || !wgLib.isHoneyInterfaceName(x.iface)))
    .map((x) => x.iface);
  const stateOf = (id) => {
    if (!state.has(id)) state.set(id, { lastError: null, lastAppliedAt: null });
    return state.get(id);
  };
  function mustIface(id) {
    const s = store.getInterface(id);
    if (!s) throw new HttpError(404, 'Interface not found');
    return s;
  }
  const bad = (field, msg) => { throw new HttpError(400, msg, { field }); };

  // ------------------------------------------------------------------ apply
  /** Networks routed behind enabled clients (need kernel routes on the server). */
  const routedNetworks = (clients) => [...new Set(clients
    .filter((c) => c.enabled)
    .flatMap((c) => wgLib.splitList(c.routed_ips).map(ip.canonicalCidr).filter((c) => c && c !== '0.0.0.0/0')))];

  function routedNetworksFromConfig(text, s) {
    if (!text) return [];
    const subnets = [s.address, s.address6].filter(Boolean).map(ip.networkCidr);
    return [...new Set(wgLib.parseConfig(text).peers
      .flatMap((p) => wgLib.splitList(p.allowedips))
      .map(ip.canonicalCidr)
      .filter((c) => c && c !== '0.0.0.0/0' && !subnets.some((n) => ip.cidrContains(n, c))))];
  }

  /** Per-client firewall rules take effect at once, without restarting the interface. */
  async function syncClientFirewall(s, clients) {
    if (!controller.syncFirewall) return;
    await controller.syncFirewall(s.iface, wgLib.clientChainRules(s, clients));
  }

  async function checkHostSubnetOverlap(address, field = 'address') {
    const v = String(address || '').trim();
    if (!v || !controller.detectHostSubnets) return;
    const hostSubnets = await controller.detectHostSubnets().catch(() => []);
    const hit = hostSubnets.find((net) => ip.cidrsOverlap(net, v));
    if (hit) bad(field, `This subnet overlaps the host uplink network (${hit}). Choose a different subnet to avoid breaking VPS/SSH connectivity.`);
  }

  function assertSafeServerConfig(s, text) {
    const parsed = wgLib.parseConfig(text);
    const hasDefaultPeer = parsed.peers.some((p) => wgLib.hasDefaultRouteAllowedIp(p.allowedips));
    const tableVal = String(parsed.interface.table || '').trim().toLowerCase();
    if (hasDefaultPeer && tableVal !== 'off') {
      throw new HttpError(409, `Refusing to apply ${s.iface}: peer AllowedIPs includes a default route without Table = off, which would hijack the VPS default route and break SSH.`);
    }
  }

  async function applyOne(s, restart) {
    const st = stateOf(s.id);
    const clients = store.listClients(s.id);
    const text = wgLib.renderServerConfig(s, clients, { others: otherNames(s) });
    assertSafeServerConfig(s, text);
    // Hooks only run on start: when they change (an internet exit with client isolation), restart
    const hooksChanged = wgLib.hookSignature(controller.readConfig(s.iface)) !== wgLib.hookSignature(text);
    try {
      if (restart || hooksChanged || !controller.isUp(s.iface)) {
        // Tear down with the config that is still on disk, so its own PostDown
        // removes exactly the rules its PostUp added. Then write the new one.
        await controller.stop(s.iface);
        await controller.writeConfig(s.iface, text);
        await controller.start(s.iface, s);
        await syncClientFirewall(s, clients);
      } else {
        const before = routedNetworksFromConfig(controller.readConfig(s.iface), s);
        await controller.writeConfig(s.iface, text);
        await controller.sync(s.iface);
        const after = routedNetworks(clients);
        await controller.syncRoutes(s.iface, s, { add: after, remove: before.filter((c) => !after.includes(c)) });
        await syncClientFirewall(s, clients);
      }
      for (const hook of afterApplyHooks) await hook(s);
      st.lastError = null;
      st.lastAppliedAt = Date.now();
    } catch (err) {
      st.lastError = err.message;
      log.error(`Applying ${s.iface} failed: ${err.message}`);
      throw err;
    }
  }

  /** Write configs and apply them. Without ifaceId every interface is applied. */
  function apply({ ifaceId = null, restart = false } = {}) {
    return serial(async () => {
      const list = ifaceId ? [mustIface(ifaceId)] : ifaces();
      let firstError = null;
      for (const s of list) {
        try { await applyOne(s, restart); } catch (err) { firstError = firstError || err; }
      }
      if (firstError) throw firstError;
    });
  }

  async function newInterfaceSettings(p = {}) {
    const keys = wgLib.generateKeyPair();
    return {
      host: p.host || '',
      port: p.port,
      address: p.address,
      address6: p.address6 || '',
      dns: p.dns ?? '1.1.1.1, 1.0.0.1',
      mtu: p.mtu || null,
      keepalive: p.keepalive ?? 25,
      allowedIps: p.allowedIps || '0.0.0.0/0, ::/0',
      wanIface: p.wanIface || (await controller.detectWanIface()) || 'eth0',
      preUp: '',
      preDown: '',
      postUp: '',
      postDown: '',
      table: '',
      fwMark: '',
      clientIsolation: false,
      privateKey: keys.privateKey,
      publicKey: keys.publicKey,
    };
  }

  async function init() {
    let list = ifaces();
    const firstRun = !list.length;
    if (firstRun) {
      const d = config.defaults;
      const s = await newInterfaceSettings(d);
      const id = store.insertInterface(d.iface, s);
      store.addEvent('server', `WireGuard interface ${d.iface} created`);
      log.info(`Initialised WireGuard interface ${d.iface} (${s.address}, port ${s.port})`);
      const existing = controller.readConfig(d.iface);
      if (existing && !existing.startsWith('# Managed by WireGuard UI')) {
        const backup = await controller.backupConfig(d.iface);
        log.warn(`Existing ${d.iface}.conf was backed up to ${backup}`);
        if (config.importExisting) {
          try {
            const r = importConfig(id, existing, { replaceServer: true }, 'installer');
            log.info(`Imported ${r.imported} peers from the existing ${d.iface}.conf (${r.skipped.length} skipped)`);
          } catch (err) {
            log.error(`Could not import the existing ${d.iface}.conf: ${err.message}`);
          }
        }
      }
      list = ifaces();
    }
    for (const s of list) {
      try {
        // On the very first run an interface with this name may belong to something
        // else; a full restart guarantees our address and NAT rules are in place.
        await apply({ ifaceId: s.id, restart: firstRun || !controller.isUp(s.iface) });
      } catch (err) {
        log.error(`WireGuard interface ${s.iface} could not be started: ${err.message}`);
      }
    }
  }

  function status() {
    return ifaces().map((s) => {
      const st = stateOf(s.id);
      return {
        id: s.id,
        name: s.iface,
        up: controller.isUp(s.iface),
        lastError: st.lastError,
        lastAppliedAt: st.lastAppliedAt,
        host: s.host,
        port: s.port,
        address: s.address,
        address6: s.address6,
        publicKey: s.publicKey,
        clients: store.listClients(s.id).length,
      };
    });
  }

  // ------------------------------------------------------------- interfaces
  function publicSettings(id) {
    const { privateKey, ...rest } = mustIface(id);
    const fw = wgLib.firewallRules(rest, otherNames(rest), undefined, { exitInternal: wgLib.exitInternalNets(rest, store.listClients(id)) });
    return {
      ...rest,
      network: ip.networkCidr(rest.address),
      network6: rest.address6 ? ip.networkCidr(rest.address6) : '',
      defaultPostUp: fw.up,
      defaultPostDown: fw.down,
      clients: store.listClients(id).length,
    };
  }

  /** Validate `input` on top of `current` and return the new settings object. */
  function validateSettings(input, current, { others: otherList = null, skipClientChecks = false } = {}) {
    const next = { ...current };
    const others = otherList || ifaces().filter((s) => s.id !== current.id);

    if ('host' in input) {
      const h = String(input.host || '').trim();
      if (h && !/^[a-zA-Z0-9.:\-[\]]{1,253}$/.test(h)) bad('host', 'Endpoint must be a hostname or IP address');
      next.host = h;
    }
    if ('port' in input) {
      const p = Number(input.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) bad('port', 'Port must be between 1 and 65535');
      const clash = others.find((s) => s.port === p);
      if (clash) bad('port', `Port ${p} is already used by ${clash.iface}`);
      next.port = p;
    }
    if ('address' in input) {
      const v = String(input.address || '').trim();
      const c = ip.parseCidr(v);
      if (!c || c.version !== 4 || c.prefix < 8 || c.prefix > 30) bad('address', 'Address must be an IPv4 CIDR such as 10.8.0.1/24');
      const clash = others.find((s) => ip.cidrsOverlap(s.address, v));
      if (clash) bad('address', `This subnet overlaps ${clash.iface} (${clash.address})`);
      next.address = v;
    }
    if ('address6' in input) {
      const v = String(input.address6 || '').trim();
      if (v) {
        const c = ip.parseCidr(v);
        if (!c || c.version !== 6 || c.prefix < 48 || c.prefix > 120) bad('address6', 'IPv6 address must be a CIDR such as fd42:42:42::1/64');
        const clash = others.find((s) => s.address6 && ip.cidrsOverlap(s.address6, v));
        if (clash) bad('address6', `This subnet overlaps ${clash.iface} (${clash.address6})`);
      }
      next.address6 = v;
    }
    for (const field of ['address', 'address6']) {
      if (skipClientChecks || !(field in input) || !next[field] || next[field] === current[field]) continue;
      const hit = store.listClients().find((cl) => wgLib.splitList(cl.routed_ips).some((r) => ip.cidrsOverlap(r, next[field])));
      if (hit) bad(field, `This subnet overlaps a network routed to "${hit.name}"`);
    }
    if ('dns' in input) {
      const v = ip.normalizeDnsList(input.dns);
      if (v === null) bad('dns', 'DNS must be a comma separated list of IP addresses');
      next.dns = v;
    }
    if ('mtu' in input) {
      const v = input.mtu === '' || input.mtu === null || input.mtu === undefined ? null : Number(input.mtu);
      if (v !== null && (!Number.isInteger(v) || v < 1280 || v > 9000)) bad('mtu', 'MTU must be between 1280 and 9000 (or empty for automatic)');
      next.mtu = v;
    }
    if ('keepalive' in input) {
      const v = Number(input.keepalive || 0);
      if (!Number.isInteger(v) || v < 0 || v > 3600) bad('keepalive', 'Keepalive must be between 0 and 3600 seconds');
      next.keepalive = v;
    }
    if ('allowedIps' in input) {
      const v = ip.normalizeCidrList(input.allowedIps);
      if (!v) bad('allowedIps', 'Allowed IPs must be a comma separated list of CIDRs');
      next.allowedIps = v;
    }
    if ('wanIface' in input) {
      const v = String(input.wanIface || '').trim();
      if (!/^[a-zA-Z0-9_.-]{1,15}$/.test(v)) bad('wanIface', 'Invalid network interface name');
      next.wanIface = v;
    }
    for (const k of HOOK_FIELDS) {
      if (k in input) {
        const v = String(input[k] || '').replace(/[\r\n]+/g, ' ').trim();
        if (v.length > 4000) bad(k, 'Command is too long');
        if (v.includes('#')) bad(k, 'wg-quick treats "#" as the start of a comment, so the command would be cut off');
        next[k] = v;
      }
    }
    if ('table' in input) {
      const v = String(input.table ?? '').trim();
      if (v && !/^(off|auto|\d{1,10}|[a-zA-Z_][a-zA-Z0-9_-]{0,31})$/.test(v)) bad('table', 'Table must be off, auto, a number or a table name');
      next.table = v;
    }
    if ('fwMark' in input) {
      const v = String(input.fwMark ?? '').trim();
      if (v && !/^(off|0x[0-9a-fA-F]{1,8}|\d{1,10})$/.test(v)) bad('fwMark', 'FwMark must be off, a number or a hex value like 0xca6c');
      next.fwMark = v;
    }
    if ('clientIsolation' in input) next.clientIsolation = !!input.clientIsolation;
    if ('crossInterface' in input) next.crossInterface = !!input.crossInterface;
    return next;
  }

  function updateSettings(id, input, actor) {
    const s = mustIface(id);
    const next = validateSettings(input, s);
    const hasDefaultPeer = store.listClients(s.id)
      .some((c) => !wgLib.isCutOff(c) && wgLib.hasDefaultRouteAllowedIp(wgLib.peerAllowedIps(c)));
    if ((wgLib.isHoneyInterfaceName(s.iface) || hasDefaultPeer) && String(next.table || '').trim().toLowerCase() !== 'off') {
      if ('table' in input) {
        bad('table', 'Table must be "off" for Honey tunnels or interfaces routing 0.0.0.0/0 to prevent wg-quick from hijacking the VPS default route and breaking SSH');
      }
      next.table = 'off';
    }
    const changed = Object.keys(next).filter((k) => next[k] !== s[k]);
    if (!changed.length) return { changed: [], restart: false };
    const restart = changed.some((k) => RESTART_FIELDS.includes(k));
    store.tx(() => {
      if (next.address !== s.address || next.address6 !== s.address6) renumberClients(s, next);
      store.saveInterface(s.id, next);
    });
    store.addEvent('settings', `${s.iface} settings changed: ${changed.join(', ')}`, { actor });
    return { changed, restart };
  }

  async function createInterface(input, actor) {
    const name = String(input.name || '').trim();
    if (!IFACE_NAME.test(name)) bad('name', 'Name must be 1-15 letters, digits, "_", "." or "-" (e.g. wg1)');
    if (ifaces().some((s) => s.iface === name)) bad('name', `${name} already exists`);
    if (controller.isUp(name)) bad('name', `A network interface named ${name} already exists on this server`);
    const existing = controller.readConfig(name);
    if (existing && !existing.startsWith('# Managed by WireGuard UI')) bad('name', `/etc/wireguard/${name}.conf already exists and is not managed here`);
    const isHoney = wgLib.isHoneyInterfaceName(name);
    if (isHoney && 'table' in input && String(input.table ?? '').trim() && String(input.table).trim().toLowerCase() !== 'off') {
      bad('table', 'Honey tunnels must use Table = off so wg-quick never changes the VPS main routing table');
    }
    const first = ifaces()[0];
    const base = await newInterfaceSettings({
      host: first?.host,
      dns: first?.dns,
      wanIface: first?.wanIface,
      mtu: isHoney ? 1420 : null,
    });
    if (isHoney) base.table = 'off';
    const mergedInput = { port: input.port, address: input.address, ...input };
    if (isHoney && !String(mergedInput.table ?? '').trim()) mergedInput.table = 'off';
    if (isHoney && !String(mergedInput.allowedIps ?? '').trim()) {
      const m = /^wg-honey-r(\d+)$/i.exec(name);
      const serverIp = ip.stripPrefix(String(mergedInput.address || '').trim());
      if (m && serverIp) {
        const n = Number(m[1]);
        const octet = n <= 85 ? 170 + n : n;
        mergedInput.allowedIps = `${serverIp}/32, 172.30.${octet}.0/24`;
      }
    }
    const s = validateSettings(mergedInput, { ...base, id: 0 });
    await checkHostSubnetOverlap(s.address, 'address');
    const id = store.insertInterface(name, s);
    store.addEvent('server', `WireGuard interface ${name} created (${s.address}, port ${s.port})`, { actor });
    return publicSettings(id);
  }

  async function deleteInterface(id, actor) {
    const s = mustIface(id);
    if (ifaces().length === 1) throw new HttpError(409, 'At least one interface is required.');
    const count = store.listClients(s.id).length;
    if (count) throw new HttpError(409, `${s.iface} still has ${count} client${count === 1 ? '' : 's'}. Delete them first.`);
    await queue;
    await controller.remove(s.iface);
    store.deleteInterface(s.id);
    state.delete(s.id);
    store.addEvent('server', `WireGuard interface ${s.iface} deleted`, { actor });
  }

  function rotateServerKeys(id, actor) {
    const s = mustIface(id);
    const keys = wgLib.generateKeyPair();
    store.saveInterface(s.id, { ...s, privateKey: keys.privateKey, publicKey: keys.publicKey });
    store.addEvent('server', `Server keys of ${s.iface} rotated. Every device must import its new config`, { actor });
    return publicSettings(s.id);
  }

  function renumberClients(prev, next) {
    const clients = store.listClients(prev.id);
    const used = new Set();
    const pending = [];
    for (const c of clients) {
      const idx = ip.ipv4Index(prev.address, c.address);
      let addr4 = idx > 0 ? ip.ipv4AtIndex(next.address, idx) : null;
      if (addr4 && (used.has(addr4) || addr4 === ip.stripPrefix(next.address))) addr4 = null;
      if (addr4) used.add(addr4);
      pending.push({ c, addr4 });
    }
    for (const p of pending) {
      if (!p.addr4) {
        p.addr4 = ip.allocateIPv4(next.address, [...used]).ip;
        used.add(p.addr4);
      }
      const idx = ip.ipv4Index(next.address, p.addr4);
      const addr6 = next.address6 ? ip.ipv6AtIndex(next.address6, idx) : null;
      store.updateClient(p.c.id, { address: `${p.addr4}/32`, address6: addr6 ? `${addr6}/128` : null });
    }
  }

  // ---------------------------------------------------------------- clients
  function checkPublicKey(pk, exceptClientId = null) {
    if (!wgLib.isValidKey(pk)) bad('publicKey', 'Not a valid WireGuard public key (44 characters ending in "=")');
    if (ifaces().some((s) => s.publicKey === pk)) bad('publicKey', 'That is the server\'s public key, not the device\'s');
    if (store.listClients().some((c) => c.public_key === pk && c.id !== exceptClientId)) bad('publicKey', 'Another client already uses this public key');
  }

  function checkRoutedNetworks(list, exceptClientId) {
    for (const cidr of list) {
      const c = ip.parseCidr(cidr);
      if (c.prefix === 0) bad('routedIps', 'Routing the whole internet (/0) through a client is not supported');
      const iface = ifaces().find((s) => [s.address, s.address6].filter(Boolean).some((a) => ip.cidrsOverlap(a, cidr)));
      if (iface) bad('routedIps', `${cidr} overlaps the VPN subnet of ${iface.iface}`);
      const other = store.listClients().find((cl) => cl.id !== exceptClientId
        && wgLib.splitList(cl.routed_ips).some((r) => ip.cidrsOverlap(r, cidr)));
      if (other) bad('routedIps', `${cidr} is already routed to "${other.name}"`);
    }
  }

  const blank = (v) => v === '' || v === null || v === undefined;

  function parseClientInput(input, existing, s) {
    const out = {};
    if ('name' in input || !existing) {
      const name = String(input.name || '').trim();
      if (!name || name.length > 64) bad('name', 'Name is required (max 64 characters)');
      out.name = name;
    }
    if ('note' in input) out.note = String(input.note || '').slice(0, 500);
    if ('enabled' in input) out.enabled = input.enabled ? 1 : 0;
    if ('monitor' in input) out.monitor = input.monitor ? 1 : 0;
    if ('groupId' in input) {
      if (blank(input.groupId)) out.group_id = null;
      else {
        const g = store.getGroup(input.groupId);
        if (!g) bad('groupId', 'That group no longer exists');
        out.group_id = g.id;
      }
    }

    if ('address' in input && input.address) {
      const a = ip.stripPrefix(String(input.address).trim());
      const idx = ip.ipv4Index(s.address, a);
      if (idx < 0 || a === ip.stripPrefix(s.address)) bad('address', `Address must be inside ${ip.networkCidr(s.address)} and not the server address`);
      const taken = store.listClients(s.id).some((c) => ip.stripPrefix(c.address) === a && (!existing || c.id !== existing.id));
      if (taken) bad('address', 'This address is already used by another client');
      out.address = `${a}/32`;
      out.address6 = s.address6 ? `${ip.ipv6AtIndex(s.address6, idx)}/128` : null;
    }
    if ('allowedIps' in input) {
      const v = String(input.allowedIps || '').trim();
      if (v) {
        const n = ip.normalizeCidrList(v);
        if (!n) bad('allowedIps', 'Allowed IPs must be a comma separated list of CIDRs');
        out.allowed_ips = n;
      } else out.allowed_ips = null;
    }
    if ('routedIps' in input) {
      const v = String(input.routedIps || '').trim();
      if (v) {
        if (!ip.normalizeCidrList(v)) bad('routedIps', 'Routed networks must be a comma separated list of CIDRs, e.g. 192.168.1.0/24');
        const list = [...new Set(wgLib.splitList(v).map(ip.canonicalCidr))];
        checkRoutedNetworks(list, existing && existing.id);
        out.routed_ips = list.join(', ');
      } else out.routed_ips = null;
    }
    if ('firewall' in input) {
      try {
        out.firewall = normalizeFirewallRules(input.firewall);
      } catch (err) {
        bad('firewall', err.message);
      }
    }
    if ('dns' in input) {
      const v = String(input.dns || '').trim();
      if (v) {
        const n = ip.normalizeDnsList(v);
        if (n === null) bad('dns', 'DNS must be a comma separated list of IP addresses');
        out.dns = n;
      } else out.dns = null;
    }
    if ('keepalive' in input) {
      if (blank(input.keepalive)) out.keepalive = null;
      else {
        const v = Number(input.keepalive);
        if (!Number.isInteger(v) || v < 0 || v > 3600) bad('keepalive', 'Keepalive must be between 0 and 3600 seconds');
        out.keepalive = v;
      }
    }
    if ('mtu' in input) {
      if (blank(input.mtu)) out.mtu = null;
      else {
        const v = Number(input.mtu);
        if (!Number.isInteger(v) || v < 1280 || v > 9000) bad('mtu', 'MTU must be between 1280 and 9000');
        out.mtu = v;
      }
    }
    if ('peerEndpoint' in input) {
      const v = String(input.peerEndpoint || '').trim();
      if (v) {
        const m = /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+):(\d{1,5})$/.exec(v);
        if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) bad('peerEndpoint', 'Endpoint must look like 203.0.113.5:51820, host.example.com:51820 or [2001:db8::5]:51820');
        out.peer_endpoint = v;
      } else out.peer_endpoint = null;
    }
    if ('peerKeepalive' in input) {
      if (blank(input.peerKeepalive) || Number(input.peerKeepalive) === 0) out.peer_keepalive = null;
      else {
        const v = Number(input.peerKeepalive);
        if (!Number.isInteger(v) || v < 1 || v > 3600) bad('peerKeepalive', 'Keepalive must be between 1 and 3600 seconds');
        out.peer_keepalive = v;
      }
    }
    if ('publicKey' in input && String(input.publicKey || '').trim()) {
      const pk = String(input.publicKey).trim();
      if (!existing || existing.public_key !== pk) {
        checkPublicKey(pk, existing && existing.id);
        // The device keeps its own private key from now on
        Object.assign(out, { public_key: pk, private_key: '', wg_rx_seen: 0, wg_tx_seen: 0 });
      }
    }
    if (existing && 'presharedKey' in input) {
      if (input.presharedKey && !existing.preshared_key) out.preshared_key = wgLib.generatePresharedKey();
      if (!input.presharedKey && existing.preshared_key) out.preshared_key = null;
    }
    if ('expiresAt' in input) {
      if (!input.expiresAt) out.expires_at = null;
      else {
        const t = typeof input.expiresAt === 'number' ? input.expiresAt : Date.parse(input.expiresAt);
        if (!Number.isFinite(t)) bad('expiresAt', 'Invalid expiry date');
        out.expires_at = t;
      }
    }
    if ('quotaBytes' in input) {
      if (!input.quotaBytes) out.quota_bytes = null;
      else {
        const v = Math.round(Number(input.quotaBytes));
        if (!Number.isFinite(v) || v <= 0) bad('quotaBytes', 'Data limit must be a positive number');
        out.quota_bytes = v;
      }
    }
    if ('quotaPeriod' in input) {
      const v = input.quotaPeriod === 'monthly' ? 'monthly' : 'none';
      out.quota_period = v;
      if (!existing || existing.quota_period !== v) out.quota_period_start = Date.now();
    }
    // Internet exit: { for: 'all' | ['g:1', 'c:7', …], fallback: true | false }, or null for none
    if ('exit' in input) {
      const e = input.exit;
      if (!e) out.exit_for = null;
      else {
        if (typeof e !== 'object') bad('exit', 'Invalid internet exit settings');
        let who;
        if (e.for === 'all') who = { all: true, groups: new Set(), clients: new Set() };
        else {
          if (!Array.isArray(e.for) || e.for.length > 1000) bad('exit', 'Choose who uses the internet exit');
          who = exitLib.parseExitFor(e.for.map(String).join(','));
          // Keep only groups that exist and other clients of the same network
          const groupIds = new Set(store.listGroups().map((g) => g.id));
          const clientIds = new Set(store.listClients(s.id).map((c) => c.id));
          for (const id of who.groups) if (!groupIds.has(id)) who.groups.delete(id);
          for (const id of who.clients) if (!clientIds.has(id) || (existing && id === existing.id)) who.clients.delete(id);
        }
        out.exit_for = exitLib.formatExitFor(who);
        out.exit_fallback = e.fallback === false ? 0 : 1;
      }
    }
    return out;
  }

  /** Rules for a client as it will be saved (an internet exit: one per network, no data limit). */
  function checkExit(merged, s) {
    if (!exitLib.isExit(merged)) return;
    const other = store.listClients(s.id).find((c) => exitLib.isExit(c) && c.id !== merged.id);
    if (other) bad('exit', `"${other.name}" is already the internet exit of ${s.iface}. A network has one internet exit.`);
    if (merged.quota_bytes) bad('exit', 'An internet exit carries the traffic of other devices, so it cannot have a data limit');
  }

  function createClient(input, actor) {
    const list = ifaces();
    const s = input.interfaceId ? mustIface(input.interfaceId) : list[0];
    if (!s) throw new HttpError(409, 'Create a WireGuard interface first');
    const fields = parseClientInput(input, null, s);
    checkExit({ id: null, ...fields }, s);
    if (!fields.public_key) {
      const keys = wgLib.generateKeyPair();
      fields.private_key = keys.privateKey;
      fields.public_key = keys.publicKey;
    }
    if (!fields.address) {
      const { ip: addr, index } = ip.allocateIPv4(s.address, store.listClients(s.id).map((c) => c.address));
      fields.address = `${addr}/32`;
      fields.address6 = s.address6 ? `${ip.ipv6AtIndex(s.address6, index)}/128` : null;
    }
    const isHoneyFirstRouter = wgLib.isHoneyInterfaceName(s.iface)
      && !store.listClients(s.id).some((c) => c.enabled && (c.honey_default_route || wgLib.hasDefaultRouteAllowedIp(wgLib.peerAllowedIps(c))));
    const id = store.insertClient({
      interface_id: s.id,
      enabled: 1,
      quota_period: 'none',
      ...fields,
      ...(isHoneyFirstRouter ? { honey_default_route: 1 } : {}),
      preshared_key: input.presharedKey === false ? null : wgLib.generatePresharedKey(),
      quota_period_start: Date.now(),
    });
    const how = fields.private_key ? '' : ', device-held key';
    store.addEvent('client.create', `Client "${fields.name}" created on ${s.iface} (${fields.address}${how})`, { clientId: id, actor });
    return store.getClient(id);
  }

  function updateClient(id, input, actor) {
    const c = mustGetClient(id);
    const s = mustIface(c.interface_id);
    const fields = parseClientInput(input, c, s);
    checkExit({ ...c, ...fields }, s);
    if ('enabled' in fields) fields.disabled_reason = fields.enabled ? null : 'manual';
    // Raising/removing a limit re-enables a client that was disabled because of it
    if (!c.enabled && !('enabled' in fields)) {
      const quotaBytes = 'quota_bytes' in fields ? fields.quota_bytes : c.quota_bytes;
      const expiresAt = 'expires_at' in fields ? fields.expires_at : c.expires_at;
      const quotaOk = quotaBytes === null || quotaBytes > c.quota_used;
      const expiryOk = expiresAt === null || expiresAt > Date.now();
      if ((c.disabled_reason === 'quota' && quotaOk) || (c.disabled_reason === 'expired' && expiryOk)) {
        fields.enabled = 1;
        fields.disabled_reason = null;
      }
    }
    const changed = Object.keys(fields).filter((k) => k in FIELD_LABELS && fields[k] !== c[k]);
    if (!changed.length) return c;
    store.updateClient(c.id, fields);
    if ('public_key' in fields) store.deleteShareLinks(c.id);
    store.addEvent('client.update', `Client "${fields.name || c.name}" updated: ${changed.map((k) => FIELD_LABELS[k]).join(', ')}`, { clientId: c.id, actor });
    return store.getClient(c.id);
  }

  function setEnabled(id, enabled, actor, reason = 'manual') {
    const c = mustGetClient(id);
    if (enabled && actor !== 'system') {
      if (c.quota_bytes && c.quota_used >= c.quota_bytes) {
        throw new HttpError(409, `"${c.name}" has used its data limit. Reset its usage or raise the limit to enable it.`);
      }
      if (c.expires_at && c.expires_at <= Date.now()) {
        throw new HttpError(409, `"${c.name}" has expired. Set a later expiry date to enable it.`);
      }
    }
    store.updateClient(c.id, { enabled: enabled ? 1 : 0, disabled_reason: enabled ? null : reason });
    if (!enabled) store.deleteShareLinks(c.id);
    store.addEvent(enabled ? 'client.enable' : 'client.disable', `Client "${c.name}" ${enabled ? 'enabled' : 'disabled'}${!enabled && reason !== 'manual' ? ` (${reason})` : ''}`, { clientId: c.id, actor });
    return store.getClient(c.id);
  }

  function deleteClient(id, actor) {
    const c = mustGetClient(id);
    store.deleteClient(c.id);
    store.addEvent('client.delete', `Client "${c.name}" deleted (${c.address})`, { clientId: c.id, actor });
    return c;
  }

  /** New key pair generated on the server (also switches a device-key client to server keys). */
  function rotateKeys(id, actor) {
    const c = mustGetClient(id);
    const keys = wgLib.generateKeyPair();
    store.updateClient(c.id, {
      private_key: keys.privateKey,
      public_key: keys.publicKey,
      preshared_key: c.preshared_key ? wgLib.generatePresharedKey() : null,
      wg_rx_seen: 0,
      wg_tx_seen: 0,
    });
    store.deleteShareLinks(c.id);
    const msg = c.private_key
      ? `Keys rotated for "${c.name}". The old config no longer works`
      : `Keys for "${c.name}" are now generated on the server. The device needs the new config`;
    store.addEvent('client.keys', msg, { clientId: c.id, actor });
    return store.getClient(c.id);
  }

  function resetUsage(id, actor) {
    const c = mustGetClient(id);
    const fields = { quota_used: 0, quota_period_start: Date.now() };
    if (!c.enabled && c.disabled_reason === 'quota') Object.assign(fields, { enabled: 1, disabled_reason: null });
    store.updateClient(c.id, fields);
    store.addEvent('client.quota', `Data usage reset for "${c.name}"`, { clientId: c.id, actor });
    return store.getClient(c.id);
  }

  function clientConfig(id) {
    const c = mustGetClient(id);
    const s = mustIface(c.interface_id);
    let exit = null;
    if (exitLib.isExit(c)) {
      const nets = exitLib.exitReturnNetworks(s, c, store.listClients(s.id));
      const hooks = exitLib.exitHooks(nets);
      exit = { allowed: nets, postUp: hooks.up, postDown: hooks.down };
    }
    return { client: c, deviceKey: !c.private_key, text: wgLib.renderClientConfig(s, c, { exit }) };
  }

  /** Each interface's internet exit and the clients that use it (for the API). */
  function exitPlans() {
    const all = store.listClients();
    return ifaces().map((s) => ({ s, plan: exitLib.exitPlan(s, all) })).filter((x) => x.plan);
  }

  function mustGetClient(id) {
    const c = store.getClient(id);
    if (!c) throw new HttpError(404, 'Client not found');
    return c;
  }

  /**
   * Apply one action to many clients. Returns what changed so the caller can
   * re-apply only the affected interfaces. Clients that can't be changed are skipped.
   */
  function bulk(ids, action, { groupId = null } = {}, actor = null) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number))].map((id) => store.getClient(id)).filter(Boolean);
    if (!list.length) throw new HttpError(400, 'Select at least one client');
    const done = [];
    const skipped = [];
    const ifaceIds = new Set();
    let group = null;
    if (action === 'group' && !blank(groupId)) {
      group = store.getGroup(groupId);
      if (!group) bad('groupId', 'That group no longer exists');
    }
    store.tx(() => {
      for (const c of list) {
        try {
          if (action === 'enable') { if (!c.enabled) setEnabled(c.id, true, actor); }
          else if (action === 'disable') { if (c.enabled) setEnabled(c.id, false, actor); }
          else if (action === 'delete') deleteClient(c.id, actor);
          else if (action === 'group') store.updateClient(c.id, { group_id: group ? group.id : null });
          else throw new HttpError(400, 'Unknown action');
          done.push(c.id);
          ifaceIds.add(c.interface_id);
        } catch (err) {
          if (err.status === 400 && err.message === 'Unknown action') throw err;
          skipped.push({ id: c.id, name: c.name, reason: err.message });
        }
      }
    });
    if (action === 'group' && done.length) {
      store.addEvent('group', `${done.length} client${done.length === 1 ? '' : 's'} moved to ${group ? `"${group.name}"` : 'no group'}`, { actor });
    }
    // Group changes don't touch WireGuard
    return { done: done.length, skipped, ifaceIds: action === 'group' ? [] : [...ifaceIds] };
  }

  // ----------------------------------------------------------------- groups
  function parseGroupInput(input, existing) {
    const name = String(input.name ?? existing?.name ?? '').trim();
    if (!name || name.length > 48) bad('name', 'Group name is required (max 48 characters)');
    const dup = store.getGroupByName(name);
    if (dup && (!existing || dup.id !== existing.id)) bad('name', 'A group with this name already exists');
    const kind = GROUP_KINDS.includes(input.kind) ? input.kind : (existing?.kind || 'other');
    const color = GROUP_COLORS.includes(input.color)
      ? input.color
      : LEGACY_GROUP_COLORS[input.color] || (existing?.color || GROUP_COLORS[store.listGroups().length % GROUP_COLORS.length]);
    const description = String(input.description ?? existing?.description ?? '').trim().slice(0, 200);
    return { name, kind, color, description };
  }

  function mustGetGroup(id) {
    const g = store.getGroup(id);
    if (!g) throw new HttpError(404, 'Group not found');
    return g;
  }

  function createGroup(input, actor) {
    const g = parseGroupInput(input, null);
    const id = store.insertGroup(g);
    store.addEvent('group', `Group "${g.name}" created`, { actor });
    return store.getGroup(id);
  }

  function updateGroup(id, input, actor) {
    const cur = mustGetGroup(id);
    const g = parseGroupInput(input, cur);
    store.updateGroup(cur.id, g);
    store.addEvent('group', `Group "${g.name}" updated`, { actor });
    return store.getGroup(cur.id);
  }

  function deleteGroup(id, actor) {
    const g = mustGetGroup(id);
    const count = store.listClients().filter((c) => c.group_id === g.id).length;
    store.deleteGroup(g.id);
    store.addEvent('group', `Group "${g.name}" deleted${count ? ` (${count} clients are now ungrouped)` : ''}`, { actor });
    return { ungrouped: count };
  }

  // ----------------------------------------------------------------- import
  /**
   * Import an existing wg-quick server config into an interface.
   * Peers become clients that keep their own private keys, so devices keep working unchanged.
   * With replaceServer the interface also takes over the config's private key, port and addresses.
   */
  function importConfig(ifaceId, text, { replaceServer = false } = {}, actor = null) {
    const s = mustIface(ifaceId);
    const parsed = wgLib.parseConfig(text);
    const itf = parsed.interface;
    if (!parsed.peers.length && !itf.privatekey) throw new HttpError(400, 'No [Interface] or [Peer] section found in this file');

    let next = s;
    if (replaceServer) {
      const input = {};
      if (itf.listenport) input.port = itf.listenport;
      const addrs = wgLib.splitList(itf.address);
      const v4 = addrs.find((a) => ip.parseCidr(a)?.version === 4);
      const v6 = addrs.find((a) => ip.parseCidr(a)?.version === 6);
      if (v4) input.address = v4;
      if (v6) input.address6 = v6;
      if (itf.mtu) input.mtu = itf.mtu;
      if (itf.table) input.table = itf.table;
      if (itf.fwmark) input.fwMark = itf.fwmark;
      next = validateSettings(input, s);
      if (itf.privatekey) {
        if (!wgLib.isValidKey(itf.privatekey)) throw new HttpError(400, 'The [Interface] PrivateKey is not a valid WireGuard key');
        next.privateKey = itf.privatekey;
        next.publicKey = wgLib.publicKeyFromPrivate(itf.privatekey);
      }
    }

    const subnet4 = ip.networkCidr(next.address);
    const subnet6 = next.address6 ? ip.networkCidr(next.address6) : null;
    const knownKeys = new Set(store.listClients().map((c) => c.public_key));
    const imported = [];
    const skipped = [];

    store.tx(() => {
      if (replaceServer) {
        if (next.address !== s.address || next.address6 !== s.address6) renumberClients(s, next);
        store.saveInterface(s.id, next);
      }
      const used = new Set(store.listClients(s.id).map((c) => ip.stripPrefix(c.address)));
      used.add(ip.stripPrefix(next.address));
      parsed.peers.forEach((p, i) => {
        const name = (p.name || `Imported peer ${i + 1}`).slice(0, 64);
        const pk = String(p.publickey || '').trim();
        if (!wgLib.isValidKey(pk)) return skipped.push({ name, reason: 'missing or invalid PublicKey' });
        if (ifaces().some((x) => x.publicKey === pk) || pk === next.publicKey) return skipped.push({ name, reason: 'its public key is a server key' });
        if (knownKeys.has(pk)) return skipped.push({ name, reason: 'already exists' });
        const entries = wgLib.splitList(p.allowedips);
        const own4 = entries.find((e) => { const c = ip.parseCidr(e); return c && c.version === 4 && c.prefix === 32 && ip.cidrContains(subnet4, e); });
        const own6 = subnet6 && entries.find((e) => { const c = ip.parseCidr(e); return c && c.version === 6 && c.prefix === 128 && ip.cidrContains(subnet6, e); });
        if (!own4) return skipped.push({ name, reason: `no /32 address inside ${subnet4}` });
        if (used.has(ip.stripPrefix(own4))) return skipped.push({ name, reason: `address ${ip.stripPrefix(own4)} is already used` });
        const routed = entries
          .filter((e) => e !== own4 && e !== own6)
          .map(ip.canonicalCidr)
          .filter((e) => e && !ip.cidrContains(subnet4, e) && !(subnet6 && ip.cidrContains(subnet6, e)) && ip.parseCidr(e).prefix > 0);
        try {
          checkRoutedNetworks(routed, null);
        } catch (err) {
          return skipped.push({ name, reason: err.message });
        }
        const endpoint = /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+):\d{1,5}$/.test(p.endpoint || '') ? p.endpoint : null;
        const id = store.insertClient({
          interface_id: s.id,
          name,
          note: 'Imported from an existing WireGuard config',
          enabled: 1,
          private_key: '',
          public_key: pk,
          preshared_key: wgLib.isValidKey(p.presharedkey || '') ? p.presharedkey : null,
          address: own4,
          address6: own6 || null,
          routed_ips: routed.length ? routed.join(', ') : null,
          peer_endpoint: endpoint,
          peer_keepalive: Number(p.persistentkeepalive) > 0 ? Math.min(3600, Number(p.persistentkeepalive)) : null,
          quota_period: 'none',
          quota_period_start: Date.now(),
        });
        knownKeys.add(pk);
        used.add(ip.stripPrefix(own4));
        imported.push({ id, name });
      });
    });
    store.addEvent('backup.restore', `Imported ${imported.length} peers into ${s.iface}${replaceServer ? ' (server key and addresses taken over)' : ''}`, { actor });
    return { imported: imported.length, clients: imported, skipped, serverReplaced: replaceServer, restart: replaceServer };
  }

  // ---------------------------------------------------------- backup/restore
  const groupNames = () => new Map(store.listGroups().map((g) => [g.id, g.name]));
  /** An exit names its groups and clients (ids change on restore). */
  const exitBackup = (c, names, keyOf) => {
    const who = exitLib.parseExitFor(c.exit_for);
    if (!who) return null;
    return {
      for: who.all ? 'all' : [
        ...[...who.groups].map((id) => ({ group: names.get(id) })).filter((x) => x.group),
        ...[...who.clients].map((id) => ({ client: keyOf.get(id) })).filter((x) => x.client),
      ],
      fallback: !!c.exit_fallback,
    };
  };
  const clientBackup = (c, names, keyOf) => ({
    group: c.group_id ? names.get(c.group_id) || null : null,
    name: c.name, note: c.note, enabled: !!c.enabled, disabled_reason: c.disabled_reason,
    private_key: c.private_key, public_key: c.public_key, preshared_key: c.preshared_key,
    address: c.address, address6: c.address6, allowed_ips: c.allowed_ips, dns: c.dns,
    keepalive: c.keepalive, expires_at: c.expires_at, quota_bytes: c.quota_bytes,
    quota_used: c.quota_used, quota_period: c.quota_period, quota_period_start: c.quota_period_start,
    rx_total: c.rx_total, tx_total: c.tx_total, created_at: c.created_at,
    routed_ips: c.routed_ips, honey_default_route: c.honey_default_route ? 1 : 0, mtu: c.mtu, peer_endpoint: c.peer_endpoint, peer_keepalive: c.peer_keepalive,
    firewall: c.firewall || null,
    monitor: c.monitor === undefined ? 1 : c.monitor ? 1 : 0,
    exit: exitBackup(c, names, keyOf),
  });

  function exportBackup() {
    const names = groupNames();
    const keyOf = new Map(store.listClients().map((c) => [c.id, c.public_key]));
    return {
      format: 'wireguard-ui-backup',
      version: 2,
      exportedAt: new Date().toISOString(),
      groups: store.listGroups().map((g) => ({ name: g.name, kind: g.kind, color: g.color, description: g.description })),
      interfaces: ifaces().map((s) => {
        const { id, iface, ...settings } = s;
        return { name: iface, settings, clients: store.listClients(id).map((c) => clientBackup(c, names, keyOf)) };
      }),
      // Rules for a group name it, rules for a client name its public key (ids change on restore)
      blocking: store.listBlockRules().map((r) => ({
        scope: r.scope,
        ...(r.scope === 'group' ? { group: r.target_name } : r.scope === 'client' ? { client: keyOf.get(r.target_id) } : {}),
        kind: r.kind, value: r.value, action: r.action, note: r.note,
      })),
    };
  }

  /** Blocking rules of a backup that still make sense: valid entries whose group or client exists. */
  function restoreBlockRules(list, groupIds, clientIds) {
    let n = 0;
    for (const r of Array.isArray(list) ? list.slice(0, 5000) : []) {
      if (!r || !BLOCK_SCOPES.includes(r.scope) || !BLOCK_ACTIONS.includes(r.action)) continue;
      let item;
      try { item = parseBlockValue(r.value); } catch { continue; }
      const targetId = r.scope === 'group' ? groupIds.get(String(r.group || '').toLowerCase())
        : r.scope === 'client' ? clientIds.get(String(r.client || '')) : 0;
      if (targetId === undefined) continue;
      store.addBlockRules({ scope: r.scope, targetId, action: r.action, note: String(r.note || '').slice(0, 200), items: [item] }, null);
      n++;
    }
    return n;
  }

  /**
   * Validate one client from a backup as strictly as the API would. A backup is just
   * a JSON file, so nothing in it is trusted (it ends up in configs, some run as root).
   */
  function sanitizeBackupClient(c, label) {
    const fail = (why) => { throw new HttpError(400, `Backup contains an invalid client "${label}": ${why}`); };
    const int = (v, min, max) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) fail(`bad number ${String(v).slice(0, 20)}`);
      return n;
    };
    const opt = (v, normalize, what) => {
      if (v === null || v === undefined || v === '') return null;
      const n = normalize(String(v));
      if (!n) fail(`bad ${what}`);
      return n;
    };
    const name = String(c.name || '').replace(/[\r\n]+/g, ' ').trim();
    if (!name || name.length > 64) fail('name');
    if (c.private_key && !wgLib.isValidKey(c.private_key)) fail('private key');
    const publicKey = c.private_key ? wgLib.publicKeyFromPrivate(c.private_key) : c.public_key;
    if (!wgLib.isValidKey(publicKey)) fail('public key');
    if (c.preshared_key && !wgLib.isValidKey(c.preshared_key)) fail('preshared key');
    const a4 = ip.parseCidr(c.address);
    if (!a4 || a4.version !== 4 || a4.prefix !== 32) fail('address');
    const a6 = c.address6 ? ip.parseCidr(c.address6) : null;
    if (c.address6 && (!a6 || a6.version !== 6)) fail('IPv6 address');
    const endpoint = c.peer_endpoint ? String(c.peer_endpoint) : null;
    if (endpoint && !/^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+):\d{1,5}$/.test(endpoint)) fail('endpoint');
    const routed = opt(c.routed_ips, ip.normalizeCidrList, 'routed networks');
    if (routed && wgLib.splitList(routed).some((r) => ip.parseCidr(r).prefix === 0)) fail('routed networks');
    const dns = c.dns === null || c.dns === undefined || c.dns === '' ? null : ip.normalizeDnsList(String(c.dns));
    if (dns === null && c.dns) fail('DNS');
    return {
      name,
      note: String(c.note || '').slice(0, 500),
      enabled: c.enabled ? 1 : 0,
      disabled_reason: ['manual', 'expired', 'quota'].includes(c.disabled_reason) ? c.disabled_reason : null,
      private_key: c.private_key || '',
      public_key: publicKey,
      preshared_key: c.preshared_key || null,
      address: c.address,
      address6: c.address6 || null,
      allowed_ips: opt(c.allowed_ips, ip.normalizeCidrList, 'allowed IPs'),
      routed_ips: routed,
      honey_default_route: c.honey_default_route === 1 || c.honey_default_route === true ? 1 : 0,
      firewall: (() => {
        try { return normalizeFirewallRules(c.firewall); } catch { return fail('firewall rules'); }
      })(),
      dns,
      keepalive: int(c.keepalive, 0, 3600),
      mtu: int(c.mtu, 1280, 9000),
      peer_endpoint: endpoint,
      peer_keepalive: int(c.peer_keepalive, 1, 3600),
      expires_at: int(c.expires_at, 0, 8.64e15),
      quota_bytes: int(c.quota_bytes, 1, Number.MAX_SAFE_INTEGER),
      quota_used: int(c.quota_used, 0, Number.MAX_SAFE_INTEGER) || 0,
      quota_period: c.quota_period === 'monthly' ? 'monthly' : 'none',
      quota_period_start: int(c.quota_period_start, 0, 8.64e15),
      rx_total: int(c.rx_total, 0, Number.MAX_SAFE_INTEGER) || 0,
      tx_total: int(c.tx_total, 0, Number.MAX_SAFE_INTEGER) || 0,
      created_at: int(c.created_at, 0, 8.64e15) || Date.now(),
      monitor: c.monitor === 0 || c.monitor === false ? 0 : 1,
      group: c.group ? String(c.group) : null,
      exit: sanitizeBackupExit(c.exit),
    };
  }

  /** An internet exit from a backup: who uses it (group names, client public keys) and its fallback. */
  function sanitizeBackupExit(e) {
    if (!e || typeof e !== 'object') return null;
    const list = e.for === 'all' ? 'all' : (Array.isArray(e.for) ? e.for.slice(0, 1000) : [])
      .map((x) => (x && typeof x.group === 'string' ? { group: x.group.slice(0, 64) }
        : x && wgLib.isValidKey(x.client) ? { client: x.client } : null))
      .filter(Boolean);
    return { for: list, fallback: e.fallback !== false };
  }

  async function importBackup(data, actor) {
    if (!data || data.format !== 'wireguard-ui-backup') throw new HttpError(400, 'This file is not a WireGuard UI backup');
    // Version 1 backups had a single interface
    const list = Array.isArray(data.interfaces)
      ? data.interfaces
      : [{ name: data.settings?.iface || ifaces()[0]?.iface || 'wg0', settings: data.settings, clients: data.clients }];
    if (!list.length || list.length > 64) throw new HttpError(400, 'Backup contains no interfaces');
    const names = new Set();
    const validated = [];
    for (const itf of list) {
      const st = itf.settings || {};
      if (!IFACE_NAME.test(itf.name || '') || names.has(itf.name)) throw new HttpError(400, `Backup contains an invalid interface name: ${String(itf.name).slice(0, 20)}`);
      names.add(itf.name);
      if (!wgLib.isValidKey(st.privateKey) || !Array.isArray(itf.clients)) throw new HttpError(400, `Backup contains invalid settings for ${itf.name}`);
      // Same validation as the settings form, checked against the other restored interfaces
      const base = {
        id: -1 - validated.length, iface: itf.name, host: '', port: null, address: null, address6: '', dns: '', mtu: null,
        keepalive: 25, allowedIps: '0.0.0.0/0, ::/0', wanIface: 'eth0', preUp: '', preDown: '', postUp: '', postDown: '',
        table: '', fwMark: '', clientIsolation: false, crossInterface: false,
      };
      const fields = ['host', 'port', 'address', 'address6', 'dns', 'mtu', 'keepalive', 'allowedIps', 'wanIface',
        'preUp', 'preDown', 'postUp', 'postDown', 'table', 'fwMark', 'clientIsolation', 'crossInterface'];
      const input = Object.fromEntries(fields.filter((k) => k in st).map((k) => [k, st[k]]));
      for (const k of ['port', 'address']) if (!(k in input)) throw new HttpError(400, `Backup is missing ${k} for ${itf.name}`);
      let v;
      try {
        v = validateSettings(input, base, { others: validated, skipClientChecks: true });
      } catch (err) {
        throw new HttpError(400, `Backup settings for ${itf.name} are invalid: ${err.message}`);
      }
      v.privateKey = st.privateKey;
      v.publicKey = wgLib.publicKeyFromPrivate(st.privateKey);
      const clients = itf.clients.map((c, i) => sanitizeBackupClient(c || {}, String(c?.name || `#${i + 1}`).slice(0, 40)));
      validated.push({ ...v, clients });
    }
    const keys = new Set();
    for (const v of validated) {
      for (const c of v.clients) {
        if (keys.has(c.public_key)) throw new HttpError(400, `Backup contains the same public key twice (client "${c.name}")`);
        keys.add(c.public_key);
      }
    }
    const removed = ifaces().filter((s) => !names.has(s.iface)).map((s) => s.iface);
    let total = 0;
    store.tx(() => {
      for (const c of store.listClients()) store.deleteClient(c.id);
      for (const s of ifaces()) store.deleteInterface(s.id);
      for (const g of store.listGroups()) store.deleteGroup(g.id);
      const groupIds = new Map();
      for (const g of Array.isArray(data.groups) ? data.groups : []) {
        if (!g || !String(g.name || '').trim() || groupIds.has(String(g.name).toLowerCase())) continue;
        const parsed = parseGroupInput(g, null);
        groupIds.set(parsed.name.toLowerCase(), store.insertGroup(parsed));
      }
      const clientIds = new Map();
      const exits = []; // [new client id, interface id, exit from the backup]
      for (const v of validated) {
        const { id, iface, clients, ...settings } = v;
        const id2 = store.insertInterface(iface, settings);
        for (const c of clients) {
          const { group, exit, ...rest } = c;
          const newId = store.insertClient({
            ...rest,
            group_id: group ? groupIds.get(group.toLowerCase()) || null : null,
            interface_id: id2,
            wg_rx_seen: 0,
            wg_tx_seen: 0,
          });
          clientIds.set(rest.public_key, newId);
          if (exit) exits.push([newId, id2, exit]);
          total++;
        }
      }
      // Exits point at groups and clients by name and key: resolve them once all exist
      const exitIfaces = new Set();
      for (const [cid, ifaceId, e] of exits) {
        if (exitIfaces.has(ifaceId)) continue; // one exit per network
        exitIfaces.add(ifaceId);
        const who = { all: e.for === 'all', groups: new Set(), clients: new Set() };
        if (!who.all) {
          for (const x of e.for) {
            const gid = x.group && groupIds.get(x.group.toLowerCase());
            const id = x.client && clientIds.get(x.client);
            if (gid) who.groups.add(gid);
            if (id && id !== cid) who.clients.add(id);
          }
        }
        store.updateClient(cid, { exit_for: exitLib.formatExitFor(who), exit_fallback: e.fallback ? 1 : 0, quota_bytes: null });
      }
      // Older backups have no blocking rules: keep the current ones for everyone then
      if (Array.isArray(data.blocking)) {
        store.deleteAllBlockRules();
        restoreBlockRules(data.blocking, groupIds, clientIds);
      }
    });
    state.clear();
    for (const name of removed) await controller.remove(name).catch((err) => log.warn(err.message));
    store.addEvent('backup.restore', `Restored backup with ${list.length} interface${list.length === 1 ? '' : 's'} and ${total} clients`, { actor });
    return { interfaces: list.length, clients: total };
  }

  async function dump() {
    const peers = [];
    for (const s of ifaces()) {
      try {
        const d = await controller.dump(s.iface);
        peers.push(...d.peers);
      } catch (err) {
        stateOf(s.id).lastError = err.message;
      }
    }
    return { peers };
  }

  return {
    init, apply, status, ifaces, mustIface, publicSettings, updateSettings, checkHostSubnetOverlap,
    createInterface, deleteInterface, rotateServerKeys, importConfig,
    createClient, updateClient, setEnabled, deleteClient, rotateKeys, resetUsage, clientConfig, bulk,
    createGroup, updateGroup, deleteGroup, GROUP_KINDS, GROUP_COLORS,
    exportBackup, importBackup, dump, exitPlans,
    serial,
    afterApply: (fn) => { afterApplyHooks.push(fn); },
    renderServerConfig: (id) => { const s = mustIface(id); return wgLib.renderServerConfig(s, store.listClients(id), { others: otherNames(s) }); },
  };
}

module.exports = { createVpn };
